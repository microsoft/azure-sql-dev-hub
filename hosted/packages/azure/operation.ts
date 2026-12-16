import { digest, is, type Files, type PublishPlan } from "../contracts/index.ts";
import {
  identifier,
  repoRoute,
  sha,
  sameOwner,
  operatorOf,
  selectedOwner,
  type Repo,
} from "../github/api.ts";
import { active, dispatch, refreshRun, requirePassed, type Run } from "../github/actions.ts";
import { type Connection, type Revision, type Write } from "../github/repository.ts";
import { Arm, ensure } from "./arm.ts";
import {
  authorize,
  checkRole,
  prepareIdentity,
  readAccess,
  revoke,
  validateBinding,
  type Assignment,
  type Setup,
} from "./access.ts";
import {
  closeIntent,
  pending,
  published,
  readLedger,
  recent,
  recordIntent,
  releaseIntent,
  snapshot,
  type Ledger,
} from "./history.ts";
import { fresh, recheck, type History, type Published } from "./plan.ts";
import { recordedPolicy, type Pilot } from "./policy.ts";
import { observe, phases, type Phase } from "./release.ts";
import { approval, confirmInputs, dispatchInputs, verification, workflowPin } from "./workflow.ts";

// Recovery data only. It cannot select a provider, set a policy, name an
// arbitrary resource or supply credentials. Check provider state before writes.
export interface Operation {
  plan: PublishPlan;
  history: History;
  parent?: string;
  setup: Setup;
  intent?: Ledger;
  run?: Run;
  grantedAt?: string;
  revokedAt?: string;
  cancelledAt?: string;
  phase?: Phase;
  recovered?: true;
}
export interface Owner {
  base: Files;
  connection: Connection;
  revision: Revision;
  policy: Pilot;
  arm: Arm;
}
type Step = "identity" | "dispatch" | "access" | "revoke" | "receipt";
export interface Progress {
  remember: Write<Operation>;
  started?: (step: Step) => void;
}
const now = () => new Date().toISOString();
const compare = async (one: unknown, other: unknown) =>
  ensure((await digest(one)) === (await digest(other)), "history");

export async function validateOperation(state: Operation, saved: Revision, simulation: boolean) {
  const { plan, setup, run, history, intent, parent, phase } = state;
  const { repo } = saved;
  ensure(
    is("PublishPlan", plan) &&
      plan.repoId === repo.id &&
      plan.githubOwnerId === repo.owner.id &&
      plan.githubActorId === operatorOf(repo).id &&
      plan.sha === saved.head &&
      plan.digest === saved.digest,
    "history",
  );
  if (state.recovered !== undefined) ensure(state.recovered === true && run, "history");
  if (parent) sha(parent);
  if (history.current) published(history.current, repo, simulation);
  if (history.rollback) published(history.rollback, repo, simulation);
  ensure(
    plan.previousDigest === (history.current ? await digest(history.current) : undefined) &&
      plan.rollbackDigest === (history.rollback ? await digest(history.rollback) : undefined),
    "history",
  );
  ensure(!setup.group || setup.group === true, "history");
  if (setup.access) await snapshot(releaseIntent(plan, setup.access, history), repo, simulation);
  if (intent) {
    sha(intent.commit);
    ensure(setup.access && setup.group && pending(intent), "history");
    await compare(intent.snapshot, releaseIntent(plan, setup.access, history));
  }
  if (run) {
    if (run.id) identifier(run.id);
    identifier(run.workflowId);
    ensure(
      intent &&
        run.kind === "deploy" &&
        run.revision === plan.sha &&
        run.digest === plan.digest &&
        run.actorId === operatorOf(repo).id &&
        run.operation === plan.operationId &&
        run.repoId === repo.id &&
        run.simulation === simulation &&
        ["queued", "waiting", "running", "unconfirmed", "failed", "cancelled", "passed"].includes(run.result),
      "history",
    );
  }
  for (const stamp of [state.grantedAt, state.revokedAt, state.cancelledAt])
    if (stamp !== undefined)
      ensure(run?.id && typeof stamp === "string" && Number.isFinite(Date.parse(stamp)), "history");
  if (phase !== undefined) ensure(simulation && run?.id && phases.includes(phase), "history");
}
export function assignment(repo: Repo, policy: Pilot, item: Published): Assignment {
  return {
    repo,
    policy: recordedPolicy(policy, item.plan),
    plan: item.plan,
    access: item.access,
    runId: item.receipt.runId,
  };
}
export function activeAssignment(context: Owner, state: Operation): Assignment {
  const { plan, run, setup } = state;
  ensure(run?.id && setup.access && state.intent, "binding");
  return {
    repo: context.revision.repo,
    policy: context.policy,
    plan,
    access: setup.access,
    runId: identifier(run.id),
  };
}

export function begin(plan: PublishPlan, before?: Ledger): Operation {
  ensure(!before || !pending(before), "pending");
  const { current, rollback } = recent(before);
  const history: History = plan.mode === "rollback" ? { current, rollback } : current ? { current } : {};
  return { plan, history, ...(before ? { parent: before.commit } : {}), setup: {} };
}

