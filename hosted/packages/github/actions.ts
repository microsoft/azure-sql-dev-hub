import { parse, type Files } from "../contracts/index.ts";
import {
  GitHubError,
  identifier,
  list,
  obj,
  repoRoute,
  repoUrl,
  requireThat,
  sha,
  type Repo,
} from "./api.ts";
import {
  confirmId,
  operationId,
  verifyRevision,
  type Connection,
  type Revision,
  type Write,
} from "./repository.ts";

export interface Run {
  id?: string;
  operation: string;
  kind: "verify" | "deploy";
  repoId: string;
  workflowId: string;
  actorId: string;
  revision: string;
  digest: string;
  simulation: boolean;
  attempt: number;
  result: "unconfirmed" | "queued" | "running" | "waiting" | "passed" | "failed" | "cancelled";
  requestedAt?: string;
  observedAt: string;
}
export const checkSteps = [
  "Confirm requested commit",
  "Compare the checkout to the reviewed files",
  "Build the UI and test the sample client",
  "Package DAB and verify SQL reads, writes and access",
];
export const active = (run: Run) => ["unconfirmed", "queued", "running", "waiting"].includes(run.result);
export const runUrl = (repo: Repo, run: Run) => repoUrl(repo) + "/actions/runs/" + identifier(run.id);
const path = (repo: Repo, kind: Run["kind"]) => repoRoute(repo) + "/actions/workflows/" + kind + ".yml";
const title = (kind: Run["kind"], id: string) => (kind === "verify" ? "Verify " : "Deploy ") + confirmId(id);
const stamp = () => new Date().toISOString();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function workflow({ api, installation }: Connection, repo: Repo, kind: Run["kind"]) {
  requireThat(installation.actions, "access");
  for (let i = 0; i < 5; i++) {
    try {
      const info = await api.get(path(repo, kind));
      requireThat(info.path === ".github/workflows/" + kind + ".yml" && info.state === "active", "policy");
      return identifier(info.id);
    } catch (e) {
      if (!(e instanceof GitHubError && e.issue === "missing")) throw e;
      if (!api.simulation && i < 4) await pause(600 * 2 ** i);
    }
  }
  throw new GitHubError("pending");
}

export async function dispatch(
  connection: Connection,
  base: Files,
  revision: Revision,
  remember: Write<Run>,
  deployment?: { operation: string; inputs: Record<string, string> },
) {
  const { api, owner } = connection;
  const kind = deployment ? "deploy" : "verify";
  const { repo, digest } = revision;
  const workflowId = await workflow(connection, repo, kind);
  await verifyRevision(connection, revision, base);
  const operation = deployment ? confirmId(deployment.operation) : operationId();
  const intent: Run = {
    kind,
    operation,
    workflowId,
    repoId: repo.id,
    actorId: owner.id,
    revision: revision.head,
    digest,
    simulation: api.simulation,
    attempt: 1,
    result: "unconfirmed",
    requestedAt: stamp(),
    observedAt: stamp(),
  };
  await remember(intent);
  let data;
  try {
    data = await api.post(path(repo, kind) + "/dispatches", {
      ref: repo.branch,
      inputs: {
        ...deployment?.inputs,
        publish_id: operation,
        expected_sha: revision.head,
        snapshot_digest: digest,
      },
    });
  } catch (error) {
    if (error instanceof GitHubError && error.status >= 400 && error.status < 500) {
      await remember({ ...intent, result: "failed", observedAt: stamp() });
      throw error;
    }
    throw new GitHubError("unconfirmed");
  }
  const id = identifier(data.workflow_run_id);
  const run: Run = { ...intent, id, result: "queued", observedAt: stamp() };
  // Use derived links only, never a hostname supplied by a provider response.
  await remember(run);
  return run;
}

function match(raw: Record<string, unknown>, repo: Repo, run: Run) {
  requireThat(
    raw.event === "workflow_dispatch" &&
      raw.display_title === title(run.kind, run.operation) &&
      identifier(raw.workflow_id) === run.workflowId &&
      raw.path === ".github/workflows/" + run.kind + ".yml" &&
      raw.head_sha === sha(run.revision) &&
      raw.head_branch === repo.branch &&
      identifier(obj(raw.repository).id) === repo.id &&
      identifier(obj(raw.head_repository).id) === repo.id &&
      identifier(obj(raw.actor).id) === run.actorId &&
      identifier(obj(raw.triggering_actor).id) === run.actorId,
    "stale",
  );
}
type Observer = Pick<Connection, "owner" | "api">;
async function locate(connection: Observer, repo: Repo, run: Run) {
  if (run.id) return identifier(run.id);
  requireThat(run.result === "unconfirmed", "failed");
  const rows = await connection.api.get(
    path(repo, run.kind) + "/runs?event=workflow_dispatch&head_sha=" + sha(run.revision) + "&per_page=100",
  );
  const matches = list(rows.workflow_runs).filter(
    (row) => row.display_title === title(run.kind, run.operation),
  );
  requireThat(matches.length === 1 && rows.total_count === list(rows.workflow_runs).length, "unconfirmed");
  match(matches[0], repo, run);
  return identifier(matches[0].id);
}

