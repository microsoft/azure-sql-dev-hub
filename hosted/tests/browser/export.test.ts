import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";
import { localExample } from "../../packages/compiler/examples.ts";
import { starter } from "../../scripts/starter.ts";
import { archive } from "../../packages/contracts/integrity.ts";
import { getModel, apply, compile } from "../../packages/compiler/model.ts";

// A separate clean directory prevents the editor's node_modules from
// accidentally making a broken user project pass.
test("a customized ZIP installs, tests and builds away from the workspace", { timeout: 600000 }, () => {
  const base = starter();
  const files = localExample(base, base, "soon");
  const model = apply(getModel(files), {
    op: "addField",
    field: { id: "customerReference", label: "Customer reference", card: true, kind: "shortText" },
  });
  const loans = localExample(base, compile(files, model), "loans");
  const zip = unzipSync(archive(localExample(base, loans, "reference")));
  const cwd = mkdtempSync(join(tmpdir(), "board-export-"));
  // A nested Node test runner otherwise silently skips every generated test.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [process.env.npm_execpath!, ...args], {
      cwd,
      stdio: "inherit",
      windowsHide: true,
      timeout: 240000,
      env: { ...env, npm_config_audit: "false", npm_config_fund: "false" },
    });
  try {
    for (const [name, content] of Object.entries(zip)) {
      const path = join(cwd, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    for (const name of [
      "LICENSE",
      "README.md",
      ".azuresql/project.json",
      ".github/workflows/verify.yml",
      ".devcontainer/devcontainer.json",
      "db/migrations/0002_customerReference.sql",
      "tests/agent-due-soon.test.ts",
      "db/migrations/0003_equipment.sql",
      "tests/agent-loans.test.ts",
      "db/migrations/0004_reference.sql",
      "tests/agent-reference.test.ts",
      "dab/ui/src/components/LoanDesk.tsx",
    ]) {
      assert.ok(existsSync(join(cwd, name)), name);
    }
    run("ci");
    run("run", "setup");
    run("run", "check");
    run("run", "build");
    assert.ok(existsSync(join(cwd, "dab/ui/dist/verify/index.html")));
    run("run", "package:dab");
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
  }
});
