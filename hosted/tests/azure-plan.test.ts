import { test } from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { AzureError, Arm, management, versions } from "../packages/azure/arm.ts";
import { discover, permits, subscriptions } from "../packages/azure/preflight.ts";
import { approve, admissionKey, fresh, payload, recheck } from "../packages/azure/plan.ts";
import { qualified, subject } from "../packages/azure/policy.ts";
import { addresses, targetOf } from "../packages/azure/inventory.ts";
import { demoAccount, azureSimulation, json, reject } from "../packages/rehearsal/azure.ts";
import { base, consent, issue, repo, review, staged } from "./azure-fixture.ts";
import { sha256 } from "../packages/contracts/index.ts";

test("ARM only forwards credentials to the approved origin, collection, operation and API", async () => {
  const calls: string[] = [];
  const arm = new Arm(
    async () => ({ token: "test", expiresAt: Date.now() + 60000 }),
    {
      send: async (input, init) => {
        calls.push(String(input));
        assert.equal(init?.redirect, "error");
        assert.equal(init?.credentials, "omit");
        assert.equal(new Headers(init.headers).get("authorization"), "Bearer test");
        return json({
          value: [],
          nextLink:
            "https://management.azure.com.evil.invalid/subscriptions?api-version=" + versions.subscriptions,
        });
      },
    },
    "https://upload.example.invalid",
  );
  await assert.rejects(arm.list("/subscriptions", "subscriptions"), issue("invalid"));
  assert.equal(calls.length, 1);
  for (const path of [
    "/subscriptions/../me",
    "/subscriptions/%2e%2e",
    "//bad",
    "/subscriptions?token=bad",
    "/other",
  ]) {
    await assert.rejects(arm.get(path, "resources"), issue("invalid"));
  }
  for (const suffix of [".invalid/name", "@evil/name", "#fragment", "/"]) {
    assert.throws(
      () => arm.upload("https://upload.example.invalid" + suffix, new Uint8Array([1])),
      issue("upload"),
    );
  }
  for (const path of ["/subscriptions/bad", "/subscriptions/ops/x/../else", "/subscriptions/other/ops/x"]) {
    const response = reject(202);
    response.headers.set("azure-asyncoperation", management + path + "?api-version=" + versions.builder);
    await assert.rejects(
      arm.poll({ response, data: {} }, "/subscriptions/ops/", "builder"),
      issue("invalid"),
    );
  }
  arm.close();
  await assert.rejects(arm.get("/subscriptions", "resources"), issue("expired"));
  assert.equal(calls.length, 1);
});

test("pagination and polling honor Retry-After, bound reads and redact errors", async () => {
  const delays: number[] = [];
  let reads = 0;
  const next = management + "/subscriptions?api-version=" + versions.subscriptions + "&$skiptoken=xyz";
  const arm = new Arm(async () => ({ token: "placeholder", expiresAt: Date.now() + 60000 }), {
    wait: async (ms) => {
      delays.push(ms);
    },
    send: async (input) => {
      const u = new URL(String(input));
      if (u.pathname === "/subscriptions")
        return u.href === next ? json({ value: [{ a: 2 }] }) : json({ value: [{ a: 1 }], nextLink: next });
      if (u.pathname.endsWith("/ops/3")) {
        reads++;
        if (reads === 1) return json({}, 429, { "Retry-After": "5" });
        return reads === 2
          ? json({ status: "InProgress" }, 200, { "Retry-After": "2" })
          : json({ status: "Succeeded" });
      }
      return json({ error: { message: "sensitive details" } }, 403, {
        "x-ms-request-id": demoAccount.tenant,
      });
    },
  });
  assert.deepEqual(await arm.list("/subscriptions", "subscriptions"), [{ a: 1 }, { a: 2 }]);
  await assert.rejects(arm.list("/subscriptions", "subscriptions", 1), issue("inventory"));
  const prefix = "/subscriptions/ops/";
  const response = json({}, 202, {
    "azure-asyncoperation": management + prefix + "3?api-version=" + versions.builder,
    "retry-after": "1",
  });
  await arm.poll({ response, data: {} }, prefix, "builder");
  assert.deepEqual(delays, [1000, 5000, 2000]);
  await assert.rejects(
    arm.get("/subscriptions/denied", "builder"),
    (e: unknown) =>
      e instanceof AzureError &&
      e.issue === "denied" &&
      e.requestId === demoAccount.tenant &&
      !JSON.stringify(e).includes("sensitive"),
  );
  const expired = new Arm(async () => ({ token: "gone", expiresAt: Date.now() }));
  await assert.rejects(expired.get("/subscriptions", "subscriptions"), issue("expired"));
});

