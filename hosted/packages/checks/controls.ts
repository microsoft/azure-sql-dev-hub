// A hosting operator can stop an action independently of publishing a new
// application package. A control never enables an unqualified operation.
// Re-read for each user-approved write and in the immutable release workflow.
export const switches = [
  "launch",
  "package",
  "github",
  "save",
  "agent",
  "verify",
  "deploy",
  "create",
  "migrate",
  "update",
  "rollback",
  "start",
] as const;
export type Control = (typeof switches)[number];
export interface Controls {
  v: 1;
  starterHash: string;
  build: string;
  paused: Control[];
}
export interface Expected {
  workspace: string;
  starterHash: string;
  build?: string;
}
export class ControlError extends Error {
  issue: "paused" | "unavailable" | "outdated";
  constructor(issue: ControlError["issue"]) {
    super(issue);
    this.issue = issue;
  }
}

function valid(values: unknown): values is Control[] {
  return (
    Array.isArray(values) &&
    values.length <= switches.length &&
    values.every((key) => switches.includes(key)) &&
    new Set(values).size === values.length
  );
}
export function pauses(setting = ""): Control[] {
  const values = setting.trim() ? setting.split(",").map((name) => name.trim()) : [];
  if (!valid(values)) throw new Error("Invalid PAUSED_OPERATIONS");
  return values;
}
export function controls(starterHash: string, build: string, setting?: string): Controls {
  if (!/^sha256:[0-9a-f]{64}$/.test(starterHash) || !/^[A-Za-z0-9._-]{1,48}$/.test(build))
    throw new Error("Invalid workspace identity");
  return { v: 1, starterHash, build, paused: pauses(setting) };
}
async function read(response: Response): Promise<Controls> {
  if (
    !response.ok ||
    !response.body ||
    response.headers.get("content-type")?.split(";")[0].trim() !== "application/json"
  )
    throw new ControlError("unavailable");
  const reader = response.body.getReader();
  const decode = new TextDecoder("utf-8", { fatal: true });
  let raw = "",
    length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((length += value.byteLength) > 2048) {
      await reader.cancel();
      throw new ControlError("unavailable");
    }
    raw += decode.decode(value, { stream: true });
  }
  const data = JSON.parse(raw + decode.decode());
  if (
    Object.keys(data).sort().join(",") !== "build,paused,starterHash,v" ||
    data.v !== 1 ||
    typeof data.build !== "string" ||
    typeof data.starterHash !== "string" ||
    !valid(data.paused)
  )
    throw new ControlError("unavailable");
  return controls(data.starterHash, data.build, data.paused.join(","));
}

export function check(value: Controls, action: Control) {
  const release = action === "create" || action === "migrate" || action === "update" || action === "rollback";
  if (
    value.paused.includes("package") ||
    value.paused.includes(action) ||
    (release && value.paused.includes("deploy"))
  )
    throw new ControlError("paused");
}

export async function available(expected: Expected, action: Control, send: typeof fetch = fetch) {
  try {
    const origin = new URL(expected.workspace);
    if (
      origin.origin !== expected.workspace ||
      (origin.protocol !== "https:" && !(origin.protocol === "http:" && origin.hostname === "127.0.0.1"))
    )
      throw new ControlError("unavailable");
    const response = await send(origin.origin + "/controls.json", {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const value = await read(response);
    if (
      value.starterHash !== expected.starterHash ||
      (expected.build !== undefined && value.build !== expected.build)
    )
      throw new ControlError("outdated");
    check(value, action);
  } catch (e) {
    if (e instanceof ControlError) throw e;
    throw new ControlError("unavailable");
  }
}
