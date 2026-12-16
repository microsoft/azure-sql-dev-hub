import { compile, getModel } from "../compiler/model.ts";
import {
  digest,
  is,
  parse,
  release,
  sha256,
  type Files,
  type PublishPlan,
  type Receipt,
} from "../contracts/index.ts";
import { archive } from "../contracts/integrity.ts";
import { validateSource } from "../github/source.ts";
import { operatorOf } from "../github/api.ts";
import { type Run } from "../github/actions.ts";
import { confirmId, operationId, type Revision } from "../github/repository.ts";
import { ensure, uuid } from "./arm.ts";
import { addresses, manifest, region, targetOf, type Target } from "./inventory.ts";
import { type Discovery } from "./preflight.ts";
import { policyHash, recordedPolicy, type Pilot } from "./policy.ts";

export const planLifetime = 30 * 60 * 1000;
export interface Client {
  clientId: string;
  principalId: string;
}
export interface Access extends Client {
  setup: string;
  roleId: string;
  assignment: string;
}
export interface Evidence {
  setup: string;
  runtime: Client;
  databaseId: string;
  appCreated: string;
  origin: string;
  configDigest: string;
  columnCount: number;
  archiveDigest: string;
}
export interface Published {
  plan: PublishPlan;
  access: Access;
  evidence: Evidence;
  receipt: Receipt;
}
export interface History {
  current?: Published;
  rollback?: Published;
}
export interface Consent {
  allowCrossRegion: boolean;
  allowAzureServices: boolean;
  allowCosts: boolean;
  syntheticOnly: boolean;
}

export function admissionKey(id: string) {
  const key = confirmId(id);
  return uuid(
    [key.slice(0, 8), key.slice(8, 12), key.slice(12, 16), key.slice(16, 20), key.slice(20)].join("-"),
  );
}
export async function payload(base: Files, revision: Revision) {
  const { files } = revision;
  ensure((await validateSource(base, files)) === revision.digest, "changed");
  const model = getModel(files);
  const trusted = compile(base, model);
  const columns = model.fields.map(({ id, kind }) => ({ id, kind }));
  // Never execute a script from the supplied tree. The only editable payload
  // is source for the UI in the service's build sandbox. SQL is regenerated.
  const inputs = Object.fromEntries(
    Object.entries(files)
      .filter(([path]) => path === "builder.yaml" || path.startsWith("dab/"))
      .map(([path, text]) => [path, path.startsWith("dab/ui/src/") ? text : trusted[path]]),
  );
  const bytes = archive(inputs);
  return {
    bytes,
    manifest: trusted["builder.yaml"],
    trusted,
    columns,
    archiveDigest: await sha256(bytes),
    structureDigest: await digest(columns),
  };
}

export interface Review {
  base: Files;
  revision: Revision;
  verify: Run;
  policy: Pilot;
  history: History;
}
async function sameEnvironment(previous: Published, target: Target, { revision, policy }: Review) {
  const { plan, receipt, evidence } = previous;
  ensure(is("PublishPlan", plan), "history");
  ensure(
    (await policyHash(recordedPolicy(policy, plan), revision.repo, target)) === plan.policyDigest,
    "changed",
  );
  ensure(
    is("Receipt", receipt) &&
      receipt.operationId === plan.operationId &&
      receipt.environment === policy.mode &&
      plan.repoId === revision.repo.id &&
      receipt.repoId === plan.repoId &&
      plan.subscription === target.subscription &&
      plan.owner === target.owner &&
      plan.tenant === target.tenant &&
      plan.sqlRegion === target.sqlRegion &&
      addresses(plan).rg === addresses(target).rg &&
      plan.githubOwnerId === revision.repo.owner.id &&
      plan.githubActorId === operatorOf(revision.repo).id &&
      Number.isSafeInteger(evidence.columnCount) &&
      evidence.columnCount >= 0 &&
      evidence.columnCount <= 12,
    "history",
  );
}