async function verifyJob(connection: Observer, route: string, id: string, attempt: number, revision: string) {
  const jobs = await connection.api.get(route + "/attempts/" + attempt + "/jobs?per_page=100");
  const all = list(jobs.jobs);
  requireThat(jobs.total_count === 1 && all.length === 1, "failed");
  const job = all[0];
  requireThat(
    identifier(job.run_id) === id &&
      job.name === "verify" &&
      job.status === "completed" &&
      job.conclusion === "success" &&
      job.head_sha === revision &&
      job.run_attempt === attempt,
    "failed",
  );
  const steps = list(job.steps);
  for (const step of checkSteps) {
    const matching = steps.filter((row) => row.name === step);
    requireThat(
      matching.length === 1 && matching[0].status === "completed" && matching[0].conclusion === "success",
      "failed",
    );
  }
}

export async function matchedRun(connection: Observer, revision: Revision, run: Run, signal?: AbortSignal) {
  const { repo } = revision;
  requireThat(
    run.repoId === repo.id &&
      run.actorId === connection.owner.id &&
      run.simulation === connection.api.simulation &&
      run.revision === revision.head &&
      run.digest === revision.digest,
    "stale",
  );
  const id = await locate(connection, repo, run);
  const route = repoRoute(repo) + "/actions/runs/" + id;
  const raw = await connection.api.get(route, signal);
  match(raw, repo, run);
  requireThat(
    id === identifier(raw.id) &&
      typeof raw.run_attempt === "number" &&
      Number.isSafeInteger(raw.run_attempt) &&
      raw.run_attempt >= run.attempt &&
      raw.run_attempt > 0,
    "stale",
  );
  return { id, route, attempt: raw.run_attempt, raw };
}

export async function refreshRun(connection: Observer, revision: Revision, run: Run): Promise<Run> {
  const { repo } = revision;
  const { id, route, attempt, raw } = await matchedRun(connection, revision, run);
  let result: Run["result"] = "queued";
  if (raw.status === "completed") {
    result =
      raw.conclusion === "success" ? "passed" : raw.conclusion === "cancelled" ? "cancelled" : "failed";
    if (result === "passed") {
      if (run.kind === "verify") {
        try {
          await verifyJob(connection, route, id, attempt, run.revision);
        } catch (error) {
          if (error instanceof GitHubError && error.issue === "failed") result = "failed";
          else throw error;
        }
      }
      const latest = await connection.api.get(route);
      match(latest, repo, run);
      requireThat(
        identifier(latest.id) === id &&
          latest.run_attempt === attempt &&
          latest.status === raw.status &&
          latest.conclusion === raw.conclusion,
        "stale",
      );
    }
  } else if (raw.status === "in_progress") result = "running";
  else if (raw.status === "waiting" || raw.status === "pending") result = "waiting";
  else requireThat(["queued", "requested"].includes(String(raw.status)));
  return { ...run, id, attempt, result, observedAt: stamp() };
}

export function runRecord(run: Run) {
  requireThat(run.kind === "verify");
  return parse("CheckRecord", {
    schema: 1,
    id: run.id || run.operation,
    revision: run.revision,
    environment: run.simulation ? "simulation" : "ci-sql",
    method: "automatic",
    result: active(run) ? "pending" : run.result === "passed" ? "passed" : "failed",
    observedAt: run.observedAt,
    detail: "verify." + run.result + "." + run.attempt,
  });
}
export async function requirePassed(connection: Connection, base: Files, saved: Revision, check: Run) {
  requireThat(check.kind === "verify" && check.result === "passed", "failed");
  const fresh = await refreshRun(connection, saved, check);
  requireThat(fresh.result === "passed" && fresh.attempt === check.attempt, "stale");
  await verifyRevision(connection, saved, base);
  return fresh;
}
