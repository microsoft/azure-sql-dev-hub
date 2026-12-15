import { test } from "node:test";
import assert from "node:assert/strict";
import { begin, openOperation } from "../packages/azure/operation.ts";
import { checkRelease, recover } from "../packages/azure/recovery.ts";
import { readLedger } from "../packages/azure/history.ts";
import { addresses } from "../packages/azure/inventory.ts";
import { type Data } from "../packages/azure/arm.ts";
import { azureSimulation } from "../packages/rehearsal/azure.ts";
import { simulation } from "../packages/rehearsal/github.ts";
import { rehearse } from "../packages/rehearsal/release.ts";
import { issue } from "./azure-fixture.ts";
import { prepared } from "./workflow-fixture.ts";

async function device() {
  const gh = await prepared();
  const ctx = { ...gh, ...azureSimulation() };
  const progress = { remember: async () => {} };
  const original = await openOperation(ctx, begin(ctx.plan), progress);
  await original.launch();
  function reconnect() {
    const { api } = simulation({ world: structuredClone(ctx.world), delay: 0 });
    const { arm, cloud } = azureSimulation({ cloud: structuredClone(ctx.cloud) });
    return { ...ctx, arm, cloud, connection: { ...ctx.connection, api }, api };
  }
  return { ctx, progress, original, reconnect };
}
test("a second device can find a pending run without authorizing or dispatching a duplicate", async () => {
  const { progress, reconnect } = await device();
  const second = reconnect();
  const { arm, connection, repo, api, revision, policy } = second;
  const ledger = (await readLedger(api, repo))!;
  const restored = await recover(arm, connection, revision, policy, ledger);
  assert.ok(restored.kind === "pending");
  assert.ok(restored.operation.grantedAt);
  const active = await openOperation(second, restored.operation, progress);
  await assert.rejects(active.launch(), issue("operation"));
  assert.equal((await active.refresh()).result, "waiting");
  await active.cancel();
  await active.close();
  const last = await recover(arm, connection, revision, policy, (await readLedger(api, repo))!);
  assert.equal(last.kind, "interrupted");
  await assert.rejects(recover(arm, connection, revision, policy, ledger), issue("stale"));
});
test("mistaking a branch record for a live app is prevented by independent version and access checks", async () => {
  const { ctx, original, reconnect } = await device();
  await rehearse(ctx, original.current(), original.phase);
  const { arm, connection, repo, api, revision, policy } = reconnect();
  const ledger = (await readLedger(api, repo))!;
  const restored = await recover(arm, connection, revision, policy, ledger);
  assert.ok(restored.kind === "release");
  await assert.rejects(checkRelease(arm, connection, repo, policy, restored.release), issue("cleanup"));
  const published = await original.settle();
  assert.deepEqual(published, restored.release);
  const next = reconnect();
  const observed = await checkRelease(next.arm, next.connection, repo, policy, restored.release);
  assert.equal(observed.origin, published?.evidence.origin);
  const app = next.cloud.resources[addresses(ctx.plan).builder];
  ((app.properties as Data).runtime as Data).activeDeploymentId = "moved";
  await assert.rejects(
    checkRelease(next.arm, next.connection, repo, policy, restored.release),
    issue("changed"),
  );
});
