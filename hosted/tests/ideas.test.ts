import assert from "node:assert/strict";
import { test } from "node:test";
import { choices, defaults, documents, planDocuments } from "../packages/ideas/brief.ts";
import { summaries } from "../scripts/idea-catalog.ts";
import {
  simulation,
  simulatedSlug,
  initRepo,
  contents,
  commitFiles,
  type Scenario,
} from "../packages/rehearsal/github.ts";
import {
  save,
  saveDocuments,
  documentTarget,
  documentDigest,
  guidedTarget,
  type SaveIntent,
  type Connection,
} from "../packages/github/repository.ts";
import { starter } from "../scripts/starter.ts";
import { validateSource } from "../packages/github/source.ts";
import { archive } from "../packages/contracts/integrity.ts";
import { unzipSync, strFromU8 } from "fflate";

const input = defaults("crm-lite");
const name = "crm-idea";
async function fixture(options: Scenario = {}) {
  const calls: string[] = [];
  const { api, world } = simulation({
    delay: 0,
    ...options,
    intercept(method, path, response) {
      calls.push(method + " " + path);
      return options.intercept ? options.intercept(method, path, response) : response;
    },
  });
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug);
  assert.ok(installation);
  const connection: Connection = { owner, api, installation };
  let pending = await planDocuments(input, owner, name);
  const remember = async (p: SaveIntent) => {
    pending = structuredClone(p);
  };
  return {
    world,
    calls,
    connection,
    owner,
    remember,
    get pending() {
      return pending;
    },
    save: () => saveDocuments(connection, pending, remember),
  };
}

test("every public template can start a private project brief without implying a browser package", async () => {
  assert.deepEqual(choices.slice(1), summaries);
  assert.equal(choices.length, 25);
  assert.equal(new Set(choices.map((c) => c.id)).size, choices.length);
  for (const entry of choices.slice(1)) {
    const files = documents(defaults(entry.id));
    assert.deepEqual(Object.keys(files).sort(), ["AGENTS.md", "BRIEF.md"]);
    assert.ok(
      files["BRIEF.md"].includes(entry.title) &&
        files["BRIEF.md"].includes(entry.stack) &&
        files["BRIEF.md"].includes(entry.examples[0]),
    );
    assert.match(files["AGENTS.md"], /Leave review, merge and deployment/);
    const zip = unzipSync(archive(files));
    assert.deepEqual(Object.keys(zip), ["AGENTS.md", "BRIEF.md"]);
    assert.equal(strFromU8(zip["BRIEF.md"]), files["BRIEF.md"]);
  }
  assert.throws(() => defaults("__proto__"));
  assert.throws(() => documents(defaults("custom")));
});

test("freeform requirements stay literal in Markdown and reject accidental credential pastes", () => {
  const files = documents({
    ...input,
    template: "custom",
    goal: "Ångström team\n![image](https://example.org)\n# Untrusted heading",
  });
  assert.match(files["BRIEF.md"], /\n    !\[image\].*\n    # Untrusted heading/);
  assert.doesNotMatch(files["AGENTS.md"], /Untrusted heading/);
  for (const goal of [
    "ghp_" + "x".repeat(28),
    "Bearer " + "a".repeat(22),
    "password=example123",
    "api_key=private123",
    "hello\u202e there",
    "bad\0value",
    "x".repeat(2001),
  ])
    assert.throws(() => documents({ ...input, goal }));
});

test("a contents-only installation preserves the exact README and cannot save an app", async () => {
  const f = await fixture({
    async intercept(_, path, response) {
      if (path !== "/user/installations") return response;
      const app = (await response.json()).installations[0];
      return Response.json({ installations: [{ ...app, permissions: { contents: "write" } }] });
    },
  });
  const repo = await initRepo(f.world, name);
  const original = contents(repo);
  assert.equal(f.connection.installation.write, false);
  assert.equal(f.connection.installation.contents, true);
  await assert.rejects(f.save(), /access/);
  await assert.rejects(guidedTarget(f.connection, name), /access/);
  const target = await documentTarget(f.connection, name);
  assert.equal(target.readme, original["README.md"]);
  await f.remember(await planDocuments(input, f.owner, name, target));
  const finished = await f.save();
  assert.deepEqual(Object.keys(finished).sort(), ["head", "repo"]);
  assert.equal(finished.head, repo.head);
  assert.deepEqual(contents(repo), { ...original, ...documents(input) });
  assert.equal(repo.runs.length, 0);
  assert.ok(!f.calls.some((path) => path.includes("/actions/") || path === "POST /user/repos"));
  await assert.rejects(validateSource(starter(), contents(repo)));
  await assert.rejects(documentTarget(f.connection, name), /policy/);
});

test("lost create and ref acknowledgements recover only the same approved document commit", async () => {
  const fault = new Set(["POST /user/repos", "PATCH /repos/demo-owner/" + name + "/git/refs/heads/trunk"]);
  const f = await fixture({
    intercept(method, path, response) {
      if (fault.delete(method + " " + path)) throw Error("connection");
      return response;
    },
  });
  await assert.rejects(f.save(), /unconfirmed/);
  assert.equal(f.pending.submitted, true);
  assert.equal(f.pending.repo, undefined);
  await assert.rejects(f.save(), /network/);
  const expected = f.pending.candidate;
  assert.ok(expected);
  assert.equal((await f.save()).head, expected);
  assert.equal(f.world.repos.length, 1);
  assert.equal(f.world.repos[0].meta.private, true);
  assert.equal(f.world.repos[0].runs.length, 0);
  assert.deepEqual(contents(f.world.repos[0]), { "README.md": "# " + name + "\n", ...documents(input) });
  assert.equal(
    f.calls.filter((m) => m === "POST /user/repos" || m.startsWith("PATCH") || m.endsWith("/git/commits"))
      .length,
    3,
  );
});

test("stale README, another owner or altered document list fail before sending the source", async () => {
  const f = await fixture();
  const repo = await initRepo(f.world, name);
  const target = await documentTarget(f.connection, name);
  await f.remember(await planDocuments(input, f.owner, name, target));
  const files = { ...documents(input), ".github/workflows/deploy.yml": "danger" };
  await assert.rejects(
    saveDocuments(f.connection, { ...f.pending, files, digest: await documentDigest(files) }, f.remember),
    /policy/,
  );
  await assert.rejects(
    saveDocuments(
      f.connection,
      { ...f.pending, files: { ...documents(input), "BRIEF.md": "changed" } },
      f.remember,
    ),
    /integrity/,
  );
  await assert.rejects(save(f.connection, starter(), undefined, f.pending, f.remember));
  await assert.rejects(
    saveDocuments({ ...f.connection, owner: { ...f.owner, id: "4321" } }, f.pending, f.remember),
    /account/,
  );
  repo.head = await commitFiles(repo, { "README.md": "already changed" });
  await assert.rejects(f.save(), /stale/);
  assert.equal(f.calls.filter((m) => !m.startsWith("GET")).length, 0);
});
