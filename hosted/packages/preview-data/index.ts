import { parseRead, readPage, type PageInfo, type Row } from "./reads.ts";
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

export type SampleResponse =
  | { status: 200; body: { value: Row[] }; page: PageInfo }
  | { status: 201; body: { value: Row[] }; page?: never }
  | { status: 400 | 401 | 403 | 409 | 503; body: { error: string }; page?: never };

export function request(
  files: Files,
  model: AppModel,
  endpoint: Endpoint,
  query: string,
  outcome: Example,
  page = 1,
): SampleResponse {
  const errors = {
    "Not signed in": [401, "Sign in to the app."],
    Forbidden: [403, "This account cannot change the board."],
    Conflict: [409, "The task changed. Read the latest version."],
    Validation: [400, "Check the task fields."],
    "Cold start": [503, "Waking the database. Try again shortly."],
  } as const;
  function invalid(): SampleResponse {
    return {
      status: 400,
      body: { error: "Use /api/task-commands without query options for the write example." },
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
  const plan = parseRead(model, endpoint, query);
  if ("error" in plan) return { status: 400, body: plan };
  const { value, info } = readPage(files, model, endpoint, plan, page);
  return { status: 200, body: { value }, page: info };
}
