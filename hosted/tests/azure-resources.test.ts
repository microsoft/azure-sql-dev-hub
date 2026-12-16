import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRelease } from "../packages/azure/recovery.ts";
import { assignmentPath } from "../packages/azure/access.ts";
import { readLedger, recent, pending } from "../packages/azure/history.ts";
import { inspect as inspectCommit } from "../packages/github/repository.ts";
import { begin, openOperation } from "../packages/azure/operation.ts";
import { addresses } from "../packages/azure/inventory.ts";
import { type Data } from "../packages/azure/arm.ts";
import {
  allowed,
  change,
  inspect,
  managed,
  phrase,
  portalOnly,
  retireEnvironment,
  type ResourceAction,
  type Request,
} from "../packages/azure/resources.ts";
import { azureSimulation } from "../packages/rehearsal/azure.ts";
import { rehearse } from "../packages/rehearsal/release.ts";
import { issue } from "./azure-fixture.ts";
import { prepared } from "./workflow-fixture.ts";
const remember = async () => {};
async function environment() {
  const gh = await prepared();
  const ctx = { ...gh, ...azureSimulation() };
  const { arm, repo, policy, plan, cloud } = ctx;
  const machine = await openOperation(ctx, begin(plan), { remember });
  await machine.launch();
  await rehearse(ctx, machine.current(), machine.phase);
  const release = await machine.settle();
  assert.ok(release);
  const target = managed(repo, policy, release);
  const requests: Request[] = [];
  const read = () => inspect(arm, target);
  const act = async (action: ResourceAction) =>
    change(arm, target, await read(), action, phrase(action, plan), async (request) => {
      requests.push(request);
    });
  return { ctx, arm, requests, cloud, resources: cloud.resources, paths: addresses(plan), target, read, act };
}
test("one reviewed operation at a time, no deletion by cascade or old confirmation", async () => {
  const { ctx, arm, resources, target, paths, requests, read, act } = await environment();
  const first = await read();
  const { plan } = target;
  assert.ok(first.state.ownerOnly && first.state.ownerAdmin && first.state.versionMatch);
  assert.equal(first.state.app, "running");
  await assert.rejects(retireEnvironment(arm, target, ctx.connection, first), issue("cleanup"));
  assert.equal(first.state.database, "online");
  assert.equal(first.state.review, resources[paths.rg].tags && (resources[paths.rg].tags as Data).reviewBy);
  for (const action of [
    "removeGroup",
    "removeApp",
    "closeNetwork",
    "deleteDatabase",
    "removeRuntime",
    "removeServer",
  ] as const) {
    assert.equal(allowed(action, target, first.state), false);
    await assert.rejects(act(action), issue("cleanup"));
  }
  await assert.rejects(change(arm, target, { ...first, checkedAt: 0 }, "stop", "", remember), issue("stale"));
  await assert.rejects(
    change(arm, target, first, "stop", "", async () => {
      throw Error("full storage");
    }),
    /full storage/,
  );
  assert.equal((await read()).state.app, "running");
  const stopped = await act("stop");
  assert.equal(stopped.state.app, "stopped");
  assert.equal((await act("start")).state.app, "running");
  await assert.rejects(change(arm, target, stopped, "removeApp", plan.app, remember), issue("changed"));
  await act("stop");
  const closed = await act("closeNetwork");
  assert.equal(closed.state.firewall, false);
  assert.equal(closed.state.database, "online");
  assert.equal(allowed("start", target, closed.state), false);
  await assert.rejects(change(arm, target, closed, "deleteDatabase", "board", remember), issue("consent"));
  assert.ok(resources[paths.db]);
  const removed = await act("removeApp");
  assert.equal(removed.state.app, "absent");
  assert.ok(removed.state.runtime && removed.state.deploy && removed.state.server && resources[paths.db]);
  await assert.rejects(
    change(arm, target, closed, "deleteDatabase", phrase("deleteDatabase", plan), remember),
    issue("changed"),
  );
  const deleted = await act("deleteDatabase");
  assert.equal(deleted.state.database, "absent");
  assert.ok(resources[paths.sql]);
  await act("removeServer");
  await act("removeRuntime");
  await act("removeDeploy");
  assert.deepEqual(Object.keys(resources).sort(), [paths.rg, paths.deployment].sort());
  assert.equal((await act("removeGroup")).state.group, false);
  assert.deepEqual(resources, {});
  const before = await readLedger(ctx.api, ctx.repo);
  await retireEnvironment(arm, target, ctx.connection, await read());
  const retired = (await readLedger(ctx.api, ctx.repo))!;
  assert.ok(retired.snapshot.retired && !pending(retired));
  assert.deepEqual(recent(retired), {});
  assert.deepEqual((await inspectCommit(ctx.api, ctx.repo, retired.commit)).parents, [before?.commit]);
  await retireEnvironment(arm, target, ctx.connection, await read());
  assert.equal((await readLedger(ctx.api, ctx.repo))?.commit, retired.commit);
  assert.equal(new Set(requests.map((x) => x.key)).size, 10);
  for (const action of ["removeDeploy", "removeServer", "removeGroup", "removeRuntime"] as const) {
    assert.ok(portalOnly(action, { ...target, policy: { ...target.policy, mode: "azure" } }));
  }
});
test("reject an unrelated resource, a recreated database and a changed identity", async () => {
  const { read, resources, paths } = await environment();
  const stranger = paths.rg + "/providers/Microsoft.Storage/storageAccounts/other";
  resources[stranger] = { id: stranger };
  await assert.rejects(read(), issue("ownership"));
  delete resources[stranger];
  const db = resources[paths.db].properties as Data;
  const id = db.databaseId;
  db.databaseId = crypto.randomUUID();
  await assert.rejects(read(), issue("ownership"));
  db.databaseId = id;
  (resources[paths.runtime].properties as Data).principalId = crypto.randomUUID();
  await assert.rejects(read(), issue("identity"));
});
test("retain the stop control if sign-in drifts and reject removal of an externally referenced identity", async () => {
  const { resources, paths, act, read, target } = await environment();
  (resources[paths.auth].properties as Data).mode = "disabled";
  const drift = await read();
  assert.equal(drift.state.ownerOnly, false);
  assert.equal(allowed("stop", target, drift.state), true);
  const stopped = await act("stop");
  assert.equal(allowed("start", target, stopped.state), false);
  await assert.rejects(act("start"), issue("cleanup"));
  resources["/outside/group"] = { identity: paths.deploy };
  await assert.rejects(act("removeDeploy"), issue("ownership"));
  assert.ok(resources[paths.deploy]);
});
test("a lost response leaves one recorded action and the next scan confirms absence", async () => {
  const { cloud, act, read, paths, target } = await environment();
  await act("stop");
  let writes = 0;
  const { arm } = azureSimulation({
    cloud,
    intercept(method, url, _, res) {
      if (method === "DELETE" && url.pathname === paths.firewall) {
        writes++;
        throw Error("lost");
      }
      return res;
    },
  });
  let request: Request | undefined;
  await assert.rejects(
    change(arm, target, await read(), "closeNetwork", "AllowAzureServices", async (r) => {
      request = r;
    }),
    issue("network"),
  );
  assert.equal(request?.action, "closeNetwork");
  assert.equal(writes, 1);
  assert.equal((await read()).state.firewall, false);
});
test("an interrupted first setup leaves a visible, separately removable dedicated identity and group", async () => {
  const ctx = { ...(await prepared()), ...azureSimulation() };
  const machine = await openOperation(ctx, begin(ctx.plan), { remember });
  await machine.launch();
  await machine.cancel();
  await machine.close();
  const target = managed(ctx.repo, ctx.policy, machine.current());
  const scan = await inspect(ctx.arm, target);
  assert.equal(scan.state.deploy, true);
  assert.equal(scan.state.credential, false);
  assert.equal(scan.state.server, false);
  assert.equal(scan.state.app, "absent");
  assert.ok(allowed("removeDeploy", target, scan.state));
});