test("preflight is read-only, counts use, checks region, permissions and identity", async () => {
  const writes: string[] = [];
  const { arm, discovery } = await staged({
    intercept(method, u, init, r) {
      if (method !== "GET") writes.push(u.pathname);
      return r;
    },
  });
  assert.deepEqual(writes, [
    "/subscriptions/" + demoAccount.subscription + "/providers/Microsoft.Sql/checkNameAvailability",
  ]);
  assert.equal(discovery.appCount, 0);
  assert.equal(discovery.databaseCount, 0);
  assert.equal(discovery.crossRegion, false);
  assert.equal(discovery.target.sqlRegion, "westus2");
  assert.match(discovery.target.server, /^sql-board-[a-f0-9]{12}$/);
  const accounts = await subscriptions(arm, demoAccount);
  assert.equal(accounts.length, 3);
  await assert.rejects(
    subscriptions(arm, { ...demoAccount, tenant: crypto.randomUUID() }),
    issue("subscription"),
  );
  await assert.rejects(discover(arm, repo, { ...demoAccount, subscription: accounts[2].id }), issue("roles"));
  const other = await discover(arm, repo, { ...demoAccount, subscription: accounts[1].id });
  assert.equal(other.databaseCount, 1);
  assert.equal(other.target.sqlRegion, "eastus");
  assert.equal(other.crossRegion, true);
  const input = await review(other);
  await assert.rejects(approve(input, other, consent), issue("consent"));
  const plan = await approve(input, other, { ...consent, allowCrossRegion: true });
  assert.equal(plan.allowCrossRegion, true);
  assert.notEqual(addresses(other.target).rg, addresses(discovery.target).rg);
  assert.equal(await qualified(repo, other.target, plan.workflow), undefined);
  assert.equal(
    permits(
      [{ actions: ["Microsoft.*/read"], notActions: ["*/roleAssignments/*"] }],
      "Microsoft.Authorization/roleAssignments/read",
    ),
    false,
  );
  assert.equal(permits([{ actions: ["*"], condition: "limited" }], "something/write"), false);
});

test("unsupported or full targets fail before any writes even at limit boundaries", async () => {
  const target = await targetOf(repo, demoAccount);
  const { sub, rg } = addresses(target);
  const server = sub + "/resourceGroups/existing/providers/Microsoft.Sql/servers/free";
  const mutations = [
    ["/Microsoft.Web", json({ registrationState: "NotRegistered" }), "registration"],
    [
      "/Microsoft.Sql",
      json({
        namespace: "Microsoft.Sql",
        registrationState: "Registered",
        resourceTypes: [{ resourceType: "servers", apiVersions: [versions.sql], locations: ["East US"] }],
      }),
      "location",
    ],
    ["/capabilities", json({ supportedServerVersions: [] }), "sku"],
    ["/checkNameAvailability", json({ available: false }), "name"],
    ["/builderApps", json({ value: Array.from({ length: 15 }, () => ({ properties: {} })) }), "appQuota"],
    [rg, json({ id: rg, properties: {} }), "name"],
    [rg, reject(403), "denied"],
    ["/permissions", json({ value: [] }), "permissions"],
    ["/servers", json({ value: [{ id: server + "/../x" }] }), "inventory"],
  ] as const;
  for (const [suffix, bad, error] of mutations) {
    await assert.rejects(
      staged({
        intercept(method, url, init, r) {
          return url.pathname.endsWith(suffix) ? bad : r;
        },
      }),
      issue(error),
    );
  }
  const { arm, cloud } = azureSimulation();
  cloud.resources[server] = { id: server };
  for (let i = 0; i < 10; i++) {
    const id = server + "/databases/db" + i;
    cloud.resources[id] = { id, location: "westus2", properties: { useFreeLimit: true } };
  }
  await assert.rejects(discover(arm, repo, demoAccount), issue("databaseQuota"));
  delete cloud.resources[server + "/databases/db9"];
  const allowed = await discover(arm, repo, demoAccount);
  assert.equal(allowed.databaseCount, 9);
});

