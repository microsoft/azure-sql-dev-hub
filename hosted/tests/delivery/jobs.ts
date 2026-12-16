import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { simulatedGrant } from "../../packages/rehearsal/github.ts";
import { approvalText } from "../../packages/azure/workflow.ts";
import { phases } from "../../packages/azure/release.ts";
import { readLedger } from "../../packages/azure/history.ts";
import { credential, readAccess } from "../../packages/azure/access.ts";
import { audience, environment, issuer, workflowPath } from "../../packages/azure/policy.ts";
import type { prepare } from "./run.ts";
export type Session = Awaited<ReturnType<typeof prepare>>;

// Every value belongs to the in-memory providers. Never forward the test
// process environment or use an external token source.
export function job(session: Session, root: string) {
  const { grant, inputs, main, plan, run } = session;
  const { owner, operator, branch, name, id } = grant.repo;
  assert.ok(operator);
  const repo = owner.login + "/" + name;
  const ref = "refs/heads/" + branch;
  const caller = repo + "/.github/workflows/deploy.yml@" + ref;
  const summary = join(root, "summary.md");
  const output = join(root, "deployment.txt");
  const shared: NodeJS.ProcessEnv = {
    GITHUB_ACTIONS: "true",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: repo,
    GITHUB_REPOSITORY_ID: id,
    GITHUB_REPOSITORY_OWNER_ID: owner.id,
    GITHUB_ACTOR: operator.login,
    GITHUB_TRIGGERING_ACTOR: operator.login,
    GITHUB_ACTOR_ID: operator.id,
    GITHUB_REF: ref,
    GITHUB_REF_NAME: branch,
    GITHUB_RUN_ID: grant.runId,
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_WORKFLOW_REF: caller,
    GITHUB_SHA: run.head_sha,
    PUBLISH_ID: inputs.publish_id,
    EXPECTED_SHA: inputs.expected_sha,
    SNAPSHOT_DIGEST: inputs.snapshot_digest,
    REVIEW_COMMIT: inputs.review_commit,
    REVIEW_DIGEST: inputs.review_digest,
    RELEASE_GITHUB_TOKEN: simulatedGrant().token,
    GITHUB_STEP_SUMMARY: summary,
  };
  const token = "job-request-local-only";
  const url = "https://pipelines.actions.githubusercontent.com/fake?api-version=2";
  const deployment = {
    ...shared,
    GITHUB_OUTPUT: output,
    RECOVERY_LOGIN: "owner@example.invalid",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: token,
    ACTIONS_ID_TOKEN_REQUEST_URL: url,
  };
  const approval = approvalText(inputs.review_digest);
  const payload = () => {
    const now = Math.floor(Date.now() / 1000);
    return {
      iss: issuer,
      aud: audience,
      sub: credential(grant).subject,
      exp: now + 300,
      nbf: now - 15,
      iat: now,
      actor: operator.login,
      actor_id: operator.id,
      repository: repo,
      repository_id: id,
      repository_owner_id: owner.id,
      repository_visibility: "private",
      ref,
      ref_type: "branch",
      sha: plan.sha,
      event_name: "workflow_dispatch",
      runner_environment: "github-hosted",
      environment,
      run_id: grant.runId,
      run_attempt: "1",
      workflow_ref: caller,
      workflow_sha: plan.sha,
      job_workflow_ref: workflowPath + "@" + plan.workflow,
      job_workflow_sha: plan.workflow,
    };
  };
  async function review(accept = true) {
    assert.equal(session.approval, approval);
    assert.equal(inputs.expected_sha, session.revision.head);
    assert.equal(inputs.snapshot_digest, session.revision.digest);
    await assert.rejects(main("review", deployment), /binding/);
    await assert.rejects(main("review", { ...shared, REVIEW_DIGEST: "sha256:" + "9".repeat(64) }));
    assert.ok(!existsSync(summary));
    await main("review", shared);
    const text = readFileSync(summary, "utf8");
    for (const match of [approval, inputs.review_commit, session.revision.head])
      assert.ok(text.includes(match));
    assert.ok(!text.includes(token));
    assert.ok(!existsSync(output));
    await assert.rejects(main("deploy", deployment), /approval/);
    run.approval = approvalText("sha256:" + "8".repeat(64));
    await assert.rejects(main("deploy", deployment), /approval/);
    assert.ok(!existsSync(output));
    if (!accept) {
      run.status = "completed";
      run.conclusion = "failure";
      return;
    }
    run.approval = approval;
    run.status = "in_progress";
    // A reviewed release still defers to the latest workspace switches and
    // starter identity. Neither refusal may acquire tokens or produce output.
    session.controls.paused = ["deploy"];
    await assert.rejects(main("deploy", deployment), /paused/);
    session.controls.paused = [];
    const hash = session.controls.starterHash;
    session.controls.starterHash = "sha256:" + "7".repeat(64);
    await assert.rejects(main("deploy", deployment), /outdated/);
    session.controls.starterHash = hash;
    assert.ok(!existsSync(output));
  }
  async function record() {
    const result = /^result=([a-zA-Z0-9_-]+)\n$/.exec(readFileSync(output, "utf8"));
    assert.ok(result);
    const receipt = JSON.parse(Buffer.from(result[1], "base64url").toString("utf8"));
    assert.equal(receipt.receipt.runId, grant.runId);
    assert.equal(receipt.receipt.sha, session.revision.head);
    assert.equal(receipt.receipt.digest, session.revision.digest);
    assert.equal(receipt.evidence.archiveDigest, plan.archiveDigest);
    assert.deepEqual(receipt.plan, plan);
    const text = readFileSync(summary, "utf8");
    for (const phase of phases) assert.ok(text.includes("| " + phase + " | pass |"));
    for (const secret of [token, deployment.RECOVERY_LOGIN, shared.RELEASE_GITHUB_TOKEN!, result[1]])
      assert.ok(!text.includes(secret));
    const env = { ...shared, RELEASE_RESULT: result[1] };
    await assert.rejects(main("record", { ...deployment, RELEASE_RESULT: result[1] }), /binding/);
    const mismatched = { ...receipt, receipt: { ...receipt.receipt, runId: "9999" } };
    await assert.rejects(
      main("record", {
        ...env,
        RELEASE_RESULT: Buffer.from(JSON.stringify(mismatched)).toString("base64url"),
      }),
    );
    const read = () => readLedger(session.api, grant.repo);
    assert.equal((await read())?.snapshot.outcome, undefined);
    await main("record", env);
    const recorded = await read();
    assert.deepEqual(recorded?.snapshot.outcome, receipt);
    await main("record", env);
    assert.deepEqual(await read(), recorded);
    run.status = "completed";
    run.conclusion = "success";
    return recorded!.snapshot.outcome!;
  }
  async function checkAccessRemoved() {
    // The regular checkout remains ineligible, even with the synthetic receipt.
    await assert.rejects(readAccess(session.azure.arm, grant), /binding/);
    const access = await session.checkAccess();
    assert.ok(!access.assignment && !access.credential);
  }
  return { shared, deployment, review, record, checkAccessRemoved, url, token, payload, output, summary };
}