test("an active app can be rechecked after deploy identity removal only when no grant remains", async () => {
  const { ctx, arm, resources, paths, target, read, act } = await environment();
  const release = target.release!;
  const verify = () => checkRelease(arm, ctx.connection, ctx.repo, ctx.policy, release);
  assert.equal((await act("removeDeploy")).state.deploy, false);
  assert.equal((await verify()).origin, release.evidence.origin);
  const id = assignmentPath(target.plan, release.access.assignment);
  resources[id] = { id, properties: { principalId: release.access.principalId } };
  await assert.rejects(verify(), issue("cleanup"));
  await assert.rejects(read(), issue("cleanup"));
  delete resources[id];
  resources[paths.federation] = { id: paths.federation };
  await assert.rejects(verify(), issue("cleanup"));
  await assert.rejects(read(), issue("cleanup"));
});

test("a later release cannot reset the group review and stale scans cannot supply another environment's date", async () => {
  const { target, read } = await environment();
  const { carryReview, reviewDate } = await import("../apps/web/review-date.ts");
  const first = target.release!;
  const project = { environment: { release: first, confirmedAt: first.receipt.observedAt } };
  const expected = reviewDate(project, first.plan);
  assert.ok(expected);
  const next = structuredClone(first);
  next.plan.createdAt = "2034-03-01T12:00:00.000Z";
  next.plan.operationId = "c".repeat(32);
  next.plan.mode = "update";
  const review = carryReview(project, next);
  assert.equal(review, expected);
  const updated = { environment: { release: next, confirmedAt: next.plan.createdAt, review } };
  assert.equal(reviewDate(updated, next.plan), expected);
  const scan = await read();
  scan.state.review = "2050-01-26";
  assert.equal(reviewDate({ ...updated, inventory: scan }, next.plan), expected);
  assert.equal(reviewDate({ ...project, inventory: scan }, first.plan), "2050-01-26");
  assert.equal(carryReview({ ...project, inventory: scan }, next), "2050-01-26");
  scan.state.review = "2034-02-31";
  assert.equal(reviewDate({ ...project, inventory: scan }, first.plan), expected);
  scan.state.group = false;
  assert.equal(reviewDate({ ...project, inventory: scan }, first.plan), undefined);
  next.evidence.setup = "other";
  assert.equal(carryReview(project, next), undefined);
});
