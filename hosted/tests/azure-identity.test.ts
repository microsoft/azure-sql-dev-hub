import { test } from "node:test";
import assert from "node:assert/strict";
import { context } from "../scripts/release/run.ts";
import { credentials, validateClaims } from "../scripts/release/identity.ts";
import { migration } from "../scripts/release/database.ts";
import { credential } from "../packages/azure/access.ts";
import { audience, environment, issuer, workflowPath } from "../packages/azure/policy.ts";
import { issue } from "./azure-fixture.ts";
import { prepared, pin } from "./workflow-fixture.ts";

const env: NodeJS.ProcessEnv = {
  GITHUB_ACTIONS: "true",
  GITHUB_SERVER_URL: "https://github.com",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REPOSITORY: "demo-owner/launch",
  GITHUB_REPOSITORY_ID: "1000",
  GITHUB_REPOSITORY_OWNER_ID: "41",
  GITHUB_ACTOR: "demo-owner",
  GITHUB_TRIGGERING_ACTOR: "demo-owner",
  GITHUB_ACTOR_ID: "41",
  GITHUB_REF: "refs/heads/trunk",
  GITHUB_REF_NAME: "trunk",
  GITHUB_RUN_ID: "304",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_WORKFLOW_REF: "demo-owner/launch/.github/workflows/deploy.yml@refs/heads/trunk",
  GITHUB_SHA: "a".repeat(40),
  PUBLISH_ID: "b".repeat(32),
  EXPECTED_SHA: "a".repeat(40),
  SNAPSHOT_DIGEST: "sha256:" + "1".repeat(64),
  REVIEW_COMMIT: "c".repeat(40),
  REVIEW_DIGEST: "sha256:" + "2".repeat(64),
};
const job = {
  url: "https://pipelines.actions.githubusercontent.com/fake?api-version=2",
  token: "test-only",
  attempt: "1",
};
async function fixture() {
  const { start } = await prepared();
  const { grant, run } = await start();
  const { repo, plan } = grant;
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: credential(grant).subject,
    iss: issuer,
    aud: audience,
    exp: now + 300,
    nbf: now - 15,
    iat: now,
    actor: repo.owner.login,
    actor_id: repo.owner.id,
    repository: "demo-owner/launch",
    repository_id: repo.id,
    repository_owner_id: repo.owner.id,
    repository_visibility: "private",
    ref: "refs/heads/trunk",
    ref_type: "branch",
    sha: plan.sha,
    event_name: "workflow_dispatch",
    runner_environment: "github-hosted",
    environment,
    run_id: run.id,
    run_attempt: "1",
    workflow_ref: env.GITHUB_WORKFLOW_REF,
    workflow_sha: plan.sha,
    job_workflow_ref: workflowPath + "@" + pin,
    job_workflow_sha: pin,
  };
  return { claims, grant };
}
test("the job rejects wrong actor, trigger, ref, SHA, workflow and unsafe inputs before sign-in", () => {
  assert.equal(context(env).inputs.expected_sha, env.GITHUB_SHA);
  const team = context({
    ...env,
    GITHUB_REPOSITORY: "demo-team/launch",
    GITHUB_REPOSITORY_OWNER_ID: "57",
    GITHUB_WORKFLOW_REF: env.GITHUB_WORKFLOW_REF?.replace("demo-owner", "demo-team"),
  });
  assert.deepEqual(team.repo.operator, { id: "41", login: "demo-owner" });
  assert.deepEqual(team.repo.owner, { id: "57", login: "demo-team" });
  for (const change of [
    { GITHUB_TRIGGERING_ACTOR: "other" },
    { GITHUB_ACTOR_ID: "57" },
    { GITHUB_RUN_ATTEMPT: "2" },
    { GITHUB_EVENT_NAME: "pull_request_target" },
    { GITHUB_REF: "refs/tags/trunk" },
    { GITHUB_WORKFLOW_REF: "copy" },
    { GITHUB_SHA: "3".repeat(40) },
    { GITHUB_REPOSITORY: "evil/../repo" },
    { REVIEW_DIGEST: "bad" },
    { PUBLISH_ID: "123;echo other" },
  ]) {
    assert.throws(() => context({ ...env, ...change }));
  }
});

