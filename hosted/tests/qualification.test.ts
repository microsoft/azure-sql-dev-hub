import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { example, compare } from "../scripts/qualification.ts";
import { starter } from "../scripts/starter.ts";
import { workflowPin } from "../packages/azure/workflow.ts";
import { qualified } from "../packages/azure/policy.ts";
import { targetOf } from "../packages/azure/inventory.ts";
import { Arm } from "../packages/azure/arm.ts";
import { validateClaims } from "../scripts/release/identity.ts";
import { prepare } from "./azure-fixture.ts";
import { checkRole, releaseActions, setupOperations } from "../packages/azure/access.ts";
import { setupActions } from "../packages/azure/preflight.ts";

const pin = workflowPin(starter());
const make = () => example(pin);
const secret = "fixture-private-value";
type Worksheet = ReturnType<typeof make>;

test("the comparison is local and a matching example cannot enroll a live repository", async () => {
  const item = make();
  const result = compare(item, pin);
  assert.equal(result.source, "example");
  assert.equal(result.matches, true);
  assert.equal(result.liveVerified, false);
  assert.equal(Object.keys(result.checks).length, 12);
  assert.deepEqual(item.setupRole.properties.permissions[0].actions, setupOperations);
  assert.deepEqual(item.updateRole.properties.permissions[0].actions, releaseActions);
  assert.deepEqual(
    item.operations.map((o) => o.name),
    [...new Set([...setupOperations, ...releaseActions, ...setupActions])].sort(),
  );
  assert.equal(compare({ ...item, source: "owner" }, pin).liveVerified, false);
  const repo = {
    id: item.proposed.repositoryId,
    branch: item.proposed.branch,
    name: "sample",
    owner: { id: item.proposed.organizationId, login: "sample-org" },
    operator: { id: item.proposed.operatorId, login: "sample-actor" },
  };
  const target = await targetOf(repo, {
    subscription: item.proposed.subscription,
    owner: crypto.randomUUID(),
    tenant: crypto.randomUUID(),
  });
  assert.equal(await qualified(repo, target, pin), undefined);
});

test("a partial inventory can be checked before any access, job or role exists", () => {
  const { builder, operations, sql, setupRole } = make();
  const partial = { version: 1, source: "owner", builder, operations, sql, setupRole };
  const r = compare(partial, pin);
  assert.equal(r.matches, false);
  for (const [name, status] of Object.entries(r.checks))
    assert.equal(status, name === "builder" || name === "operations" ? "match" : "missing");
  const withRegion = compare({ ...partial, proposed: { sqlRegion: "westus2" } }, pin);
  assert.equal(withRegion.checks.sql, "match");
  assert.equal(withRegion.checks.setupRole, "missing");
  const item = make();
  for (const key of Object.keys(r.checks)) {
    const data: Record<string, unknown> = { ...item };
    delete data[key];
    const report = compare(data, pin);
    assert.equal(report.matches, false, key);
    assert.equal(Object.values(report.checks).filter((check) => check === "missing").length, 1, key);
    assert.equal(compare({ ...data, [key]: null }, pin).matches, false);
  }
});

function reject(key: keyof ReturnType<typeof compare>["checks"], mutate: (data: Worksheet) => void) {
  const item = make();
  mutate(item);
  const report = compare(item, pin);
  assert.equal(report.matches, false, key);
  assert.equal(report.checks[key], "different", key);
  assert.doesNotMatch(JSON.stringify(report), new RegExp(secret));
}

test("a private organization, independent human, exact branch and explicit settings review are separate checks", () => {
  reject("repository", (w) => (w.repository.private = false));
  reject("repository", (w) => (w.repository.owner.type = "User"));
  reject("repository", (w) => (w.proposed.organizationId = "909"));
  reject("reviewers", (w) => (w.reviewers.name = "staging"));
  reject("reviewers", (w) => (w.reviewers.protection_rules[0].prevent_self_review = false));
  reject("reviewers", (w) => (w.reviewers.protection_rules[0].reviewers[0].type = "Team"));
  reject(
    "reviewers",
    (w) => (w.reviewers.protection_rules[0].reviewers[0].reviewer.id = w.proposed.operatorId),
  );
  reject("reviewers", (w) => {
    w.proposed.reviewerId = w.proposed.organizationId;
    w.reviewers.protection_rules[0].reviewers[0].reviewer.id = w.proposed.reviewerId;
  });
  reject("reviewers", (w) => w.reviewers.protection_rules.push(w.reviewers.protection_rules[0]));
  reject("branches", (w) => (w.branches.branch_policies[0].name = "main*"));
  reject("branches", (w) => (w.branches.total_count = 2));
  reject("branches", (w) => (w.branches.deployment_branch_policy.protected_branches = true));
  reject("settingsReview", (w) => (w.settingsReview.adminsCanBypass = true));
  reject("settingsReview", (w) => (w.settingsReview.selectorType = "tag"));
});

