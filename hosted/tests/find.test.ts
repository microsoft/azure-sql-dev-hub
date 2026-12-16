import { test } from "node:test";
import assert from "node:assert/strict";
import { findPaths, findText, maxQuery, modelOutput, recentPaths } from "../apps/web/find.ts";
import { generate, getModel, modelPath } from "../packages/compiler/model.ts";
import { localExample } from "../packages/compiler/examples.ts";
import { starter } from "../scripts/starter.ts";

test("distinguish the model outputs from hand-authored SQL and fixed configuration", () => {
  const base = starter();
  for (const files of [base, localExample(base, base, "loans")]) {
    const generated = Object.keys(generate(getModel(files))).filter((p) => p !== modelPath);
    assert.deepEqual(Object.keys(files).filter(modelOutput).sort(), generated.sort());
  }
});

test("quick open ranks recent files and basenames, accepts positions and filters old paths", () => {
  const files = { "src/View.ts": "", "Views/lib.sql": "", "src/View.css": "", "readme.md": "" };
  const recent = ["Views/lib.sql", "readme.md", "gone.ts"];
  const names = (q: string) => findPaths(files, "readme.md", recent, q).map((x) => x.path);
  assert.deepEqual(names(""), ["Views/lib.sql", "readme.md", "src/View.css", "src/View.ts"]);
  assert.deepEqual(names("View"), ["src/View.css", "src/View.ts", "Views/lib.sql"]);
  assert.deepEqual(names("src\\ v Ts"), ["src/View.ts"]);
  assert.deepEqual(findPaths(files, "readme.md", recent, ":16"), [
    { path: "readme.md", line: 16, column: 1 },
  ]);
  assert.deepEqual(findPaths(files, "readme.md", recent, "view .TS:12:3"), [
    { path: "src/View.ts", line: 12, column: 3 },
  ]);
  assert.deepEqual(names(":0"), []);
  assert.deepEqual(recentPaths(recent, "readme.md"), ["readme.md", "Views/lib.sql", "gone.ts"]);
  assert.equal(
    recentPaths(
      Array.from({ length: 12 }, (_, i) => String(i)),
      "new",
    ).length,
    8,
  );
});

test("source matches use original UTF-16 positions including multiple hits per line and mixed newlines", () => {
  const files = { one: "İ☀️# Ab\r\n😀 ab AB\raB\nAb", two: "AB" };
  const { hits } = findText(files, ["one"], "ab");
  assert.deepEqual(
    hits.map((x) => [x.path, x.line, x.column, x.length]),
    [
      ["one", 1, 6, 2],
      ["one", 2, 4, 2],
      ["one", 2, 7, 2],
      ["one", 3, 1, 2],
      ["one", 4, 1, 2],
      ["two", 1, 1, 2],
    ],
  );
  assert.deepEqual(hits[2].fragment, { before: "😀 ab ", match: "AB", after: "" });
  assert.deepEqual(
    findText(files, ["two"], "AB", true, "one").hits.map((x) => x.column),
    [7],
  );
  assert.equal(findText(files, [], "AB", true, "constructor").hits.length, 0);
});

test("treat regular expression syntax literally, bound snippets and avoid unbounded match lists", () => {
  const literal = ".*^$[x]{2}(a+)?|}\\";
  const files = { source: "a".repeat(2000) + literal + "b".repeat(2000) };
  const { hits, more } = findText(files, [], literal);
  assert.equal(more, false);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].fragment!.match, literal);
  assert.ok(hits[0].fragment!.before.length <= 51 && hits[0].fragment!.after.length <= 81);
  const frequent = findText(files, [], "a");
  assert.equal(frequent.more, true);
  assert.equal(frequent.hits.length, 100);
  assert.equal(findText({ sample: "a".repeat(100) }, [], "a").more, false);
  for (const query of ["", "a\nb", "a".repeat(maxQuery + 1)])
    assert.equal(findText(files, [], query).hits.length, 0);
});
