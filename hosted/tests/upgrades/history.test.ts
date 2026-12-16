import { test } from "node:test";
import assert from "node:assert/strict";
import { starter } from "../../scripts/starter.ts";
import { historyFixture } from "./fixtures.ts";
import { previousStarters } from "../../packages/contracts/previous.ts";
import { archive } from "../../packages/contracts/integrity.ts";
import { inspectProject } from "../../packages/github/restore.ts";
import { currentDraft, starterChanges, validateSaved } from "../../packages/github/upgrade.ts";
import { prepareSave, save, verifyImport, verifyRevision } from "../../packages/github/repository.ts";
import { combine, remoteRevision } from "../../packages/github/compare.ts";
import { dispatch } from "../../packages/github/actions.ts";
import { compile, getModel } from "../../packages/compiler/model.ts";
import { contents, commitFiles } from "../../packages/rehearsal/github.ts";
import { payload } from "../../packages/azure/plan.ts";
import { prepare, dueSoon } from "../../packages/agent-handoff/request.ts";
import { withTaskDocuments } from "../../packages/github/source.ts";

const base = starter();
const prior = Object.keys(previousStarters);

test("reject a newer field type paired with an older runtime while allowing it after upgrade", async () => {
  const { saved } = await historyFixture(prior[0]);
  const previous = getModel(saved.files);
  const propose = {
    ...previous,
    fields: [...previous.fields, { id: "estimate", label: "Estimate", kind: "decimal" as const, card: true }],
  };
  const mixed = compile(saved.files, propose);
  await assert.rejects(validateSaved(base, mixed), /integrity/);
  const updated = compile(currentDraft(base, saved.files), propose);
  await validateSaved(base, updated, saved.files);
  assert.equal(updated["db/migrations/0002_campaign.sql"], saved.files["db/migrations/0002_campaign.sql"]);
});

test("preserve decimal fields, migration and customized screens from a decimal-capable starter", async () => {
  const { saved } = await historyFixture("2e8854d5ef4526516c75217f3b9502a16421c015");
  const current = getModel(saved.files);
  const screen = "dab/ui/src/screens/Board.tsx";
  const before = compile(
    { ...saved.files, [screen]: "// Custom screen\n" + saved.files[screen] },
    {
      ...current,
      fields: [...current.fields, { id: "estimate", label: "Estimate", kind: "decimal", card: true }],
    },
  );
  assert.ok(starterChanges(base, before).length);
  await validateSaved(base, before);
  const next = currentDraft(base, before);
  const migration = "db/migrations/0003_estimate.sql";
  assert.match(before[migration], /decimal\(18,2\)/i);
  assert.equal(next[migration], before[migration]);
  assert.equal(next[screen], before[screen]);
  assert.deepEqual(getModel(next), getModel(before));
  await validateSaved(base, next, before);
  const restored = await inspectProject(base, archive(before));
  assert.ok("review" in restored);
  assert.deepEqual(restored.review.files, next);
});

