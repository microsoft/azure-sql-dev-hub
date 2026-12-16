import { test } from "node:test";
import assert from "node:assert/strict";
import { starter } from "../scripts/starter.ts";
import { cardPath, modelPath, compile, getModel } from "../packages/compiler/model.ts";
import { cleanText, document, dueSoon } from "../packages/agent-handoff/request.ts";
import { documents, defaults, planDocuments } from "../packages/ideas/brief.ts";
import { possibleCredential } from "../packages/checks/private-text.ts";
import { validateSource, firstCredential, snapshotDigest } from "../packages/github/source.ts";
import { GitHubError } from "../packages/github/api.ts";
import { simulation, simulatedSlug } from "../packages/rehearsal/github.ts";
import { prepareSave, save, saveDocuments, documentDigest } from "../packages/github/repository.ts";

const base = starter();
const input = defaults("crm-lite");
const fake = "fictional-test-value";
const token = "Bearer " + fake;
const patterns = [
  token,
  '{"client_secret":"' + fake + '"}',
  "apiKey='" + fake + "'",
  "api_key=" + fake,
  "client-secret=" + fake,
  "token=" + fake,
  "AccountKey=" + fake + ";",
  "password=" + fake,
  "sig fixture https://example.org/path?sig=" + fake,
  "-----BEGIN " + "PRIVATE KEY-----",
  "ghp_" + "x".repeat(24),
  "github_pat_" + "x".repeat(24),
  'const config = { token: "' + fake + '" }',
  "clientSecret = '" + fake + "'",
  "https://example.org/?access_token=" + fake,
];
test("report only the first location using editor lines and UTF-16 columns", () => {
  const leading = "Review\r\n// 🟢 ";
  assert.deepEqual(possibleCredential(leading + token + "\npassword=" + fake), { line: 2, column: 7 });
  assert.deepEqual(possibleCredential("x\r\n\r\n" + token), { line: 3, column: 1 });
  assert.deepEqual(possibleCredential("🚀" + token.replace("Bearer", " Bearer")), { line: 1, column: 4 });
  const files = { ...base, [cardPath]: leading + token };
  assert.deepEqual(firstCredential(files), { path: cardPath, line: 2, column: 7 });
  assert.equal(firstCredential(base), undefined);
  assert.ok(possibleCredential("Prompt: Password: " + fake, "prose"));
  assert.ok(possibleCredential("/* api_key=" + fake + " */"));
  assert.ok(possibleCredential("# access_token=" + fake));
  const edited = compile(base, { ...getModel(base), businessName: "Our api_key=" + fake });
  assert.equal(firstCredential(edited)?.path, modelPath);
  assert.equal(
    firstCredential({ ...base, "BRIEF.md": "Please set client-secret=" + fake })?.path,
    "BRIEF.md",
  );
  assert.equal(possibleCredential("x".repeat(524270) + " token = getToken()"), undefined);
});
const policy = (error: unknown) =>
  error instanceof GitHubError && error.issue === "policy" && !error.message.includes(fake);
test("the same credential examples stop agent text, project briefs and edited source", async () => {
  for (const value of patterns) {
    assert.throws(() => cleanText("Review " + value), policy);
    assert.throws(() => document({ ...dueSoon, acceptance: value }, "rq_" + "a".repeat(32)), policy);
    assert.throws(() => documents({ ...input, goal: value }), policy);
    await assert.rejects(
      validateSource(base, { ...base, [cardPath]: "// " + value + "\n" + base[cardPath] }),
      policy,
    );
  }
});
test("do not flag ordinary instructions or source referring to credentials", async () => {
  const text = "Sign in with a password. Check the API key and ignore tokens from the browser.";
  assert.equal(cleanText(text), text);
  assert.ok(documents({ ...input, goal: text }));
  const code = [
    "const token = makeToken();",
    "const auth = { token: session.accessToken, clientSecret: process.env.TEST_KEY };",
    "const apiKey = import.meta.env.EXAMPLE;",
    "type Options = { token: string, secret: boolean };",
    "if (key === 'password') return false;",
    "const token = '';",
    'const status = "Token: missing";',
  ];
  await validateSource(base, { ...base, [cardPath]: code.join("\n") });
});

test("before opening a repository, recheck even an interrupted save with a matching file digest", async () => {
  const calls: string[] = [];
  const { api, world } = simulation({
    delay: 0,
    intercept(method, path, result) {
      calls.push(method + " " + path);
      return result;
    },
  });
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug);
  assert.ok(installation);
  const conn = { owner, installation, api };
  const pending = await planDocuments(input, owner, "test-brief");
  const first = await prepareSave(base, base, owner, "test-board");
  calls.length = 0;
  const remember = async () => assert.fail("must not journal a submission");
  const files = { ...pending.files, "BRIEF.md": pending.files["BRIEF.md"] + "\n" + token };
  await assert.rejects(
    saveDocuments(conn, { ...pending, files, digest: await documentDigest(files) }, remember),
    policy,
  );
  const app = { ...base, [cardPath]: "// " + token + "\n" + base[cardPath] };
  await assert.rejects(prepareSave(base, app, owner, "test-board"), policy);
  await assert.rejects(
    save(
      conn,
      base,
      undefined,
      { ...first, files: app, digest: await snapshotDigest(app), submitted: true },
      remember,
    ),
    policy,
  );
  const business = compile(base, { ...getModel(base), businessName: token });
  assert.ok(business[modelPath]);
  await assert.rejects(prepareSave(base, business, owner, "test-board"), policy);
  assert.deepEqual(calls, []);
  assert.equal(world.repos.length, 0);
});
