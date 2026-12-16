import { canonical, digest, type PublishPlan } from "../contracts/index.ts";
import { GitHubError, repoRoute, identifier, operatorOf, type Repo } from "../github/api.ts";
import { refreshRun, type Run } from "../github/actions.ts";
import {
  confirmConnection,
  inspect,
  readFile,
  type Connection,
  type Revision,
} from "../github/repository.ts";
import { ensure, type Arm } from "./arm.ts";
import { confirmReleased, readAccess, validateBinding } from "./access.ts";
import { ledgerPath, pending, readLedger, recent, snapshot, type Ledger } from "./history.ts";
import { assignment, activeAssignment, validateOperation, type Operation } from "./operation.ts";
import { recordedPolicy, type Pilot } from "./policy.ts";
import type { Published } from "./plan.ts";
import { approval } from "./workflow.ts";
import { observe } from "./release.ts";

async function locate(connection: Connection, repo: Repo, plan: PublishPlan, id?: string) {
  const { api } = connection;
  const response = await api.get(repoRoute(repo) + "/actions/workflows/deploy.yml");
  ensure(response.path === ".github/workflows/deploy.yml", "history");
  const candidate: Run = {
    kind: "deploy",
    operation: plan.operationId,
    workflowId: identifier(response.id),
    repoId: repo.id,
    actorId: operatorOf(repo).id,
    revision: plan.sha,
    digest: plan.digest,
    simulation: api.simulation,
    attempt: 1,
    result: "unconfirmed",
    observedAt: plan.createdAt,
    ...(id ? { id } : {}),
  };
  try {
    return await refreshRun(connection, { repo, head: plan.sha, digest: plan.digest, files: {} }, candidate);
  } catch (e) {
    if (!id && e instanceof GitHubError && e.issue === "unconfirmed") return candidate;
    throw e;
  }
}

// A later abandoned operation may sit above the last valid receipt. Walk
// only the linear release branch and read only the bounded metadata file.
async function reviewed(connection: Connection, repo: Repo, first: Ledger, release: Published) {
  const { api } = connection;
  let cursor = first;
  for (let depth = 0; depth < 16; depth++) {
    const { outcome, ...intent } = cursor.snapshot;
    if (outcome) {
      ensure(canonical(outcome) === canonical(release), "history");
      return digest(intent);
    }
    const { parents } = await inspect(api, repo, cursor.commit);
    ensure(parents.length === 1, "history");
    const { entries } = await inspect(api, repo, parents[0]);
    const entry = entries.find((e) => e.path === ledgerPath);
    ensure(entry && entry.size <= 65536 && entries.length <= 2, "history");
    const raw = await readFile(api, repo, entry);
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      ensure(false, "history");
    }
    const parsed = await snapshot(data, repo, api.simulation);
    ensure(canonical(parsed) + "\n" === raw, "history");
    cursor = { commit: parents[0], snapshot: parsed };
  }
  ensure(false, "history");
}

export async function checkRelease(
  arm: Arm,
  connection: Connection,
  repo: Repo,
  policy: Pilot,
  release: Published,
) {
  const { api } = connection;
  await confirmConnection(connection, repo);
  const grant = assignment(repo, policy, release);
  await validateBinding(grant);
  const ledger = await readLedger(api, repo);
  ensure(ledger && !pending(ledger), "history");
  const current = recent(ledger).current;
  ensure(current && canonical(current) === canonical(release), "changed");
  const status = await locate(connection, repo, release.plan, release.receipt.runId);
  ensure(status.result === "passed" && status.attempt === 1, "approval");
  const hash = await reviewed(connection, repo, ledger, release);
  await approval(api, repo, grant.runId, grant.policy, hash);
  await confirmReleased(arm, grant);
  const proof = await observe(arm, grant, release);
  ensure((await readLedger(api, repo))?.commit === ledger.commit, "stale");
  return proof;
}
export type Recovery =
  { kind: "release"; release: Published } | { kind: "interrupted" | "pending"; operation: Operation };
export async function recover(
  arm: Arm,
  connection: Connection,
  saved: Revision,
  policy: Pilot,
  ledger: Ledger,
): Promise<Recovery> {
  const { repo } = saved;
  const { api } = connection;
  await confirmConnection(connection, repo);
  const latest = await readLedger(api, repo);
  ensure(latest && canonical(latest) === canonical(ledger), "stale");
  ensure(!ledger.snapshot.retired, "history");
  const { plan, access, history } = ledger.snapshot;
  ensure(api.simulation === (policy.mode === "simulation"), "binding");
  const existing = recordedPolicy(policy, plan);
  await validateBinding({ repo, policy: existing, plan });
  if (!pending(ledger)) {
    const current = recent(ledger).current;
    if (current) {
      await validateBinding(assignment(repo, policy, current));
      return { kind: "release", release: current };
    }
  }
  ensure(!pending(ledger) || (plan.sha === saved.head && plan.digest === saved.digest), "stale");
  const run = await locate(connection, repo, plan);
  const operation: Operation = {
    plan,
    history,
    setup: { group: true, access },
    intent: ledger,
    run,
    recovered: true,
  };
  if (ledger.snapshot.abandoned) {
    const { abandoned, ...intent } = ledger.snapshot;
    operation.intent = { commit: ledger.commit, snapshot: intent };
  }
  await validateOperation(operation, { ...saved, head: plan.sha, digest: plan.digest }, api.simulation);
  if (run.id) {
    const live = await readAccess(
      arm,
      activeAssignment({ connection, revision: saved, arm, policy: existing, base: {} }, operation),
    );
    if (live.assignment && live.credential) operation.grantedAt = new Date().toISOString();
  }
  return { kind: pending(ledger) ? "pending" : "interrupted", operation };
}