test("inspect and repair an older board with a newly flagged value without weakening the release checks", async () => {
  const { connection, world, saved } = await historyFixture(prior[0]);
  const repo = world.repos[0];
  const path = "dab/ui/src/theme.css";
  const issue = "/* Bearer fictional-test-value */\n";
  const files = { ...saved.files, [path]: issue + saved.files[path] };
  repo.head = await commitFiles(repo, files);
  const original = await remoteRevision(connection, base, saved.repo.name);
  await verifyImport(connection, original, base);
  await assert.rejects(verifyRevision(connection, original, base));
  const current = currentDraft(base, original.files);
  assert.ok(current[path].includes(issue));
  await assert.rejects(prepareSave(base, current, connection.owner, saved.repo.name, original), /policy/);
  await assert.rejects(validateSaved(base, { ...files, [path]: "password=private-value" }), /policy/);
  await assert.rejects(validateSaved(base, { ...files, "package.json": "{}" }));
  const intent = await prepareSave(
    base,
    { ...current, [path]: saved.files[path] },
    connection.owner,
    saved.repo.name,
    original,
  );
  const cleaned = await save(connection, base, original, intent, async () => {});
  assert.equal(repo.commits[cleaned.head].parents[0].sha, original.head);
  assert.equal(contents(repo)[path], saved.files[path]);
  assert.equal(repo.runs.length, 0);
});
for (const commit of prior) {
  test(
    "preserve owner edits while moving the reviewed " +
      commit.slice(0, 7) +
      " snapshot onto the current starter",
    async () => {
      const { connection, world, saved } = await historyFixture(commit);
      const repo = world.repos[0];
      const name = saved.repo.name;
      assert.equal(await validateSaved(base, saved.files), saved.digest);
      const actual = await remoteRevision(connection, base, name);
      assert.deepEqual({ ...actual, files: { ...actual.files } }, saved);
      await verifyImport(connection, actual, base);
      const next = currentDraft(base, actual.files);
      assert.equal(next["dab/ui/src/theme.css"], saved.files["dab/ui/src/theme.css"]);
      assert.equal(next["db/migrations/0002_campaign.sql"], saved.files["db/migrations/0002_campaign.sql"]);
      assert.equal(next["scripts/dev.ts"], base["scripts/dev.ts"]);
      const updated = compile(next, { ...getModel(next), businessName: "Updated board" });
      const old = starterChanges(base, actual.files);
      assert.deepEqual(await inspectProject(base, archive(saved.files)), {
        review: { files: next, updated: old, hasRequest: false, hasReceipt: false },
      });
      if (old.length) {
        await assert.rejects(verifyRevision(connection, saved, base));
        await assert.rejects(dispatch(connection, base, saved, async () => {}));
        await assert.rejects(payload(base, saved));
        await assert.rejects(prepareSave(base, saved.files, connection.owner, name, saved));
        await assert.rejects(validateSaved(base, saved.files, next));
        assert.equal(repo.runs.length, 0);
        assert.equal(repo.head, saved.head);
      }
      const merged = await combine(base, saved.files, updated, actual.files, {});
      assert.deepEqual(merged, updated);
      const intent = await prepareSave(base, merged, connection.owner, name, saved);
      const result = await save(connection, base, saved, intent, async () => {});
      assert.equal(repo.commits[result.head].parents[0].sha, saved.head);
      assert.deepEqual(contents(repo), updated);
      await verifyRevision(connection, result, base);
      assert.equal(repo.runs.length, 0);
    },
  );
}
test("past fingerprints cannot admit a changed script, workflow, extra file, generated SQL or moved commit", async () => {
  const { saved, world, connection } = await historyFixture(prior[0]);
  for (const path of [
    "package.json",
    ".github/workflows/deploy.yml",
    "scripts/extra.ts",
    "db/migrations/0002_campaign.sql",
    "db/generated/views.sql",
    ".azuresql/quickstart.json",
    "dab/ui/src/generated/model.ts",
    "db/migrations/0003_extra.sql",
    "db/migrations/0001_init.sql",
  ]) {
    const altered = { ...saved.files, [path]: (saved.files[path] || "") + " " };
    await assert.rejects(validateSaved(base, altered), path);
  }
  const repo = world.repos[0];
  repo.head = await commitFiles(repo, { ...saved.files, "package.json": "{}" });
  await assert.rejects(remoteRevision(connection, base, saved.repo.name, saved));
  await assert.rejects(verifyImport(connection, saved, base));
  const intent = await prepareSave(
    base,
    currentDraft(base, saved.files),
    connection.owner,
    saved.repo.name,
    saved,
  );
  const before = structuredClone(repo);
  await assert.rejects(save(connection, base, saved, intent, async () => {}));
  assert.deepEqual(repo, before);
});

test("upgrading a repository retains the reviewed immutable brief and request, never the old launcher", async () => {
  const { connection, world, previous, saved } = await historyFixture(prior[0]);
  const approved = await prepare(saved, dueSoon);
  const first = await prepareSave(previous, approved.files, connection.owner, saved.repo.name, saved);
  const earlier = await save(connection, previous, saved, first, async () => {});
  const reopened = await remoteRevision(connection, base, saved.repo.name);
  assert.equal(reopened.digest, earlier.digest);
  const changed = withTaskDocuments(currentDraft(base, reopened.files), reopened.files);
  const intent = await prepareSave(base, changed, connection.owner, saved.repo.name, reopened);
  const result = await save(connection, base, reopened, intent, async () => {});
  assert.equal(result.files[approved.path], approved.record);
  assert.equal(result.files["BRIEF.md"], approved.text);
  assert.equal(result.files[".github/workflows/deploy.yml"], base[".github/workflows/deploy.yml"]);
  assert.equal(world.repos[0].runs.length, 0);
  assert.equal(world.repos[0].tasks.length, 0);
});