export async function openOperation(context: Owner, initial: Operation, progress: Progress) {
  const { base, revision, connection, arm, policy } = context;
  const { repo } = revision;
  const { api } = connection;
  const { plan, history } = initial;
  const existing = recordedPolicy(policy, plan);
  const binding = { repo, plan, policy: existing };
  const recovery = { ...context, policy: existing };
  await validateOperation(initial, revision, api.simulation);
  ensure(
    api.simulation === (policy.mode === "simulation") &&
      workflowPin(base) === policy.workflow &&
      sameOwner(connection.owner, operatorOf(repo)) &&
      selectedOwner(connection.installation, repo),
    "binding",
  );
  await validateBinding(binding);
  let state = initial;
  async function update(patch: Partial<Operation>) {
    const next = { ...state, ...patch };
    await progress.remember(next);
    state = next;
  }
  async function checkApproval() {
    fresh(plan);
    const verify = await requirePassed(connection, base, revision, verification(plan, api.simulation));
    await recheck({ base, revision, policy, history, verify }, plan);
  }
  async function refresh() {
    ensure(state.run, "pending");
    const run = await refreshRun(connection, revision, state.run);
    await update({ run });
    return run;
  }
  async function removeAccess() {
    const grant = activeAssignment(recovery, state);
    progress.started?.("revoke");
    await revoke(arm, grant);
    await update({ revokedAt: now() });
  }
  async function inspectPrevious() {
    if (!history.current) return;
    const previous = assignment(repo, policy, history.current);
    await validateBinding(previous);
    await observe(arm, previous, history.current);
    const access = await readAccess(arm, previous);
    ensure(!access.assignment && !access.credential, "cleanup");
  }
  // Explicit owner action. Start at most once. If dispatch was interrupted,
  // refreshRun locates the same operation and never dispatches a second one.
  async function launch() {
    ensure(plan.workflow === policy.workflow, "binding");
    ensure(!state.recovered && !state.cancelledAt && !state.revokedAt, "operation");
    await checkApproval();
    if (!state.intent) {
      const before = await readLedger(api, repo);
      if (before && pending(before)) {
        ensure(state.setup.access, "pending");
        await compare(before.snapshot, releaseIntent(plan, state.setup.access, history));
        await update({ intent: before });
      } else {
        ensure(state.parent === before?.commit, "stale");
        await compare(history, begin(plan, before).history);
        await inspectPrevious();
        progress.started?.("identity");
        await checkRole(arm, binding);
        const access = await prepareIdentity(arm, binding, history.current, state.setup, async (setup) =>
          update({ setup }),
        );
        fresh(plan);
        const intent = await recordIntent(api, repo, before, releaseIntent(plan, access, history));
        await update({ intent });
      }
    }
    ensure(state.intent, "history");
    const inputs = await dispatchInputs(state.intent);
    await confirmInputs(api, repo, inputs);
    if (!state.run) {
      fresh(plan);
      progress.started?.("dispatch");
      await dispatch(connection, base, revision, async (run) => update({ run }), {
        operation: plan.operationId,
        inputs,
      });
    }
    const run = await refresh();
    if (!active(run)) return;
    ensure(run.attempt === 1, "approval");
    if (state.grantedAt) return;
    await confirmInputs(api, repo, inputs);
    progress.started?.("access");
    await authorize(arm, activeAssignment(context, state), run);
    await update({ grantedAt: now() });
  }
  async function cancel() {
    const run = await refresh();
    if (!active(run)) return;
    ensure(run.id, "operation");
    await update({ cancelledAt: now() });
    await api.request("POST", repoRoute(repo) + "/actions/runs/" + identifier(run.id) + "/cancel");
    await refresh();
  }
  // A green job or a JSON file alone cannot turn on the app link.
  async function settle(): Promise<Published | undefined> {
    const run = await refresh();
    if (active(run)) return;
    if (run.id && !state.revokedAt) await removeAccess();
    if (run.result !== "passed") return;
    ensure(run.id && run.attempt === 1 && state.intent, "approval");
    progress.started?.("receipt");
    const ledger = await readLedger(api, repo);
    ensure(ledger?.snapshot.outcome, "history");
    const { outcome, ...saved } = ledger.snapshot;
    await compare(saved, state.intent.snapshot);
    await approval(api, repo, run.id, existing, (await dispatchInputs(state.intent)).review_digest);
    const grant = activeAssignment(recovery, state);
    const access = await readAccess(arm, grant);
    ensure(!access.assignment && !access.credential, "cleanup");
    await observe(arm, grant, outcome);
    return outcome;
  }
  async function close(noMatchingRun = false) {
    if (state.run) {
      if (!state.run.id && state.run.result === "unconfirmed" && noMatchingRun) {
        // No grant was made without an observed run ID. Closing the intent
        // also prevents a late protected job from passing its checks.
        ensure(!state.grantedAt && !state.revokedAt, "operation");
      } else if (state.run.id) {
        const run = await refresh();
        ensure(!active(run) && run.result !== "passed", "pending");
        await removeAccess();
      } else ensure(state.run.result === "failed", "pending");
    }
    const latest = await readLedger(api, repo);
    if (latest?.snapshot.plan.operationId === plan.operationId) {
      ensure(state.setup.access && !latest.snapshot.outcome, "history");
      const { abandoned, ...before } = latest.snapshot;
      await compare(before, releaseIntent(plan, state.setup.access, history));
      if (!abandoned) await closeIntent(api, repo, latest);
    } else ensure(!state.intent && state.parent === latest?.commit, "history");
  }
  return {
    launch,
    refresh,
    settle,
    removeAccess,
    cancel,
    close,
    current: () => state,
    phase: (phase: Phase) => update({ phase }),
  };
}
