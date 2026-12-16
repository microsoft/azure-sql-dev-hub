import type { AppModel, Files } from "../contracts/index.ts";

export const endpoints = {
  tasks: ["Task", "app.v_tasks"],
  projects: ["Project", "app.v_projects"],
  members: ["Member", "app.v_members"],
  "task-commands": ["Task command", "app.task_command"],
} as const;
export type Endpoint = keyof typeof endpoints;
export const examples = [
  "Success",
  "Not signed in",
  "Forbidden",
  "Conflict",
  "Validation",
  "Cold start",
] as const;
export type Example = (typeof examples)[number];
type Row = Record<string, string | number | null>;

export function request(files: Files, model: AppModel, endpoint: Endpoint, query: string, outcome: Example) {
  const errors = {
    "Not signed in": [401, "Sign in to the app."],
    Forbidden: [403, "This account cannot change the board."],
    Conflict: [409, "The task changed. Read the latest version."],
    Validation: [400, "Check the task fields."],
    "Cold start": [503, "Waking the database. Try again shortly."],
  } as const;
  function invalid() {
    return {
      status: 400,
      body: { error: "Use a listed endpoint, a simple equality filter, $first, $select or $orderby." },
    };
  }
  // The pinned DAB POST returns a successful HTTP status for procedure
  // results including conflicts. Only the receipt describes the write.
  if (endpoint === "task-commands" && query !== "/api/task-commands") return invalid();
  if (endpoint === "task-commands" && (outcome === "Conflict" || outcome === "Validation")) {
    const code = outcome === "Conflict" ? "version_conflict" : "invalid_request";
    return { status: 201, body: { value: [{ code, id: null, version: null }] } };
  }
  if (outcome !== "Success") {
    const [status, message] = errors[outcome];
    return { status, body: { error: message } };
  }
  if (endpoint === "task-commands")
    return { status: 201, body: { value: [{ code: "applied", id: 1, version: 2 }] } };
  if (!query.startsWith("/api/" + endpoint) || query.length > 512 || query.includes("#")) return invalid();
  const url = new URL(query, "https://preview.invalid");
  if (url.pathname !== "/api/" + endpoint || url.origin !== "https://preview.invalid") return invalid();
  const sample = JSON.parse(files["dab/ui/src/data/seed.json"]);
  let rows: Row[] = sample[endpoint];
  if (endpoint === "tasks")
    rows = rows.map((t) => ({ ...t, ...Object.fromEntries(model.fields.map((f) => [f.id, null])) }));
  const keys = Object.keys(rows[0]);
  const params = url.searchParams;
  for (const key of params.keys())
    if (!["$first", "$filter", "$orderby", "$select"].includes(key) || params.getAll(key).length !== 1)
      return invalid();
  if (params.has("$filter")) {
    const filter = /^(\w+) eq (?:'([^']*)'|(\d+)|(null))$/.exec(params.get("$filter")!);
    if (!filter || !keys.includes(filter[1])) return invalid();
    const value = filter[4] ? null : filter[3] ? Number(filter[3]) : filter[2];
    rows = rows.filter((row) => row[filter[1]] === value);
  }
  if (params.has("$orderby")) {
    const order = /^(\w+)(?: (asc|desc))?$/.exec(params.get("$orderby")!);
    if (!order || !keys.includes(order[1])) return invalid();
    rows.sort(
      (a, b) =>
        String(a[order[1]] ?? "").localeCompare(String(b[order[1]] ?? ""), "en", { numeric: true }) *
        (order[2] === "desc" ? -1 : 1),
    );
  }
  const selection = params.has("$select") ? params.get("$select")!.split(",") : keys;
  const first = Number(params.get("$first") ?? 100);
  if (!Number.isInteger(first) || first < 1 || first > 100 || selection.some((k) => !keys.includes(k)))
    return invalid();
  return {
    status: 200,
    body: { value: rows.slice(0, first).map((row) => Object.fromEntries(selection.map((k) => [k, row[k]]))) },
  };
}