test("match the subject key order, observed fields and immutable caller independently", () => {
  reject("subjectTemplate", (w) => (w.subjectTemplate.use_default = true));
  reject("subjectTemplate", (w) => w.subjectTemplate.include_claim_keys.reverse());
  reject("runFields", (w) => (w.proposed.runId = "999"));
  reject("runFields", (w) => (w.proposed.commit = "9".repeat(40)));
  reject("runFields", (w) => (w.proposed.branch = "release"));
  reject("runFields", (w) => (w.runFields.run_attempt = "2"));
  reject("runFields", (w) => (w.runFields.sub = w.runFields.sub.replace("run_attempt:1", "run_attempt:2")));
  reject("runFields", (w) => (w.runFields.job_workflow_sha = "7".repeat(40)));
  reject("runFields", (w) => (w.runFields.job_workflow_ref += "@main"));
  reject("runFields", (w) => (w.runFields.runner_environment = "self-hosted"));
  reject("runFields", (w) => (w.runFields.event_name = "pull_request"));
  reject("runFields", (w) => (w.runFields.aud = secret));
  reject("runFields", (w) => Object.assign(w.runFields, { extra: secret }));
  assert.equal(compare(make(), "7".repeat(40)).checks.runFields, "different");
});

test("compare registered APIs, regions and operation metadata against the proposed actions", () => {
  const w = make();
  w.builder.resourceTypes[0].locations = ["Central US", "West US 2"];
  w.managedIdentity.resourceTypes[0].apiVersions.unshift("other");
  w.operations.reverse().forEach((o) => (o.name = o.name.toUpperCase()));
  assert.equal(compare(w, pin).matches, true);
  reject("sql", (item) => (item.proposed.sqlRegion = "eastus"));
  reject("builder", (item) => (item.builder.registrationState = "Registering"));
  reject("managedIdentity", (item) => (item.managedIdentity.resourceTypes[0].locations = []));
  reject("builder", (item) => (item.builder.resourceTypes[0].apiVersions = ["obsolete"]));
  const [first, second, third] = w.operations;
  w.operations.shift();
  second.isDataAction = true;
  w.operations.push({ ...third }, { name: secret, isDataAction: false });
  const r = compare(w, pin);
  assert.equal(r.checks.operations, "different");
  assert.deepEqual(
    r.unconfirmedOperations.map((k) => k.toUpperCase()).sort(),
    [first.name, second.name, third.name].sort(),
  );
  assert.doesNotMatch(JSON.stringify(r), new RegExp(secret));
});

test("case and order do not broaden the two distinct role definitions", () => {
  const w = make();
  const role = w.updateRole;
  role.id = role.id.toUpperCase();
  role.properties.permissions[0].actions = role.properties.permissions[0].actions
    .reverse()
    .map((a) => a.toLowerCase());
  assert.equal(compare(w, pin).matches, true);
  reject("updateRole", (x) => (x.updateRole = x.setupRole));
  reject("setupRole", (x) => (x.proposed.setupRoleId = x.proposed.updateRoleId.toUpperCase()));
  reject("setupRole", (x) => (x.setupRole.properties.type = "BuiltInRole"));
  reject("updateRole", (x) => x.updateRole.properties.assignableScopes.push("/"));
  reject("updateRole", (x) =>
    x.updateRole.properties.permissions[0].actions.push("Microsoft.Sql/servers/write"),
  );
  reject("setupRole", (x) => x.setupRole.properties.permissions[0].actions.pop());
  reject("setupRole", (x) => x.setupRole.properties.permissions.push(x.setupRole.properties.permissions[0]));
  for (const name of ["condition", "dataActions", "notActions", "notDataActions"])
    reject("updateRole", (x) => Object.assign(x.updateRole.properties.permissions[0], { [name]: [secret] }));
  reject("updateRole", (x) => (x.updateRole.properties.permissions[0].actions = ["*"]));
});

function cli(input: string | Buffer, ...args: string[]) {
  const run = spawnSync(
    process.execPath,
    ["--permission", "--allow-fs-read=.", "scripts/qualify.ts", ...args],
    {
      input,
      encoding: "utf8",
      windowsHide: true,
      timeout: 20000,
    },
  );
  assert.ifError(run.error);
  assert.doesNotMatch(run.stderr + run.stdout, new RegExp(secret));
  return run;
}

