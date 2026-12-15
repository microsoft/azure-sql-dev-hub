import { digest, parse, release, type Receipt } from "../contracts/index.ts";
import { Arm, ensure } from "./arm.ts";
import { confirmAccess, type Assignment } from "./access.ts";
import {
  active,
  appShell,
  attach,
  checkAttached,
  configure,
  currentApp,
  enforceAuth,
  guard,
  origin,
  verifyNames,
} from "./builder.ts";
import { deliver, verifyDenial } from "./delivery.ts";
import { fresh, recheck, type Published, type Review } from "./plan.ts";
import { administrator, initialize, inspectDatabase, provision, type Migrate } from "./sql.ts";

export const phases = [
  "approval",
  "resources",
  "authentication",
  "database",
  "build",
  "probe",
  "receipt",
] as const;
export type Phase = (typeof phases)[number];

export interface Execution {
  arm: Arm;
  grant: Assignment;
  review: Review;
  login: string;
  migrate: Migrate;
  probe: typeof fetch;
  authorize: () => Promise<void>;
  progress: (step: Phase) => Promise<void>;
}

// This function is shared by a controlled job and the isolated rehearsal.
// The production entry point checks job identity and protected approval first.
// Neither mode checks out or executes project code.
export async function execute(execution: Execution): Promise<Published> {
  const { arm, grant, review, progress, login, authorize } = execution;
  const { plan, access, runId } = grant;
  const { current, rollback } = review.history;
  await progress("approval");
  await authorize();
  const bundle = await recheck(review, plan);
  ensure(
    grant.repo.id === review.revision.repo.id &&
      grant.policy === review.policy &&
      access.setup === (current?.evidence.setup || plan.operationId),
    "binding",
  );
  await confirmAccess(arm, grant);
  await progress("resources");
  const db = await provision(arm, grant, login, current);
  const shell = await appShell(arm, grant, current);
  await progress("authentication");
  await enforceAuth(arm, grant, true);
  const app = await attach(arm, grant, db.runtime, shell);
  await progress("database");
  // Re-check before a temporary SQL administrator change. Restoration itself
  // must remain unconditional if the operator pauses during migration.
  if (plan.mode === "create" || plan.mode === "migrate") {
    await authorize();
    fresh(plan);
    await confirmAccess(arm, grant);
  }
  await initialize(arm, grant, login, db, bundle.trusted, execution.migrate);
  // Fresh head, approval and principal checks after the long SQL operation.
  await authorize();
  fresh(plan);
  await confirmAccess(arm, grant);
  await progress("build");
  const configuration = await configure(arm, grant, db, app, current);
  const live = await deliver(
    arm,
    grant,
    app.created,
    configuration.site,
    configuration.etag,
    bundle,
    async () => {
      await authorize();
      fresh(plan);
      await confirmAccess(arm, grant);
    },
    current,
    rollback,
  );
  await progress("probe");
  await verifyDenial(arm, grant, live, execution.probe);
  const receipt: Receipt = parse("Receipt", {
    schema: 1,
    release,
    repoId: plan.repoId,
    operationId: plan.operationId,
    sha: rollback?.receipt.sha || plan.sha,
    digest: rollback?.receipt.digest || plan.digest,
    environment: grant.policy.mode,
    runId,
    observedAt: new Date().toISOString(),
    activeAppVersionId: live.activeAppVersionId,
    activeDeploymentId: live.activeDeploymentId,
    ...(current
      ? {
          previousAppVersionId: current.receipt.activeAppVersionId,
          previousDeploymentId: current.receipt.activeDeploymentId,
        }
      : {}),
  });
  const result: Published = {
    plan,
    access,
    receipt,
    evidence: {
      setup: access.setup,
      runtime: db.runtime,
      databaseId: db.databaseId,
      appCreated: app.created,
      origin: live.origin,
      configDigest: rollback?.evidence.configDigest || configuration.configDigest,
      columnCount: rollback && current ? current.evidence.columnCount : bundle.columns.length,
      archiveDigest: plan.archiveDigest,
    },
  };
  await observe(arm, grant, result);
  await progress("receipt");
  return result;
}

// Re-read from the owner's ARM session. Neither an annotation, an approved
// intent nor a successful workflow conclusion establishes live state.
export async function observe(arm: Arm, grant: Assignment, published: Published) {
  const { access, plan, runId, policy } = grant;
  const { receipt, evidence } = published;
  ensure(
    (await digest(plan)) === (await digest(published.plan)) &&
      (await digest(access)) === (await digest(published.access)) &&
      receipt.operationId === plan.operationId &&
      receipt.repoId === plan.repoId &&
      receipt.runId === runId &&
      receipt.environment === policy.mode &&
      access.setup === evidence.setup &&
      plan.archiveDigest === evidence.archiveDigest,
    "history",
  );
  const verified = await inspectDatabase(arm, grant, published);
  ensure((await administrator(arm, plan)) === plan.owner, "cleanup");
  await enforceAuth(arm, grant);
  const app = await currentApp(arm, grant);
  ensure(app.created === evidence.appCreated, "ownership");
  checkAttached(app, plan, verified.runtime);
  verifyNames(app);
  guard(app, receipt);
  const site = origin(app.runtime.url, policy);
  ensure(site === evidence.origin, "activation");
  return { ...active(app), origin: site };
}