test("expired choices, changed approval, edited deployment files and wrong checks cannot start a publish", async () => {
  const { input, discovery } = await staged();
  const plan = await approve(input, discovery, consent);
  assert.equal(plan.mode, "create");
  assert.equal(admissionKey(plan.operationId).replaceAll("-", ""), plan.operationId);
  for (const key of ["allowCosts", "syntheticOnly", "allowAzureServices"]) {
    await assert.rejects(approve(input, discovery, { ...consent, [key]: false }), issue("consent"));
  }
  assert.throws(() => fresh(plan, Date.parse(plan.expiresAt)), issue("stale"));
  await assert.rejects(approve(input, { ...discovery, checkedAt: 0 }, consent), issue("stale"));
  for (const tamper of [
    { server: "other" },
    { sha: "f".repeat(40) },
    { mode: "update" as const },
    { verifyAttempt: 2 },
    { inventoryDigest: plan.digest },
  ]) {
    await assert.rejects(recheck(input, { ...plan, ...tamper }), issue("changed"));
  }
  for (const tamper of [
    { kind: "deploy" as const },
    { simulation: false },
    { result: "failed" as const },
    { actorId: "1" },
    { revision: "c".repeat(40) },
  ]) {
    await assert.rejects(
      approve({ ...input, verify: { ...input.verify, ...tamper } }, discovery, consent),
      issue("approval"),
    );
  }
  for (const path of [
    "builder.yaml",
    "db/grants.sql",
    "dab/ui/package.json",
    "scripts/migrate.ts",
    "dab/host/Program.cs",
    ".github/workflows/verify.yml",
    "dab/ui/src/screens/Verify.tsx",
  ]) {
    const invalid = await review(discovery, { ...base, [path]: base[path] + " " });
    await assert.rejects(approve(invalid, discovery, consent));
  }
  await assert.rejects(
    approve(
      {
        ...input,
        policy: { ...input.policy, mode: "azure" },
        verify: { ...input.verify, simulation: false },
      },
      discovery,
      consent,
    ),
    issue("binding"),
  );
});

test("admission uses exact deterministic build inputs and OIDC binds each run and revision", async () => {
  const { input, discovery } = await staged();
  const plan = await approve(input, discovery, consent);
  const bundle = await recheck(input, plan);
  const files = unzipSync(bundle.bytes);
  assert.deepEqual(
    Object.keys(files).sort(),
    Object.keys(base)
      .filter((p) => p.startsWith("dab/") || p === "builder.yaml")
      .sort(),
  );
  assert.equal(strFromU8(files["builder.yaml"]), bundle.manifest);
  assert.equal(plan.archiveDigest, await sha256(bundle.bytes));
  assert.deepEqual(bundle.bytes, (await payload(base, input.revision)).bytes);
  const sub = subject(repo, input.policy.workflow, "303", plan.sha);
  assert.equal(
    sub,
    "repository_owner_id:41:repository_id:1000:ref:refs/heads/trunk:environment:sql-app-test:job_workflow_ref:microsoft/azure-sql-dev-hub/.github/workflows/sql-app-release.yml@" +
      plan.workflow +
      ":run_id:303:run_attempt:1:sha:" +
      plan.sha +
      ":actor_id:41",
  );
  assert.notEqual(sub, subject(repo, input.policy.workflow, "304", plan.sha));
  assert.throws(() => subject({ ...repo, branch: "main:environment:test" }, plan.workflow, "303", plan.sha));
});
