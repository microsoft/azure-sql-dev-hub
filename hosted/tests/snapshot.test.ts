import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { starter } from "../scripts/starter.ts";
import { blobId, fullTree, snapshotDigest, validateSource } from "../packages/github/source.ts";

const base = starter();
test("reviewed workspace snapshot matches the independent CI checkout byte for byte", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "board-tree-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const files = { ...base, "dab/ui/src/components/Badge.tsx": "export const label = 'mañana 🌱';\n" };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
  }
  git("init", "--quiet");
  git("add", "--all");
  const hash = await validateSource(base, files);
  const verify = () =>
    execFileSync(process.execPath, ["scripts/snapshot.ts"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, SNAPSHOT_DIGEST: hash },
      stdio: "pipe",
    }).trim();
  assert.equal(verify(), hash);
  assert.equal(await snapshotDigest(files), hash);
  const index = git("ls-files", "--stage");
  for (const entry of await fullTree(files))
    assert.ok(index.includes("100644 " + entry.sha + " 0\t" + entry.path + "\n"), entry.path);
  assert.equal(
    await blobId(files["dab/ui/src/components/Badge.tsx"]),
    git("hash-object", "dab/ui/src/components/Badge.tsx").trim(),
  );
  writeFileSync(join(cwd, "README.md"), "Different");
  assert.throws(verify, /approved source/);
  writeFileSync(join(cwd, "README.md"), base["README.md"]);
  git("update-index", "--chmod=+x", "README.md");
  assert.throws(verify, /path or mode/);
});
test("reject additions outside the supported source and edits to protected assets", async () => {
  for (const path of [
    "package.json",
    "db/grants.sql",
    ".github/workflows/verify.yml",
    "scripts/snapshot.ts",
    "extra.md",
    "db/migrations/0002_other.sql",
    "BRIEF.md",
  ]) {
    await assert.rejects(validateSource(base, { ...base, [path]: "changed" }), /integrity/);
  }
  await assert.rejects(
    validateSource(base, { ...base, "dab/ui/src/theme.css": "/* pwd=mistake */" }),
    /policy/,
  );
  const removing = { ...base };
  delete removing["db/grants.sql"];
  await assert.rejects(validateSource(base, removing));
});
