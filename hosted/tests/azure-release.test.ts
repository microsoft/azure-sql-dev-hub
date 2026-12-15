import { test } from "node:test";
import assert from "node:assert/strict";
import { controls, check } from "../packages/checks/controls.ts";
import { administrator } from "../packages/azure/sql.ts";
import { record } from "../packages/azure/arm.ts";
import { authorize, revoke, prepareIdentity } from "../packages/azure/access.ts";
import { approve, admissionKey, recheck, type History } from "../packages/azure/plan.ts";
import { discover } from "../packages/azure/preflight.ts";
import { execute, observe, phases, type Execution, type Phase } from "../packages/azure/release.ts";
import { active, currentApp } from "../packages/azure/builder.ts";
import { running } from "../packages/azure/delivery.ts";
import { type AzureScenario, demoAccount, newCloud, json, reject } from "../packages/rehearsal/azure.ts";
import { simulatedProbe } from "../packages/rehearsal/builder.ts";
import { sha256, type Files } from "../packages/contracts/index.ts";
import { apply, compile, getModel } from "../packages/compiler/model.ts";
import { base, consent, issue, repo, review, prepare } from "./azure-fixture.ts";

async function ready(options: AzureScenario = {}) {
  const setup = await prepare(options);
  const { arm, binding, run, paths, input } = setup;
  const grant = { ...binding, runId: run.id!, access: await setup.provision() };
  await authorize(arm, grant, run);
  const steps: Phase[] = [];
  let approvals = 0;
  let migrations = 0;
  const execution: Execution = {
    arm,
    grant,
    login: "owner@example.invalid",
    review: input,
    probe: simulatedProbe,
    authorize: async () => {
      approvals++;
    },
    migrate: async (plan, db, files) => {
      migrations++;
      assert.equal(files["db/grants.sql"], base["db/grants.sql"]);
      assert.equal(db.host, plan.server + ".database.windows.net");
    },
    progress: async (next) => {
      steps.push(next);
    },
  };
  let number = 304;
  const follow = async (files: Files, history: History) => {
    const discovery = await discover(arm, repo, demoAccount, history.current?.plan);
    const input = await review(discovery, files, history);
    const plan = await approve(input, discovery, consent);
    const binding = { plan, repo, policy: input.policy };
    const access = await prepareIdentity(arm, binding, history.current, {}, async () => {});
    const runId = String(number++);
    const grant = { ...binding, access, runId };
    await authorize(arm, grant, {
      ...run,
      id: runId,
      operation: plan.operationId,
      revision: plan.sha,
      digest: plan.digest,
    });
    const result = await execute({ ...execution, grant, review: input });
    await revoke(arm, grant);
    return result;
  };
  return {
    grant,
    arm,
    execution,
    paths,
    steps,
    cloud: setup.cloud,
    follow,
    counts: () => ({ approvals, migrations }),
  };
}

test("end to end rehearsal requires sign-in, distinct identity, exact binary transfer and anonymous denial", async () => {
  const actions: string[] = [];
  let archive = "";
  const { grant, execution, arm, steps, paths, counts } = await ready({
    async intercept(method, url, init, r) {
      if (method === "GET") return r;
      actions.push(method + " " + url.pathname);
      if (method === "PUT" && url.pathname.endsWith("/authConfigs/default")) {
        assert.match(new Headers(init.headers).get("if-match")!, /^".+"$/);
        const policy = JSON.parse(String(init.body)).properties;
        assert.equal(policy.mode, "required");
        assert.deepEqual(policy.entraId.allowedObjectIds, [demoAccount.owner]);
        assert.deepEqual(policy.entraId.allowedTenantIds, [demoAccount.tenant]);
      }
      if (method === "PATCH" && url.pathname.includes("/builderApps/")) {
        const body = JSON.parse(String(init.body));
        if (body.properties) {
          const vars = body.properties.versionConfiguration.variables;
          const sql = vars.find((v: { name: string }) => v.name === "SQL_CONNECTION_STRING");
          assert.match(sql.value, /Authentication=Active Directory Managed Identity/);
          assert.doesNotMatch(sql.value, /password/i);
          assert.deepEqual(sql.targets, ["runtime"]);
          assert.equal(
            vars.find((v: { name: string }) => v.name === "VITE_BOARD_RELEASE").value,
            grant.plan.sha,
          );
        }
      }
      if (url.pathname.startsWith("/artifacts/")) {
        assert.ok(init.body instanceof Uint8Array);
        archive = await sha256(init.body);
      }
      return r;
    },
  });
  const result = await execute(execution);
  assert.deepEqual(steps, phases);
  assert.equal(result.receipt.environment, "simulation");
  assert.equal(archive, grant.plan.archiveDigest);
  assert.equal(result.evidence.archiveDigest, archive);
  assert.deepEqual(counts(), { approvals: 4, migrations: 1 });
  const auth = actions.indexOf("PUT " + paths.auth);
  const patch = actions.indexOf("PATCH " + paths.builder);
  const sql = actions.indexOf("PUT " + paths.admin);
  const upload = actions.indexOf("POST " + paths.builder + "/beginSourceUpload");
  assert.ok(auth > 0 && patch > auth && sql > patch && upload > sql);
  await revoke(arm, grant);
  const observed = await observe(arm, grant, result);
  assert.equal(observed.activeDeploymentId, result.receipt.activeDeploymentId);
  assert.equal(observed.activeAppVersionId, result.receipt.activeAppVersionId);
  assert.doesNotMatch(
    JSON.stringify(result),
    /uploadUrl|Bearer|SQL_CONNECTION_STRING|owner@example|task-command/,
  );
  await running(arm, grant, observed, "stop", crypto.randomUUID());
  await assert.rejects(observe(arm, grant, result), issue("configuration"));
  await running(arm, grant, observed, "start", crypto.randomUUID());
  await observe(arm, grant, result);
});

