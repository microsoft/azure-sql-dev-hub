import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";
import { localExample } from "../../packages/compiler/examples.ts";
import { starter } from "../../scripts/starter.ts";
import { archive } from "../../packages/contracts/integrity.ts";
import { typescript as ts } from "monaco-editor/esm/vs/language/typescript/lib/typescriptServices.js";
import { checkTypes } from "../../packages/compiler/typecheck.ts";
import { uiLibrary } from "../../scripts/ui-library.ts";
import { getModel, apply, compile, cardPath } from "../../packages/compiler/model.ts";

// A separate clean directory prevents the editor's node_modules from
// accidentally making a broken user project pass.
test("a customized ZIP installs, tests and builds away from the workspace", { timeout: 600000 }, async () => {
  const base = starter();
  const files = localExample(base, base, "soon");
  const model = apply(getModel(files), {
    op: "addField",
    field: { id: "customerReference", label: "Customer reference", card: true, kind: "shortText" },
  });
  const loans = localExample(base, compile(files, model), "loans");
  const project = localExample(base, localExample(base, loans, "reference"), "problem");
  const zip = unzipSync(archive(project));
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
      "tests/agent-problem.test.ts",
      "dab/ui/src/components/ProblemForm.tsx",
      "dab/ui/src/components/LoanDesk.tsx",
    ]) {
      assert.ok(existsSync(join(cwd, name)), name);
    }
    // The terms prompt must work before loading SQL drivers or other installed tools.
    const decline = execFileSync(process.execPath, ["scripts/dev.ts"], {
      cwd,
      env: { ...env, CODESPACES: "false" },
      input: "no\n",
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    });
    assert.match(decline, /No database started/);
    assert.doesNotMatch(decline, /Starting a disposable database/);
    run("ci");
    run("run", "setup");
    run("run", "check");
    run("run", "build");
    assert.ok(existsSync(join(cwd, "dab/ui/dist/verify/index.html")));
    run("run", "package:dab");
    // Compare a planted semantic error to the independent checkout's own tsc.
    const { libFileMap } = await import("monaco-editor/esm/vs/language/typescript/lib/lib.js");
    const ui = join(cwd, "dab/ui");
    const before = readFileSync(join(cwd, cardPath), "utf8");
    const after = before.replace("{task.title}", "{model.unrecognizedSetting}");
    assert.notEqual(before, after);
    const library = uiLibrary(base);
    assert.equal(checkTypes(ts, libFileMap, library, project).total, 0);
    const checked = checkTypes(ts, libFileMap, library, { ...project, [cardPath]: after });
    assert.equal(checked.total, 1);
    const problem = checked.problems[0];
    assert.equal(problem.file, cardPath);
    assert.equal(problem.code, 2339);
    writeFileSync(join(cwd, cardPath), after);
    const result = spawnSync(
      process.execPath,
      [join(ui, "node_modules/typescript/bin/tsc"), "--noEmit", "--pretty", "false"],
      {
        cwd: ui,
        encoding: "utf8",
        windowsHide: true,
        timeout: 60000,
        env,
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    assert.ok(
      result.stdout.includes(
        "TaskCard.tsx(" + problem.line + "," + problem.column + "): error TS" + problem.code,
      ),
      result.stdout,
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
  }
});
