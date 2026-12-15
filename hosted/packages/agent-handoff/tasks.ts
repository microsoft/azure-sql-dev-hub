import { parse, type AgentOperation, type AgentRequest, type Files } from "../contracts/index.ts";
import {
  GitHubError,
  identifier,
  list,
  obj,
  operatorOf,
  repoUrl,
  requireThat,
  type Repo,
} from "../github/api.ts";
import {
  head,
  inspect,
  verifyRevision,
  type Connection,
  type Revision,
  type Write,
} from "../github/repository.ts";
import { currentRequest, pointer } from "./request.ts";

const timestamp = () => new Date().toISOString();
const route = (repo: Repo) => "/agents/repos/" + repoUrl(repo).slice("https://github.com/".length) + "/tasks";
const id = (value: unknown) => {
  requireThat(typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value));
  return value;
};
export const taskLink = (repo: Repo, taskId: string) => repoUrl(repo) + "/copilot/tasks/" + id(taskId);
export const providerStates = [
  "queued",
  "in_progress",
  "waiting_for_user",
  "idle",
  "completed",
  "failed",
  "timed_out",
  "cancelled",
] as const;
export const unfinished = (op: AgentOperation) =>
  ["queued", "in_progress", "waiting_for_user", "idle"].includes(op.state);
export function state(op: AgentOperation, changes: Partial<AgentOperation>): AgentOperation {
  return parse("AgentOperation", { ...op, ...changes, observedAt: timestamp() });
}
function checkTask(raw: Record<string, unknown>, repo: Repo, op: AgentOperation) {
  const taskId = id(raw.id);
  requireThat(
    raw.creator_type === "user" &&
      identifier(obj(raw.creator).id) === operatorOf(repo).id &&
      identifier(obj(raw.owner).id) === repo.owner.id &&
      identifier(obj(raw.repository).id) === repo.id &&
      raw.html_url === taskLink(repo, taskId) &&
      (!op.providerTaskId || op.providerTaskId === taskId),
    "account",
  );
  const observed = providerStates.find((s) => s === raw.state);
  requireThat(observed, "provider");
  return state(op, { providerTaskId: taskId, state: observed, source: "github", retry: "none" });
}
function eligible(connection: Connection, repo: Repo, op: AgentOperation) {
  requireThat(
    connection.installation.tasks && op.provider === "github-copilot" && op.launchMode === "direct",
    "access",
  );
  requireThat(op.repoId === repo.id && connection.owner.id === operatorOf(repo).id, "account");
}

// A task request file identifies the parent. The operation records the commit
// after the brief was saved, which is the only base we may offer the provider.
export async function confirmRequest(
  connection: Connection,
  base: Files,
  revision: Revision,
  op: AgentOperation,
): Promise<AgentRequest> {
  requireThat(op.repoId === revision.repo.id && op.baseSha === revision.head, "stale");
  const request = await currentRequest(revision);
  requireThat(request && request.requestId === op.requestId && request.provider === op.provider, "stale");
  await verifyRevision(connection, revision, base);
  const { parents } = await inspect(connection.api, revision.repo, revision.head);
  requireThat(parents.length === 1 && parents[0] === request.baseSha, "stale");
  return request;
}

export async function handoff(
  connection: Connection,
  base: Files,
  revision: Revision,
  op: AgentOperation,
  remember: Write<AgentOperation>,
) {
  requireThat(op.launchMode === "guided" && ["prepared", "handoff"].includes(op.state), "policy");
  await confirmRequest(connection, base, revision, op);
  const next = state(op, { state: "handoff", source: "local", retry: "manual" });
  await remember(next);
  return next;
}

// The production feature flag is for qualified pilots. Neither checking
// eligibility nor opening a guided link can call this mutation.
export async function startTask(
  connection: Connection,
  base: Files,
  revision: Revision,
  op: AgentOperation,
  remember: Write<AgentOperation>,
  approved: boolean,
) {
  const { api } = connection;
  const { repo } = revision;
  eligible(connection, repo, op);
  requireThat(approved && op.state === "prepared" && !op.providerTaskId, "policy");
  const request = await confirmRequest(connection, base, revision, op);
  const pending = state(op, {
    state: "unconfirmed",
    submittedAt: timestamp(),
    source: "local",
    retry: "reconcile",
  });
  await remember(pending);
  requireThat((await head(api, repo)) === revision.head, "stale");
  let result: AgentOperation;
  try {
    const response = await api.post(route(repo), {
      prompt: pointer(request),
      base_ref: repo.branch,
      create_pull_request: true,
    });
    result = checkTask(response, repo, pending);
  } catch (error) {
    if (error instanceof GitHubError && [400, 401, 403, 404, 422, 429].includes(error.status)) {
      await remember(state(pending, { state: "failed", retry: "manual" }));
      throw error;
    }
    // A malformed reply or interrupted POST might still mean a paid task.
    throw new GitHubError("unconfirmed");
  }
  await remember(result);
  return result;
}

export async function refreshTask(connection: Connection, repo: Repo, op: AgentOperation) {
  eligible(connection, repo, op);
  const data = await connection.api.get(route(repo) + "/" + id(op.providerTaskId));
  return checkTask(data, repo, op);
}
export async function reconcile(connection: Connection, repo: Repo, op: AgentOperation) {
  eligible(connection, repo, op);
  requireThat(op.state === "unconfirmed" && !op.providerTaskId);
  const data = await connection.api.get(route(repo) + "?per_page=100");
  const rows = list(data.tasks);
  // Titles are hints. Never attach the newest result, or infer a PR number
  // from an artifact's internal numeric ID. Let the owner inspect and choose.
  return rows
    .filter(
      (item) =>
        obj(item.creator).id !== undefined && identifier(obj(item.creator).id) === operatorOf(repo).id,
    )
    .map((item) => ({
      operation: checkTask(item, repo, op),
      matches: typeof item.name === "string" && item.name.includes(op.requestId),
      createdAt:
        typeof item.created_at === "string" && Number.isFinite(Date.parse(item.created_at))
          ? new Date(item.created_at).toISOString()
          : undefined,
    }));
}
export async function attachTask(connection: Connection, repo: Repo, op: AgentOperation, taskId: string) {
  requireThat(op.state === "unconfirmed" && !op.providerTaskId, "policy");
  const choices = await reconcile(connection, repo, op);
  const found = choices.find((c) => c.operation.providerTaskId === taskId);
  requireThat(found, "missing");
  return refreshTask(connection, repo, found.operation);
}
