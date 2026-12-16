import { durationBucket, isMetric, type Metric } from "./events.ts";
import { steps } from "./guidance.ts";

const gatewayStatus = {
  none: 200,
  method: 405,
  origin: 403,
  content: 415,
  paused: 503,
  configuration: 503,
  rate: 429,
  invalid: 400,
  state: 403,
  provider: 502,
  expired: 401,
  internal: 500,
};
type Operation = {
  v: 1;
  build: string;
  action: "github_begin" | "github_exchange" | "metrics_rejected";
  status: number;
  count: number;
  elapsedMs: number;
  cause: keyof typeof gatewayStatus;
};
const buildName = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9._-]{1,48}$/.test(value);
const bucket = (value: number) => Number.isInteger(value) && durationBucket(value) === value;

function operational(e: unknown): e is Operation {
  if (!e || typeof e !== "object") return false;
  const row = e as Operation;
  return (
    Object.keys(row).sort().join(",") === "action,build,cause,count,elapsedMs,status,v" &&
    row.v === 1 &&
    buildName(row.build) &&
    ["github_begin", "github_exchange", "metrics_rejected"].includes(row.action) &&
    typeof row.cause === "string" &&
    Object.hasOwn(gatewayStatus, row.cause) &&
    row.status === gatewayStatus[row.cause] &&
    bucket(row.elapsedMs) &&
    [1, 10, 100, 1000, 10000].includes(row.count) &&
    (row.count === 1 ||
      ["origin", "state", "rate", "method", "paused", "configuration", "content"].includes(row.cause) ||
      row.action === "metrics_rejected") &&
    (row.action !== "metrics_rejected" ||
      !["none", "state", "paused", "configuration", "provider", "expired"].includes(row.cause)) &&
    (row.action === "github_exchange" || !["state", "provider", "expired"].includes(row.cause))
  );
}

function parse(line: string): Metric | Operation {
  // The projection is flat. No allowed string needs escapes or punctuation
  // such as a colon. Reject duplicate members before accepting JSON.parse.
  if (line.includes("\\") || line.length > 1024) throw Error();
  const value = JSON.parse(line);
  if (
    !((isMetric(value) && bucket(value.durationMs)) || operational(value)) ||
    line.split(":").length - 1 !== Object.keys(value).length
  )
    throw Error();
  return value;
}

function sample() {
  const hist = new Map<number, number>();
  let records = 0,
    timed = 0,
    highestCounter = 0,
    within500 = 0;
  function add(e: Metric | Operation) {
    records++;
    const ms = "elapsedMs" in e ? e.elapsedMs : e.durationMs;
    if ("count" in e) highestCounter = Math.max(highestCounter, e.count);
    // Browser zero is also the default for an untimed event. Every gateway
    // record is timed, including exchanges completed in the same millisecond.
    if (!("count" in e) && ms === 0) return;
    timed++;
    if (ms <= 500) within500++;
    hist.set(ms, (hist.get(ms) ?? 0) + 1);
  }
  function summary(edit: boolean) {
    if (!records) return null;
    const ordered = [...hist.entries()].sort(([a], [b]) => a - b);
    const percentile = (pct: number) => {
      let rank = Math.ceil((timed * pct) / 100);
      for (const [ms, count] of ordered) {
        rank -= count;
        if (rank <= 0) return ms;
      }
      return null;
    };
    return {
      records,
      timed,
      p50Ms: percentile(50),
      p95Ms: percentile(95),
      ...(edit ? { within500Ms: within500 } : {}),
      ...(highestCounter ? { highestCounter } : {}),
    };
  }
  return { add, summary };
}

export function usageReport(current: string, baseline?: string) {
  if (!buildName(current) || (baseline !== undefined && !buildName(baseline)) || current === baseline)
    throw Error();
  function group(e: Metric | Operation) {
    return {
      area: "status" in e ? "gateway" : steps[e.action][0],
      action: e.action,
      ...("status" in e ? { status: e.status } : { result: e.result }),
      cause: e.cause,
      current: sample(),
      baseline: sample(),
    };
  }
  const groups = new Map<string, ReturnType<typeof group>>();
  let ignoredSimulated = 0,
    ignoredBuild = 0;
  const records = { current: 0, baseline: 0 };
  function add(line: string) {
    const e = parse(line);
    const scope = e.build === current ? "current" : e.build === baseline ? "baseline" : undefined;
    if (!scope) {
      ignoredBuild++;
      return;
    }
    if ("result" in e && e.result === "simulated") {
      ignoredSimulated++;
      return;
    }
    records[scope]++;
    const key = [e.action, "status" in e ? e.status : e.result, e.cause].join("/");
    let row = groups.get(key);
    if (!row) groups.set(key, (row = group(e)));
    row[scope].add(e);
  }
  function finish() {
    if (!records.current || (baseline && !records.baseline)) throw Error();
    return {
      v: 1,
      currentRecords: records.current,
      ...(baseline ? { baselineRecords: records.baseline } : {}),
      ignoredSimulated,
      ignoredBuild,
      rows: [...groups.keys()].sort().map((key) => {
        const { current, baseline: previous, ...row } = groups.get(key)!;
        const edit = row.action === "editPreview" && "result" in row && row.result === "pass";
        return {
          ...row,
          current: current.summary(edit),
          ...(baseline ? { baseline: previous.summary(edit) } : {}),
        };
      }),
    };
  }
  return { add, finish };
}
