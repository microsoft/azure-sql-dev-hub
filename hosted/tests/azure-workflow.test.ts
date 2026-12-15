import { test } from "node:test";
import assert from "node:assert/strict";
import { type Files } from "../packages/contracts/index.ts";
import { inspect, head } from "../packages/github/repository.ts";
import { refreshRun } from "../packages/github/actions.ts";
import { contents } from "../packages/rehearsal/github.ts";
import { simulatedProbe } from "../packages/rehearsal/builder.ts";
import {
  confirmJob,
  sourceForJob,
  approvalText,
  approval,
  callerPath,
  workflowPin,
} from "../packages/azure/workflow.ts";
import {
  readLedger,
  recordResult,
  closeIntent,
  pending,
  recent,
  snapshot,
} from "../packages/azure/history.ts";
import { authorize } from "../packages/azure/access.ts";
import { execute } from "../packages/azure/release.ts";
import { issue } from "./azure-fixture.ts";
import { prepared, pin } from "./workflow-fixture.ts";

test("the trusted job reads private data, recomputes outputs and records evidence without touching the app branch", async () => {
  const { arm, repo, api, world, revision, connection, start, base, policy } = await prepared();
  const app = world.repos[0];
  assert.equal(workflowPin(base), pin);
  assert.equal(await readLedger(api, repo), undefined);
  const { ledger, grant, inputs, run, job } = await start();
  assert.equal(app.head, revision.head);
  assert.equal(app.ledger, ledger.commit);
  assert.equal((await inspect(api, repo, ledger.commit)).parents.length, 0);
  assert.equal((await refreshRun(connection, revision, run)).result, "waiting");
  const review = await sourceForJob(api, repo, inputs, base, policy);
  assert.deepEqual(review.ledger, ledger);
  assert.equal(review.review.revision.head, revision.head);
  const check = () => confirmJob(api, repo, run.id!, inputs, policy, review.review.revision);
  await assert.rejects(check(), issue("approval"));
  job.approval = "looks good";
  await assert.rejects(check(), issue("approval"));
  job.approval = approvalText(inputs.review_digest);
  await check();
  await authorize(arm, grant, run);
  const result = await execute({
    arm,
    grant,
    review: review.review,
    login: "owner@example.invalid",
    authorize: check,
    migrate: async () => {},
    progress: async () => {},
    probe: simulatedProbe,
  });
  const completed = await recordResult(api, repo, ledger, result);
  assert.deepEqual(await recordResult(api, repo, ledger, result), completed);
  assert.equal(pending(completed), false);
  assert.deepEqual(recent(completed).current, result);
  assert.equal(await head(api, repo), revision.head);
  assert.equal(contents(app)[callerPath], base[callerPath]);
  const record = contents(app, app.ledger);
  assert.deepEqual(JSON.parse(record[".azuresql/receipt.json"]), result.receipt);
  assert.deepEqual((await inspect(api, repo, completed.commit)).parents, [ledger.commit]);
  await assert.rejects(closeIntent(api, repo, ledger), issue("stale"));
  await assert.rejects(
    approval(api, repo, run.id!, { ...policy, reviewerId: "3000" }, inputs.review_digest),
    issue("approval"),
  );
});

test("a lost branch creation reply is recovered by exact contents, concurrent tabs cannot overwrite a pending release", async () => {
  let lost = false;
  const { api, repo, submit, world } = await prepared({
    intercept(method, path, r) {
      if (method === "POST" && path.endsWith("/git/refs") && !lost) {
        lost = true;
        throw new Error();
      }
      return r;
    },
  });
  await assert.rejects(submit());
  const existing = world.repos[0].ledger;
  const recovered = await submit();
  assert.equal(existing, recovered.commit);
  assert.equal(pending(recovered), true);
  const closed = await closeIntent(api, repo, recovered);
  assert.deepEqual(recent(closed), {});
  await assert.rejects(submit(), issue("stale"));
});

test("review cannot transfer to a stale run, another commit, untrusted workflow pin or different plan", async () => {
  const { start, api, repo, base, policy, world } = await prepared();
  const { inputs } = await start();
  assert.throws(
    () => workflowPin({ ...base, [callerPath]: base[callerPath].replace(pin, "main") }),
    issue("binding"),
  );
  await assert.rejects(
    sourceForJob(api, repo, inputs, base, { ...policy, workflow: "f".repeat(40) }),
    issue("binding"),
  );
  for (const change of [
    { review_digest: "sha256:" + "d".repeat(64) },
    { publish_id: "0".repeat(32) },
    { review_commit: "1".repeat(40) },
  ]) {
    await assert.rejects(sourceForJob(api, repo, { ...inputs, ...change }, base, policy), issue("approval"));
  }
  world.repos[0].runs[0].run_attempt++;
  await assert.rejects(sourceForJob(api, repo, inputs, base, policy), issue("approval"));
  world.repos[0].head = world.repos[0].ledger!;
  await assert.rejects(sourceForJob(api, repo, inputs, base, policy), issue("changed"));
});

test("treat tampered history as untrusted, never copy extra fields to a new commit", async () => {
  const { api, world, repo, submit, intent } = await prepared();
  for (const item of [
    { ...intent, secret: "hidden" },
    { ...intent, admissionKey: crypto.randomUUID() },
    { ...intent, access: { ...intent.access, token: "no" } },
    { ...intent, history: { current: {} } },
  ]) {
    await assert.rejects(snapshot(item, repo, true));
  }
  const saved = await submit();
  const app = world.repos[0];
  const commit = app.commits[saved.commit];
  const files: Files = { ...app.trees[commit.tree.sha], "unexpected.txt": "no" };
  app.trees[commit.tree.sha] = files;
  await assert.rejects(readLedger(api, repo), issue("history"));
});
