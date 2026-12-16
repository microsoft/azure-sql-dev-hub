import { test } from "node:test";
import assert from "node:assert/strict";
import { typescript as ts } from "monaco-editor/esm/vs/language/typescript/lib/typescriptServices.js";
import { libFileMap } from "monaco-editor/esm/vs/language/typescript/lib/lib.js";
import { starter } from "../scripts/starter.ts";
import { uiLibrary } from "../scripts/ui-library.ts";
import { checkTypes, uiFiles } from "../packages/compiler/typecheck.ts";
import { cardPath, modelPath, uiRoot } from "../packages/compiler/model.ts";
import { localExample } from "../packages/compiler/examples.ts";
import type { Files } from "../packages/contracts/index.ts";

const base = starter();
const library = uiLibrary(base);
const check = (project: Files) => checkTypes(ts, libFileMap, library, project);

test("the browser library is locked to the starter and ships notices for all four type packages", () => {
  assert.equal(library.compiler, ts.version);
  assert.ok(Buffer.byteLength(JSON.stringify(library)) < 2 * 1024 * 1024);
  assert.equal(Object.keys(library.notices).length, 4);
  for (const notice of Object.values(library.notices)) assert.match(notice, /Permission is hereby granted/i);
  for (const file of Object.keys(library.declarations)) assert.match(file, /^node_modules\/.*\.d\.ts$/);
  const path = "dab/ui/package-lock.json";
  for (const [name, property] of [
    ["typescript", "version"],
    ["@types/react", "integrity"],
    ["csstype", "version"],
  ]) {
    const lock = JSON.parse(base[path]);
    lock.packages["node_modules/" + name][property] = "incompatible";
    assert.throws(() => uiLibrary({ ...base, [path]: JSON.stringify(lock) }), /matching locked/);
  }
  assert.throws(
    () => checkTypes(ts, libFileMap, { ...library, compiler: "unknown" }, base),
    /version mismatch/,
  );
});

test("the worker receives only virtual client sources under the expected root", () => {
  const files = uiFiles({
    [cardPath]: "valid",
    [uiRoot + "generated/model.json"]: "json",
    [uiRoot + "generated/more.ts"]: "generated",
    [uiRoot + "../escape.ts"]: "no",
    [uiRoot + "data/../../escape.ts"]: "no",
    [uiRoot + "bad\\name.ts"]: "no",
    [uiRoot + "config.d.ts"]: "no",
    [uiRoot + "app.js"]: "no",
    [uiRoot + ".env"]: "no",
    [modelPath]: "no",
    "tests/trial.ts": "no",
    "node_modules/example/index.ts": "no",
  });
  assert.deepEqual(Object.values(files), ["valid", "json", "generated"]);
  assert.throws(() => check(files), /Missing UI entry/);
});

test("strict types agree across the starter, generated task fields and the three combined examples", () => {
  const clear = { total: 0, problems: [], fields: [] };
  assert.deepEqual(check(base), clear);
  let combined = base;
  for (const kind of ["reference", "soon", "loans"] as const) combined = localExample(base, combined, kind);
  const custom = combined[cardPath].replace(
    "{task.title}",
    '{task.reference}{task.equipment}{task["calculated"]}',
  );
  assert.deepEqual(check({ ...combined, [cardPath]: custom }), clear);
});

test("distinguish dynamic Task references from JSX, import and cross-file type errors without running code", () => {
  const extension = uiRoot + "components/custom.ts";
  const source = base[cardPath].replace("{task.title}", "{model.unrecognizedSetting}{task.unknownField}");
  const result = check({
    ...base,
    [cardPath]:
      source +
      '\nimport { external } from "./custom.ts";\nconst wrong: number = external;\nconst jsx = <button disabled="yes" />;\n',
    [extension]:
      'throw Error("source must not execute");\nexport const external = "text";\nimport "ignored";\nimport { x } from "https://invalid.example.net/private";\n',
  });
  assert.ok(result.problems.some((p) => p.code === 2307 && p.file === extension));
  assert.equal(result.problems.filter((p) => p.code === 2322 && p.file === cardPath).length, 2);
  const error = result.problems.find((p) => p.code === 2339);
  assert.ok(error);
  assert.equal(error.file, cardPath);
  assert.equal(
    source.split("\n")[error.line - 1].slice(error.column - 1, error.column - 1 + 19),
    "unrecognizedSetting",
  );
  assert.match(error.message, /unrecognizedSetting/);
  assert.equal(result.fields.length, 1);
  const hint = result.fields[0];
  assert.equal(hint.field, "unknownField");
  assert.equal(hint.file, cardPath);
  assert.equal(
    source.split("\n")[hint.line - 1].slice(hint.column - 1, hint.column - 1 + hint.field.length),
    hint.field,
  );
});

test("syntax failures and repeated bad edits stay bounded", () => {
  const broken = uiRoot + "z-broken.ts";
  const bad = Array.from({ length: 40 }, (_, i) => "const n" + i + ':number="string";').join("\n");
  const result = check({
    ...base,
    [broken]: "const x = ;",
    [cardPath]: base[cardPath].replace("{task.title}", "{task.spelling}".repeat(12)) + "\n" + bad,
  });
  assert.ok(result.total >= 41);
  assert.equal(result.problems.length, 20);
  assert.equal(result.problems[0].file, broken);
  assert.equal(result.problems[0].code, 1109);
  assert.ok(result.problems.every((p) => p.message.length <= 400));
  assert.equal(result.fields.length, 10);
});
