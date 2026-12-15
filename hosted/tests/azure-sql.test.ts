import { test } from "node:test";
import assert from "node:assert/strict";
import {
  administrator,
  infrastructure,
  initialize,
  provision,
  inspectDatabase,
} from "../packages/azure/sql.ts";
import { azureSimulation, json, reject, type AzureScenario } from "../packages/rehearsal/azure.ts";
import { authorize } from "../packages/azure/access.ts";
import { recheck } from "../packages/azure/plan.ts";
import { record } from "../packages/azure/arm.ts";
import { issue, prepare } from "./azure-fixture.ts";

const owner = "owner@example.invalid";
async function granted(options: AzureScenario = {}) {
  const state = await prepare(options);
  const grant = { ...state.binding, runId: state.run.id!, access: await state.provision() };
  await authorize(state.arm, grant, state.run);
  return { ...state, grant };
}

test("validate exact incremental ARM impact, fixed SQL free limits, firewall and two separate identities", async () => {
  const calls: string[] = [];
  const { grant, arm, paths, plan, input } = await granted({
    intercept(method, url, init, r) {
      if (url.pathname.includes("/deployments/")) calls.push(method + " " + url.pathname);
      return r;
    },
  });
  const template = infrastructure(grant, owner);
  assert.ok(
    !/password|BillOverUsage|autoPauseDelay|userAssignedIdentities\/deploy-/i.test(JSON.stringify(template)),
  );
  assert.equal(template.properties.template.resources.length, 4);
  const db = await provision(arm, grant, owner);
  assert.equal(db.host, plan.server + ".database.windows.net");
  assert.deepEqual(calls, [
    "GET " + paths.deployment,
    "POST " + paths.deployment + "/validate",
    "POST " + paths.deployment + "/whatIf",
    "GET " + paths.deployment,
    "PUT " + paths.deployment,
    "GET " + paths.deployment,
  ]);
  assert.notEqual(db.runtime.clientId, grant.access.clientId);
  assert.equal(await administrator(arm, plan), plan.owner);
  const repeat = await provision(arm, grant, owner);
  assert.deepEqual(repeat, db);
  assert.equal(calls.filter((c) => c.startsWith("PUT")).length, 1);
  const { trusted } = await recheck(input, plan);
  await initialize(arm, grant, owner, db, trusted, async (target, live, files) => {
    assert.equal(target, plan);
    assert.deepEqual(db, live);
    assert.equal(files, trusted);
    assert.equal(await administrator(arm, plan), grant.access.principalId);
  });
  assert.equal(await administrator(arm, plan), plan.owner);
});

test("abandon setup before create on policy changes, duplicate predictions and paid fallback", async () => {
  for (const scenario of ["changed", "duplicate", "more", "paid", "region", "unknown"]) {
    const { grant, arm, cloud, paths } = await granted({
      async intercept(method, url, init, r) {
        if (!url.pathname.endsWith("/whatIf")) return r;
        const data = await r.json();
        const edits = data.properties.changes;
        if (scenario === "changed") edits[0].changeType = "Modify";
        if (scenario === "duplicate") edits[1] = edits[0];
        if (scenario === "more") edits.push({ ...edits[0], resourceId: "other" });
        if (scenario === "paid") edits[2].after.properties.freeLimitExhaustionBehavior = "BillOverUsage";
        if (scenario === "region") edits[2].after.location = "eastus";
        if (scenario === "unknown") edits[2].changeType = "Ignore";
        return json(data);
      },
    });
    await assert.rejects(provision(arm, grant, owner), issue("changed"));
    assert.ok(!cloud.resources[paths.sql]);
  }
});

test("always restore the owner on setup errors and flag an unconfirmed restoration", async () => {
  const { arm, grant, plan, paths, input, cloud } = await granted();
  const db = await provision(arm, grant, owner);
  const { trusted } = await recheck(input, plan);
  const fail = async () => {
    throw new Error("unavailable");
  };
  await assert.rejects(initialize(arm, grant, owner, db, trusted, fail), /unavailable/);
  assert.equal(await administrator(arm, plan), plan.owner);
  const retry = azureSimulation({
    cloud,
    intercept(method, url, init, r) {
      if (
        method === "PUT" &&
        url.pathname === paths.admin &&
        JSON.parse(String(init.body)).properties.sid === plan.owner
      )
        return reject(403);
      return r;
    },
  });
  await assert.rejects(initialize(retry.arm, grant, owner, db, trusted, fail), issue("cleanup"));
  for (const mode of ["rollback", "update"] as const) {
    await initialize(arm, { ...grant, plan: { ...plan, mode } }, owner, db, trusted, fail);
  }
});

test("reject swapped grants, extra firewall rules and drift on resource readback", async () => {
  const { arm, grant, paths, cloud } = await granted();
  const db = await provision(arm, grant, owner);
  const state = cloud.resources;
  const rules = paths.sql + "/firewallRules/unexpected";
  state[rules] = { id: rules };
  await assert.rejects(inspectDatabase(arm, grant), issue("configuration"));
  delete state[rules];
  record(state[paths.db].properties).useFreeLimit = false;
  await assert.rejects(inspectDatabase(arm, grant), issue("sku"));
  record(state[paths.db].properties).useFreeLimit = true;
  record(state[paths.runtime].properties).clientId = grant.access.clientId;
  await assert.rejects(inspectDatabase(arm, grant), issue("identity"));
  record(state[paths.runtime].properties).clientId = db.runtime.clientId;
  record(state[paths.sql].properties).fullyQualifiedDomainName = "example.invalid";
  await assert.rejects(inspectDatabase(arm, grant), issue("sql"));
});