test("lost admission, byte transfer and deploy replies reuse the operation and produce one build", async () => {
  const lost = new Set<string>();
  const keys = new Set<string>();
  const { execution, cloud, grant } = await ready({
    intercept(method, url, init, r) {
      const stage = url.pathname.endsWith("/beginSourceUpload")
        ? "begin"
        : url.pathname.endsWith("/deploy")
          ? "deploy"
          : url.pathname.startsWith("/artifacts/")
            ? "zip"
            : undefined;
      if (stage && stage !== "zip") keys.add(JSON.parse(String(init.body)).idempotencyKey);
      if (stage && !lost.has(stage)) {
        lost.add(stage);
        throw new Error("lost");
      }
      return r;
    },
  });
  const result = await execute(execution);
  assert.deepEqual([...lost], ["begin", "zip", "deploy"]);
  assert.deepEqual([...keys], [admissionKey(result.plan.operationId)]);
  assert.deepEqual(Object.keys(cloud.builder.versions), [result.receipt.activeAppVersionId]);
  assert.deepEqual(Object.keys(cloud.builder.uploads), [admissionKey(grant.plan.operationId)]);
});

test("unexpected policies, identities and endpoints stop deployment before handing out a URL", async () => {
  for (const [scenario, expected] of [
    ["github", "authentication"],
    ["emails", "authentication"],
    ["pending", "authentication"],
    ["otherIdentity", "identity"],
    ["cors", "configuration"],
    ["external", "upload"],
    ["expired", "admission"],
    ["moved", "activation"],
    ["origin", "activation"],
    ["revision", "activation"],
    ["etagDrift", "changed"],
    ["etag", "conflict"],
  ] as const) {
    const provider = newCloud();
    const { execution, steps } = await ready({
      cloud: provider,
      async intercept(method, url, init, r) {
        const p = url.pathname;
        if (method === "PUT" && p.endsWith("/authConfigs/default") && scenario === "etag") return reject(412);
        if (method === "GET" && p.endsWith("/authConfigs/default")) {
          const data = await r.json();
          if (data.properties.mode === "required") {
            if (scenario === "github") data.properties.github = { state: "Enabled" };
            if (scenario === "emails") data.properties.entraId.allowedEmails = ["other@example.invalid"];
            if (scenario === "pending") data.properties.propagationPending = true;
          }
          return json(data);
        }
        if (method === "GET" && /\/builderApps\/[^/]+$/.test(p) && r.ok) {
          const data = await r.json();
          if (scenario === "otherIdentity" && data.identity) data.identity.userAssignedIdentities.other = {};
          if (scenario === "cors") data.properties.cors = { allowedOrigins: ["*"] };
          if (scenario === "origin")
            data.properties.runtime.url = "https://test.builder.invalid.other.invalid";
          if (data.properties.runtime.activeDeploymentId) {
            if (scenario === "moved") data.properties.runtime.activeDeploymentId = "another";
            if (scenario === "revision") data.properties.runtime.activeAppVersionId = "another";
          }
          return json(data);
        }
        if (p.endsWith("/beginSourceUpload")) {
          if (scenario === "etagDrift")
            provider.resources[p.slice(0, -"/beginSourceUpload".length)].etag = "altered";
          const data = await r.json();
          if (scenario === "external") data.uploadUrl = "https://example.org/steal";
          if (scenario === "expired") data.uploadDeadline = "2020-01-01T00:00:00Z";
          return json(data);
        }
        return r;
      },
    });
    await assert.rejects(execute(execution), issue(expected), scenario);
    assert.ok(!steps.includes("receipt"));
    if (!["moved", "revision"].includes(scenario))
      assert.equal(Object.keys(provider.builder.versions).length, 0);
  }
});