test("check projected input through a read-only CLI without reporting private fields or exceptions", () => {
  const demo = cli("", "--example");
  assert.equal(demo.status, 0);
  assert.deepEqual(JSON.parse(demo.stdout), make());
  const pass = cli(demo.stdout, "--check");
  assert.equal(pass.status, 0);
  assert.deepEqual(JSON.parse(pass.stdout), compare(make(), pin));
  const item = make();
  item.source = "owner";
  item.repository.default_branch = secret;
  item.setupRole.properties.permissions[0].actions.push(secret);
  const failed = cli(JSON.stringify(item), "--check");
  assert.equal(failed.status, 1);
  const report = JSON.parse(failed.stdout);
  assert.equal(report.checks.repository, "different");
  assert.equal(report.checks.setupRole, "different");
  for (const privateField of [
    item.proposed.subscription,
    item.proposed.branch,
    item.runFields.sub,
    pin,
    item.proposed.commit,
  ])
    assert.equal((failed.stderr + failed.stdout).includes(privateField), false);
  const partial = cli(JSON.stringify({ version: 1, source: "owner", builder: item.builder }), "--check");
  assert.equal(partial.status, 1);
  assert.equal(JSON.parse(partial.stdout).checks.builder, "match");
});

test("invalid, duplicated, extra, deeply nested and oversized input has one bounded error", () => {
  const j = JSON.stringify(make());
  const invalid = [
    "",
    secret,
    Buffer.from([0xc3, 0x28]),
    "[".repeat(18) + j + "]".repeat(18),
    j.replace('"version":1', '"ver\\u0073ion":2,"version":1'),
    j.replace('"private":true', '"private":false,"private":true'),
    j.replace('"version":1', '"unknown":"' + secret + '","version":1'),
    j.replace('"source":"example"', '"source":"' + secret + '"'),
    " ".repeat(512 * 1024) + j,
  ];
  for (const input of invalid) {
    const bad = cli(input, "--check");
    assert.equal(bad.status, 2);
    assert.equal(bad.stdout, "");
    assert.match(bad.stderr, /^Invalid projection\.[^\n]{1,160}\r?\n$/);
  }
  assert.equal(cli(j, "--check", secret).status, 2);
  assert.equal(cli(j, "--enroll").status, 2);
});

test("the release adapters independently accept the example's projected fields and both role definitions", async () => {
  const sample = make();
  const v = sample.proposed;
  const { binding, provision } = await prepare();
  const access = await provision();
  const repo = {
    id: v.repositoryId,
    branch: v.branch,
    name: "sample",
    owner: { id: v.organizationId, login: "example-org" },
    operator: { id: v.operatorId, login: "example-owner" },
  };
  const plan = { ...binding.plan, workflow: pin, sha: v.commit, subscription: v.subscription };
  const policy = { ...binding.policy, setupRole: v.setupRoleId, updateRole: v.updateRoleId };
  const now = Math.floor(Date.now() / 1000);
  const observed = {
    ...sample.runFields,
    actor: repo.operator.login,
    repository: "example-org/sample",
    workflow_ref: "example-org/sample/.github/workflows/deploy.yml@refs/heads/" + repo.branch,
    iat: now,
    nbf: now,
    exp: now + 300,
  };
  const assignment = { plan, repo, policy, access, runId: v.runId };
  validateClaims(observed, assignment, "1");
  assert.throws(() => validateClaims({ ...observed, sub: observed.sub + "-changed" }, assignment, "1"));
  const arm = new Arm(async () => ({ token: "simulation", expiresAt: Date.now() + 60000 }), {
    send: async (url, options) => {
      assert.equal(options?.method, "GET");
      const id = new URL(String(url)).pathname;
      const entry = [sample.setupRole, sample.updateRole].find((w) => w.id === id);
      assert.ok(entry);
      return Response.json(entry);
    },
  });
  try {
    for (const mode of ["create", "migrate", "update", "rollback"] as const) {
      const update = mode === "update" || mode === "rollback";
      assert.equal(
        await checkRole(arm, { plan: { ...plan, mode }, repo, policy }),
        update ? v.updateRoleId : v.setupRoleId,
      );
    }
    sample.updateRole.properties.permissions[0].actions.push("Microsoft.Sql/servers/write");
    await assert.rejects(checkRole(arm, { plan: { ...plan, mode: "update" }, repo, policy }));
    assert.equal(compare(sample, pin).checks.updateRole, "different");
  } finally {
    arm.close();
  }
});
