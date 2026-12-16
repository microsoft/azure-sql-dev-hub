import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { durationBucket, productMetric, type Metric } from "../packages/checks/events.ts";
import { usageReport } from "../packages/checks/usage.ts";

const current = "new_build.4";
const older = "older-build";
const event: Metric = {
  v: 1,
  action: "editPreview",
  result: "pass",
  cause: "none",
  durationMs: 500,
  build: current,
};
const operational = {
  v: 1,
  action: "metrics_rejected",
  status: 400,
  cause: "invalid",
  elapsedMs: 0,
  count: 10,
  build: current,
};
const rows = (values: unknown[]) => values.map((x) => JSON.stringify(x)).join("\r\n");
function run(input: string | Buffer, ...args: string[]) {
  return spawnSync(process.execPath, ["scripts/usage.ts", ...args], {
    input,
    encoding: "utf8",
    timeout: 15000,
  });
}

test("separate event counts and bucket timings by result and build, without identifying builds", () => {
  const entries = [
    ...Array.from({ length: 20 }, (_, i) =>
      productMetric({ ...event, durationMs: i < 10 ? 180 : i < 18 ? 420 : i < 19 ? 800 : 5000 }),
    ),
    { ...event, build: older, durationMs: 750 },
    { ...event, build: "third" },
    { ...event, result: "simulated" },
    { ...event, action: "workspaceError", result: "fail", cause: "runtime", durationMs: 0 },
    { ...event, action: "prReviewed", durationMs: durationBucket(4_000_000), build: older },
    { ...event, action: "sql", result: "manual", durationMs: 0 },
    { ...event, action: "prReviewed", result: "blocked", cause: "stale" },
    operational,
    { ...operational, count: 1, elapsedMs: 25 },
    { ...operational, count: 10, elapsedMs: 10 },
    { ...operational, action: "github_exchange", status: 200, cause: "none", count: 1, elapsedMs: 0 },
  ];
  const report = usageReport(current, older);
  for (const e of entries) report.add(JSON.stringify(e));
  const result = report.finish();
  assert.equal(result.currentRecords, 27);
  assert.equal(result.baselineRecords, 2);
  assert.equal(result.ignoredBuild, 1);
  assert.equal(result.ignoredSimulated, 1);
  const find = (action: string) => result.rows.find((r) => r.action === action)!;
  assert.deepEqual(find("editPreview").current, {
    records: 20,
    timed: 20,
    p50Ms: 200,
    p95Ms: 1000,
    within500Ms: 18,
  });
  assert.deepEqual(find("editPreview").baseline, {
    records: 1,
    timed: 1,
    p50Ms: 750,
    p95Ms: 750,
    within500Ms: 0,
  });
  assert.deepEqual(find("metrics_rejected").current, {
    records: 3,
    timed: 3,
    p50Ms: 10,
    p95Ms: 25,
    highestCounter: 10,
  });
  assert.equal(find("github_exchange").current?.p50Ms, 0);
  assert.equal(find("workspaceError").current?.p95Ms, null);
  assert.equal(find("sql").current?.timed, 0);
  assert.equal(find("sql").baseline, null);
  assert.equal(result.rows.filter((r) => r.action === "prReviewed").length, 2);
  assert.equal(result.rows.find((r) => r.action === "prReviewed" && r.cause === "none")?.current, null);
  const cli = run("\uFEFF" + rows(entries.reverse()) + "\r\n", current, older);
  assert.equal(cli.status, 0);
  assert.equal(cli.stderr, "");
  assert.doesNotMatch(cli.stdout, /older-build|new_build|third/);
  assert.deepEqual(JSON.parse(cli.stdout), result);
});

test("reject unrounded or invented values, extra dimensions and raw diagnostic records", () => {
  const report = usageReport(current);
  for (const e of [
    null,
    false,
    [event],
    { ...event, v: 2 },
    { ...event, action: "personal" },
    { ...event, durationMs: 501 },
    { ...event, result: "PASS" },
    { ...event, elapsedMs: 100 },
    { ...event, build: "private/account" },
    { ...event, cause: "token" },
    { ...event, build: older, source: "private" },
    { ...operational, status: 403 },
    { ...operational, elapsedMs: 4 },
    { ...operational, count: 13 },
    { ...operational, cause: "constructor" },
    { ...operational, cause: ["invalid"] },
    { ...operational, action: "github_begin", count: 10 },
    { ...operational, action: "github_begin", count: 1, status: 401, cause: "expired" },
    { ...operational, count: 1, status: 200, cause: "none" },
    { ...operational, body: "secret" },
  ])
    assert.throws(() => report.add(JSON.stringify(e)));
  const good = JSON.stringify(event);
  assert.throws(() => report.add(good.replace("{", '{"v":2,')));
  assert.throws(() => report.add(good.replace("{", '{"\\u0076":2,')));
  assert.throws(() => report.add(good.repeat(2)));
  assert.throws(() => report.finish());
  assert.throws(() => usageReport(current, current));
  assert.throws(() => usageReport(""));
  assert.throws(() => usageReport("x".repeat(49)));
  assert.throws(() => usageReport(current, "private/name"));
});

test("the CLI refuses the entire input on bad records, missing coverage or unsupported arguments", () => {
  const good = JSON.stringify(event);
  for (const input of [
    "",
    "{ personal",
    good + "\n" + JSON.stringify({ ...event, email: "personal" }),
    good + "\n" + JSON.stringify({ ...operational, message: "personal" }),
    "sql_workspace " + good,
    " ".repeat(1025) + good,
    Buffer.from([0xc0, 0x80]),
    rows([{ ...event, result: "simulated" }]),
    rows([{ ...event, build: older }]),
  ]) {
    const cli = run(input, current);
    assert.equal(cli.status, 2);
    assert.equal(cli.stdout, "");
    assert.doesNotMatch(cli.stderr, /personal|new_build|SyntaxError|at /);
  }
  for (const args of [
    [],
    [current, older],
    [current, current],
    [current, older, "personal"],
    ["personal/secret"],
  ]) {
    const cli = run(good, ...args);
    assert.equal(cli.status, 2);
    assert.equal(cli.stdout, "");
    assert.doesNotMatch(cli.stderr, /secret|personal/);
  }
  const result = run(good, current);
  assert.equal(result.status, 0);
  const single = JSON.parse(result.stdout);
  assert.ok(!("baselineRecords" in single));
  assert.ok(!("baseline" in single.rows[0]));
});
