import assert from "node:assert/strict";
import { test } from "node:test";
import { desktopSnapshot, matchesRevision, codespace } from "../packages/github/desktop.ts";
import { snapshotDigest } from "../packages/github/source.ts";
import { parse, release } from "../packages/contracts/index.ts";
import { archive } from "../packages/contracts/integrity.ts";

const repo = { id: "123", owner: { id: "621", login: "a-person" }, name: "board-project", branch: "trunk" };
test("Codespaces asks GitHub to open the saved repo without embedding state, agent text or credentials", () => {
  assert.equal(codespace(repo), "https://codespaces.new/a-person/board-project");
  for (const bad of ["a/other", "a?quickstart=1", "..", "a#token", "//outside.example"]) {
    assert.throws(() => codespace({ ...repo, name: bad }));
    assert.throws(() => codespace({ ...repo, owner: { ...repo.owner, login: bad } }));
  }
});

test("a desktop copy never attaches a receipt to a different commit, source or project", async () => {
  const files = { "README.md": "example" };
  const saved = { files, head: "b".repeat(40), digest: await snapshotDigest(files), repo };
  const receipt = parse("Receipt", {
    schema: 1,
    release,
    repoId: repo.id,
    sha: saved.head,
    digest: saved.digest,
    operationId: "one",
    runId: "21",
    activeAppVersionId: "v1",
    activeDeploymentId: "d1",
    observedAt: new Date().toISOString(),
    environment: "simulation",
  });
  assert.ok(matchesRevision(saved, receipt));
  assert.deepEqual(await desktopSnapshot(saved), archive(files));
  for (const change of [{ sha: "a".repeat(40) }, { repoId: "124" }, { digest: "sha256:" + "f".repeat(64) }]) {
    const other = { ...receipt, ...change };
    assert.ok(!matchesRevision(saved, other));
    await assert.rejects(desktopSnapshot(saved, other));
  }
  await assert.rejects(desktopSnapshot({ ...saved, files: { "README.md": "changed" } }, receipt));
  const invalid = { ...receipt, token: "unknown" };
  await assert.rejects(desktopSnapshot(saved, invalid));
  assert.deepEqual(Object.keys(files), ["README.md"]);
});