async function compose(review: Review, supplied: Target, id: string, time: number) {
  const {
    revision,
    base,
    verify,
    policy,
    history: { current, rollback },
  } = review;
  const { repo } = revision;
  const target = await targetOf(repo, supplied, supplied.sqlRegion);
  ensure(
    target.app === supplied.app &&
      target.group === supplied.group &&
      target.server === supplied.server &&
      target.region === supplied.region,
    "changed",
  );
  ensure(
    verify.id &&
      verify.kind === "verify" &&
      verify.repoId === repo.id &&
      verify.actorId === operatorOf(repo).id &&
      verify.result === "passed" &&
      verify.revision === revision.head &&
      verify.digest === revision.digest &&
      verify.simulation === (policy.mode === "simulation"),
    "approval",
  );
  const policyDigest = await policyHash(policy, repo, target);
  const bundle = await payload(base, revision);
  let mode: PublishPlan["mode"] = "create";
  if (current) {
    await sameEnvironment(current, target, review);
    ensure(current.plan.operationId !== id, "changed");
    if (rollback) {
      await sameEnvironment(rollback, target, review);
      ensure(
        current.plan.previousDigest === (await digest(rollback)) &&
          current.receipt.previousAppVersionId === rollback.receipt.activeAppVersionId &&
          current.receipt.previousDeploymentId === rollback.receipt.activeDeploymentId &&
          current.evidence.setup === rollback.evidence.setup &&
          current.receipt.activeAppVersionId !== rollback.receipt.activeAppVersionId,
        "history",
      );
      mode = "rollback";
    } else {
      const count = current.evidence.columnCount;
      ensure(
        bundle.columns.length >= count &&
          (await digest(bundle.columns.slice(0, count))) === current.plan.structureDigest,
        "changed",
      );
      mode = bundle.columns.length === count ? "update" : "migrate";
    }
  } else ensure(!rollback, "history");

  const plan = parse("PublishPlan", {
    ...target,
    schema: 1,
    release,
    repoId: repo.id,
    githubOwnerId: repo.owner.id,
    githubActorId: operatorOf(repo).id,
    sha: revision.head,
    digest: revision.digest,
    operationId: confirmId(id),
    workflow: policy.workflow,
    verifyRunId: verify.id,
    verifyAttempt: verify.attempt,
    verifyWorkflowId: verify.workflowId,
    verifyOperation: verify.operation,
    createdAt: new Date(time).toISOString(),
    expiresAt: new Date(time + planLifetime).toISOString(),
    mode,
    policyDigest,
    inventoryDigest: await digest(manifest(target)),
    allowCrossRegion: target.sqlRegion !== region,
    allowAzureServices: true,
    allowCosts: true,
    syntheticOnly: true,
    archiveDigest: rollback?.evidence.archiveDigest || bundle.archiveDigest,
    structureDigest: rollback && current ? current.plan.structureDigest : bundle.structureDigest,
    ...(current ? { previousDigest: await digest(current) } : {}),
    ...(rollback ? { rollbackDigest: await digest(rollback) } : {}),
  });
  return { plan, bundle };
}

export async function approve(review: Review, discovery: Discovery, consent: Consent) {
  const now = Date.now();
  ensure(now >= discovery.checkedAt && now - discovery.checkedAt < 5 * 60 * 1000, "stale");
  ensure(
    consent.allowAzureServices === true &&
      consent.allowCosts === true &&
      consent.syntheticOnly === true &&
      consent.allowCrossRegion === (discovery.target.sqlRegion !== region),
    "consent",
  );
  return (await compose(review, discovery.target, operationId(), now)).plan;
}
export function fresh(plan: PublishPlan, now = Date.now()) {
  ensure(
    is("PublishPlan", plan) &&
      Date.parse(plan.createdAt) <= now + 30000 &&
      now < Date.parse(plan.expiresAt) &&
      Date.parse(plan.expiresAt) - Date.parse(plan.createdAt) === planLifetime,
    "stale",
  );
}
export async function recheck(review: Review, supplied: PublishPlan) {
  fresh(supplied);
  const { plan, bundle } = await compose(
    review,
    supplied,
    supplied.operationId,
    Date.parse(supplied.createdAt),
  );
  ensure((await digest(plan)) === (await digest(supplied)), "changed");
  return bundle;
}