test("every GitHub OIDC claim constrains the protected release", async () => {
  const { claims, grant } = await fixture();
  validateClaims(claims, grant, "1");
  assert.throws(() => validateClaims({ ...claims, run_attempt: "2" }, grant, "2"), issue("binding"));
  for (const k of Object.keys(claims))
    assert.throws(() => validateClaims({ ...claims, [k]: "other" }, grant, "1"), issue("binding"));
  assert.throws(() => validateClaims({ ...claims, exp: 1 }, grant, "1"), issue("binding"));
  assert.throws(() => validateClaims({ ...claims, iat: 1 }, grant, "1"), issue("binding"));
});

test("OIDC only follows trusted origins, validates claims, separates SQL from ARM and redacts failures", async () => {
  const { claims, grant } = await fixture();
  const packed = (raw: object) => Buffer.from(JSON.stringify(raw)).toString("base64url");
  let calls = 0;
  const scopes: string[] = [];
  let bad = false;
  const send: typeof fetch = async (input, init) => {
    calls++;
    const url = new URL(String(input));
    assert.equal(init?.redirect, "error");
    assert.equal(init.credentials, "omit");
    if (url.hostname === "pipelines.actions.githubusercontent.com") {
      assert.equal(url.searchParams.get("audience"), audience);
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test-only");
      return Response.json({ value: packed({ alg: "RS256" }) + "." + packed(claims) + ".fake" });
    }
    assert.equal(url.href, "https://login.microsoftonline.com/" + grant.plan.tenant + "/oauth2/v2.0/token");
    assert.ok(init.body instanceof URLSearchParams);
    assert.equal(init.body.get("client_id"), grant.access.clientId);
    assert.equal(init.body.get("grant_type"), "client_credentials");
    assert.ok(init.body.has("client_assertion"));
    assert.equal(init.body.has("client_secret"), false);
    scopes.push(init.body.get("scope")!);
    if (bad) return Response.json({ error: "sensitive details" }, { status: 403 });
    return Response.json({
      access_token: "simulation-only-placeholder-" + scopes.length,
      token_type: "Bearer",
      expires_in: 3600,
    });
  };
  const get = credentials(job, grant, send);
  const arm = await get("arm");
  assert.equal(arm, await get("arm"));
  assert.notEqual(arm, await get("sql"));
  assert.deepEqual(scopes, [
    "https://management.azure.com/.default",
    "https://database.windows.net/.default",
  ]);
  assert.equal(calls, 4);
  for (const url of [
    "https://actions.githubusercontent.com.bad.org",
    "https://attacker@x.actions.githubusercontent.com",
    "http://x.actions.githubusercontent.com",
    "https://x.actions.githubusercontent.com/?audience=other",
  ]) {
    await assert.rejects(credentials({ ...job, url }, grant, send)("arm"), issue("binding"));
  }
  assert.equal(calls, 4);
  bad = true;
  await assert.rejects(
    get("arm", true),
    (e) => issue("denied")(e) && !JSON.stringify(e).includes("sensitive"),
  );
  claims.actor_id = "99999";
  await assert.rejects(get("arm", true), issue("binding"));
  assert.equal(scopes.length, 3);
});

test("the SQL adapter rejects any unapproved host or routine release before requesting a token", async () => {
  const { grant } = await fixture();
  let requested = false;
  const sql = migration(
    async () => {
      requested = true;
      throw new Error();
    },
    async () => {},
  );
  const details = { host: "example.invalid", databaseId: crypto.randomUUID(), runtime: grant.access };
  await assert.rejects(sql(grant.plan, details, {}), issue("sql"));
  for (const mode of ["rollback", "update"] as const) {
    await assert.rejects(
      sql({ ...grant.plan, mode }, { ...details, host: grant.plan.server + ".database.windows.net" }, {}),
      issue("sql"),
    );
  }
  assert.equal(requested, false);
});
