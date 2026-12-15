import { test } from "node:test";
import assert from "node:assert/strict";
import {
  authorize,
  checkRole,
  readAccess,
  revoke,
  assignmentPath,
  releaseActions,
  rolePath,
} from "../packages/azure/access.ts";
import { addresses } from "../packages/azure/inventory.ts";
import { json, newCloud } from "../packages/rehearsal/azure.ts";
import { issue, prepare } from "./azure-fixture.ts";

test("only a verified, dedicated group and exact approved workflow run can acquire or remove access", async () => {
  const changes: string[] = [];
  const { arm, cloud, paths, provision, run, binding, saved } = await prepare({
    intercept(method, url, init, response) {
      if (["PUT", "DELETE"].includes(method)) changes.push(method + " " + url.pathname);
      return response;
    },
  });
  const access = await provision();
  assert.deepEqual(saved(), { group: true, access });
  assert.deepEqual(await provision(), access);
  const grant = { ...binding, access, runId: run.id! };
  const assignment = assignmentPath(binding.plan, access.assignment);
  for (const alter of [
    { id: "404" },
    { attempt: 2 },
    { kind: "verify" as const },
    { operation: "d".repeat(32) },
    { result: "failed" as const },
    { actorId: "8" },
  ]) {
    await assert.rejects(authorize(arm, grant, { ...run, ...alter }), issue("approval"));
  }
  assert.deepEqual(changes, ["PUT " + paths.rg, "PUT " + paths.deploy]);
  await authorize(arm, grant, run);
  await authorize(arm, grant, run);
  assert.deepEqual(changes.slice(2), ["PUT " + assignment, "PUT " + paths.federation]);
  assert.deepEqual(await readAccess(arm, grant), { credential: true, assignment: true });
  await assert.rejects(revoke(arm, { ...grant, runId: "305" }), issue("binding"));
  await revoke(arm, { ...grant, plan: { ...grant.plan, expiresAt: "2026-01-01T00:00:00.000Z" } });
  await revoke(arm, grant);
  assert.deepEqual(await readAccess(arm, grant), { credential: false, assignment: false });
  assert.deepEqual(changes.slice(4), ["DELETE " + paths.federation, "DELETE " + assignment]);
  assert.equal(Object.keys(cloud.resources).length, 2);
  assert.ok(
    !releaseActions.some(
      (action) => action.includes("administrators/write") || action.includes("userAssignedIdentities/write"),
    ),
  );
});

test("block adoption after lost create, extra resources and a recycled identity", async () => {
  const one = await prepare({
    intercept(method, url, init, r) {
      if (method === "PUT" && url.pathname.includes("/resourceGroups/")) throw new Error();
      return r;
    },
  });
  await assert.rejects(one.provision(), issue("network"));
  await assert.rejects(one.provision(), issue("name"));
  assert.equal(Object.keys(one.cloud.resources).length, 1);

  const { paths, provision, cloud } = await prepare();
  await provision();
  const id = paths.rg + "/providers/Example/secrets/other";
  cloud.resources[id] = { id };
  await assert.rejects(provision(), issue("ownership"));
  delete cloud.resources[id];
  cloud.resources[paths.deploy].properties = {
    ...(cloud.resources[paths.deploy].properties as object),
    clientId: crypto.randomUUID(),
  };
  await assert.rejects(provision(), issue("identity"));
});

test("refuse broad, substituted or unscoped grants", async () => {
  const cloud = newCloud();
  let changed = false;
  const { arm, binding, provision, run } = await prepare({
    cloud,
    intercept(method, url, init, response) {
      if (changed && url.pathname.includes("roleDefinitions"))
        return json({
          id: url.pathname,
          properties: { type: "CustomRole", permissions: [{ actions: ["*"] }] },
        });
      return response;
    },
  });
  const access = await provision();
  assert.equal(rolePath(binding.plan, access.roleId).includes(binding.plan.subscription), true);
  const grant = { ...binding, runId: run.id!, access };
  changed = true;
  await assert.rejects(checkRole(arm, binding), issue("roles"));
  await assert.rejects(authorize(arm, grant, run), issue("roles"));
  changed = false;
  await authorize(arm, grant, run);
  const id = assignmentPath(binding.plan, access.assignment);
  const altered = cloud.resources[id];
  altered.properties = { ...(altered.properties as object), scope: "/" };
  await assert.rejects(revoke(arm, grant), issue("roles"));
  assert.ok(cloud.resources[id]);
  assert.ok(!cloud.resources[addresses(binding.plan).federation]);
});

test("reconcile a role write whose acknowledgement was lost and flag remaining trust", async () => {
  let dropped = false;
  const { arm, binding, provision, run, paths, cloud } = await prepare({
    intercept(method, url, init, r) {
      if (!dropped && method === "PUT" && url.pathname.includes("/roleAssignments/")) {
        dropped = true;
        throw new Error();
      }
      return r;
    },
  });
  const grant = { ...binding, access: await provision(), runId: run.id! };
  await assert.rejects(authorize(arm, grant, run), issue("network"));
  assert.deepEqual(await readAccess(arm, grant), { assignment: true, credential: false });
  await authorize(arm, grant, run);
  const id = paths.deploy + "/federatedIdentityCredentials/other";
  cloud.resources[id] = { id };
  await assert.rejects(revoke(arm, grant), issue("binding"));
  assert.ok(cloud.resources[id]);
});