test("updates, additive migrations and a retained-version rollback use distinct authority and keep SQL", async () => {
  const deploys: Record<string, unknown>[] = [];
  const { execution, follow, counts, cloud, arm, grant, paths } = await ready({
    intercept(method, url, init, r) {
      if (url.pathname.endsWith("/deploy")) deploys.push(JSON.parse(String(init.body)));
      return r;
    },
  });
  const first = await execute(execution);
  await revoke(arm, grant);
  const update = compile(base, apply(getModel(base), { op: "theme", value: "forest" }));
  const second = await follow(update, { current: first });
  assert.equal(second.plan.mode, "update");
  assert.equal(second.access.roleId, grant.policy.updateRole);
  assert.equal(counts().migrations, 1);
  const richer = compile(
    update,
    apply(getModel(update), {
      op: "addField",
      field: { id: "score", label: "Score", kind: "integer", card: true },
    }),
  );
  const third = await follow(richer, { current: second });
  assert.equal(third.plan.mode, "migrate");
  assert.equal(third.access.roleId, grant.policy.setupRole);
  const before = structuredClone(cloud.resources[paths.db]);
  const rolled = await follow(richer, { current: third, rollback: second });
  assert.equal(rolled.plan.mode, "rollback");
  assert.equal(rolled.receipt.activeAppVersionId, second.receipt.activeAppVersionId);
  assert.equal(rolled.receipt.sha, second.receipt.sha);
  assert.notEqual(rolled.receipt.activeDeploymentId, second.receipt.activeDeploymentId);
  assert.equal(rolled.receipt.previousDeploymentId, third.receipt.activeDeploymentId);
  assert.equal(rolled.plan.structureDigest, third.plan.structureDigest);
  assert.deepEqual(cloud.resources[paths.db], before);
  assert.equal(counts().migrations, 2);
  assert.equal(rolled.evidence.columnCount, 1);
  assert.equal(Object.keys(cloud.builder.uploads).length, 3);
  assert.deepEqual(deploys[3], {
    versionId: second.receipt.activeAppVersionId,
    idempotencyKey: admissionKey(rolled.plan.operationId),
  });
  await assert.rejects(follow(update, { current: rolled }), issue("changed"));
  await assert.rejects(follow(richer, { current: rolled, rollback: first }), issue("history"));
});

test("a public response stops only the intended active version, no confirmation on an inconclusive 403", async () => {
  for (const status of [200, 403]) {
    const { arm, grant, execution, steps } = await ready();
    await assert.rejects(
      execute({ ...execution, probe: async () => json({}, status) }),
      issue(status === 200 ? "anonymous" : "probe"),
    );
    const app = await currentApp(arm, grant);
    assert.equal(app.runtime.runState, status === 200 ? "stopped" : "running");
    assert.ok(!steps.includes("receipt"));
    await assert.rejects(
      running(arm, grant, { ...active(app), activeDeploymentId: "other" }, "stop", crypto.randomUUID()),
      issue("changed"),
    );
  }
});

test("recheck after provisioning blocks revoked approval, stale SHA, changed database and changed ownership", async () => {
  const { execution, arm, grant, paths, cloud } = await ready();
  let approved = true;
  await assert.rejects(
    execute({
      ...execution,
      authorize: async () => {
        if (!approved) throw new Error("revoked");
        approved = false;
      },
    }),
    /revoked/,
  );
  assert.equal(Object.keys(cloud.builder.uploads).length, 0);
  await assert.rejects(recheck(execution.review, { ...grant.plan, sha: "d".repeat(40) }), issue("changed"));
  const result = await execute(execution);
  const db = record(cloud.resources[paths.db].properties);
  db.databaseId = crypto.randomUUID();
  await assert.rejects(observe(arm, grant, result), issue("ownership"));
  db.databaseId = result.evidence.databaseId;
  record(cloud.resources[paths.builder].systemData).createdAt = "2026-01-01T00:00:00Z";
  await assert.rejects(observe(arm, grant, result), issue("ownership"));
});

test("a pause before setup, admin elevation, build or activation prevents the next change and leaves cleanup available", async () => {
  for (const stop of [1, 2, 3, 4]) {
    const { arm, grant, execution, cloud, paths, counts } = await ready();
    const { plan } = grant;
    let count = 0;
    await assert.rejects(
      execute({
        ...execution,
        authorize: async () =>
          check(controls(plan.digest, "stage", ++count === stop ? "deploy" : ""), plan.mode),
      }),
      /paused/,
    );
    assert.equal(count, stop);
    assert.equal(counts().migrations, stop > 2 ? 1 : 0);
    assert.equal(Object.keys(cloud.builder.uploads).length, stop === 4 ? 1 : 0);
    assert.equal(Object.keys(cloud.builder.versions).length, 0);
    if (stop > 1) assert.equal(await administrator(arm, plan), plan.owner);
    else assert.equal(cloud.resources[paths.sql], undefined);
    await revoke(arm, grant);
    assert.equal(cloud.resources[paths.federation], undefined);
  }
});
