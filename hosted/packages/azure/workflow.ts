import { digest, type Files, type PublishPlan } from "../contracts/index.ts";
import {
  GitHub,
  branchName,
  identifier,
  list,
  obj,
  operatorOf,
  readRepo,
  repoRoute,
  sha,
  type Repo,
} from "../github/api.ts";
import { refreshRun, type Run } from "../github/actions.ts";
import { head, inspect, readFiles, type Revision } from "../github/repository.ts";
import { validateSource } from "../github/source.ts";
import { ensure } from "./arm.ts";
import { pending, readLedger, type Ledger } from "./history.ts";
import { recheck } from "./plan.ts";
import { environment, workflowPath, type Pilot } from "./policy.ts";

export const callerPath = ".github/workflows/deploy.yml";
export const releaseInputs = [
  "publish_id",
  "snapshot_digest",
  "expected_sha",
  "review_commit",
  "review_digest",
] as const;
export type Inputs = Record<(typeof releaseInputs)[number], string>;
export function caller(pin: string) {
  return `name: Deploy SQL test app
run-name: Deploy \${{ inputs.publish_id }}
on:
  workflow_dispatch:
    inputs:
      publish_id:
        description: Approved operation
        required: true
        type: string
      snapshot_digest:
        description: Reviewed source digest
        required: true
        type: string
      expected_sha:
        description: Approved default branch commit
        required: true
        type: string
      review_commit:
        description: Commit on sql-app-releases
        required: true
        type: string
      review_digest:
        description: Approved release record digest
        required: true
        type: string
permissions: {}
concurrency:
  group: sql-test-\${{ github.repository_id }}
  cancel-in-progress: false
jobs:
  deliver:
    permissions:
      contents: write
      actions: read
      id-token: write
    uses: ${workflowPath}@${sha(pin)}
    with:
      publish_id: \${{ inputs.publish_id }}
      snapshot_digest: \${{ inputs.snapshot_digest }}
      expected_sha: \${{ inputs.expected_sha }}
      review_commit: \${{ inputs.review_commit }}
      review_digest: \${{ inputs.review_digest }}
`;
}
export function workflowPin(base: Files) {
  const yaml = base[callerPath];
  const pin = yaml?.match(/^\s*uses: [^\s@]+@([a-f0-9]{40})$/m)?.[1];
  ensure(pin && yaml === caller(pin), "binding");
  return pin;
}
export async function dispatchInputs(ledger: Ledger): Promise<Inputs> {
  ensure(pending(ledger), "history");
  const { plan } = ledger.snapshot;
  return {
    publish_id: plan.operationId,
    snapshot_digest: plan.digest,
    expected_sha: plan.sha,
    review_commit: sha(ledger.commit),
    review_digest: await digest(ledger.snapshot),
  };
}
export function approvalText(hash: string) {
  ensure(/^sha256:[a-f0-9]{64}$/.test(hash), "approval");
  return "Deploy " + hash;
}
export async function approval(api: GitHub, repo: Repo, runId: string, policy: Pilot, hash: string) {
  const raw = await api.get(repoRoute(repo) + "/actions/runs/" + identifier(runId) + "/approvals");
  const relevant = list(raw.reviews).filter((review) =>
    list(review.environments).some((env) => env.name === environment),
  );
  ensure(
    relevant.length > 0 &&
      relevant.every(
        (review) =>
          review.state === "approved" &&
          review.comment === approvalText(hash) &&
          identifier(obj(review.user).id) === policy.reviewerId &&
          obj(review.user).type === "User" &&
          policy.reviewerId !== repo.owner.id &&
          policy.reviewerId !== operatorOf(repo).id,
      ),
    "approval",
  );
}

export function verification(plan: PublishPlan, simulation: boolean): Run {
  return {
    kind: "verify",
    id: plan.verifyRunId,
    operation: plan.verifyOperation,
    repoId: plan.repoId,
    actorId: plan.githubActorId,
    workflowId: plan.verifyWorkflowId,
    simulation,
    digest: plan.digest,
    revision: plan.sha,
    attempt: plan.verifyAttempt,
    result: "passed",
    observedAt: plan.createdAt,
  };
}

export async function confirmInputs(api: GitHub, repo: Repo, inputs: Inputs, writingReceipt = false) {
  const verified = readRepo(await api.get(repoRoute(repo)), repo.owner, repo.name, repo.id, repo.operator);
  ensure(
    verified.branch === branchName(repo.branch) &&
      (writingReceipt || (await head(api, repo)) === sha(inputs.expected_sha)),
    "changed",
  );
  const ledger = await readLedger(api, repo);
  ensure(ledger && pending(ledger), "history");
  const expected = await dispatchInputs(ledger);
  ensure(
    releaseInputs.every((name) => inputs[name] === expected[name]),
    "approval",
  );
  return ledger;
}

// Read git objects as bounded UTF-8 data. The branch cannot supply a workflow
// pin, a dependency, a file path on disk, a CLI argument or administrative SQL.
export async function sourceForJob(api: GitHub, repo: Repo, inputs: Inputs, base: Files, policy: Pilot) {
  const ledger = await confirmInputs(api, repo, inputs);
  const { plan, history } = ledger.snapshot;
  ensure(workflowPin(base) === policy.workflow && plan.workflow === policy.workflow, "binding");
  const { entries } = await inspect(api, repo, plan.sha);
  const files = await readFiles(api, repo, entries, base);
  const revision: Revision = { repo, head: plan.sha, digest: await validateSource(base, files), files };
  const check = verification(plan, api.simulation);
  const verify = await refreshRun({ api, owner: operatorOf(repo) }, revision, check);
  ensure(verify.result === "passed" && verify.attempt === check.attempt, "approval");
  const review = { base, revision, policy, history, verify };
  await recheck(review, plan);
  return { review, ledger };
}

export async function confirmJob(
  api: GitHub,
  repo: Repo,
  runId: string,
  inputs: Inputs,
  policy: Pilot,
  revision: Revision,
) {
  const {
    snapshot: { plan },
  } = await confirmInputs(api, repo, inputs);
  const check = verification(plan, api.simulation);
  const actual = await refreshRun({ api, owner: operatorOf(repo) }, revision, check);
  ensure(actual.result === "passed" && actual.attempt === check.attempt, "approval");
  await approval(api, repo, runId, policy, inputs.review_digest);
}
