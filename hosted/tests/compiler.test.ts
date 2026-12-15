import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { apply, cardPath, compile, getModel, suggestId, validateModel } from "../packages/compiler/model.ts";
import { packageStarter, starter } from "../scripts/starter.ts";
import { changedPaths, verifyPackage } from "../packages/contracts/integrity.ts";
import { options } from "../packages/compiler/bundle.ts";

const files = starter();
const m = getModel(files);
const field = { id: "customerRef", label: "Customer reference", kind: "shortText", card: true } as const;

test("shipped template roundtrips without local state or platform line endings", async () => {
  const { files, manifest, hash } = await packageStarter();
  await verifyPackage({ files, manifest }, hash);
  assert.ok(files[".azuresql/quickstart.json"]);
  assert.deepEqual(changedPaths(files, compile(files, m)), []);
  assert.ok(!manifest.files.some((f) => /node_modules|\.env|\.log|\.artifacts/.test(f.path)));
  assert.equal(hash, (await packageStarter()).hash);
});

test("visual changes leave user code intact and report the actual files", async () => {
  const custom = {
    ...files,
    [cardPath]: files[cardPath].replace("priority</span>", "priority level</span>"),
  };
  const added = apply(m, { op: "addField", field });
  const updated = apply(apply(added, { op: "theme", value: "forest" }), {
    op: "showField",
    id: "customerRef",
    visible: false,
  });
  const result = compile(custom, updated);
  assert.equal(result[cardPath], custom[cardPath]);
  assert.equal(m.fields.length, 0);
  assert.equal(added.fields[0].card, true);
  assert.deepEqual(changedPaths(custom, result), [
    "dab/ui/src/generated/model.ts",
    "db/generated/task-command.sql",
    "db/generated/views.sql",
    "db/migrations/0002_customerRef.sql",
    "model/app.json",
  ]);
  assert.match(result["db/generated/views.sql"], /\[customerRef\]/);
  assert.ok(!result["db/generated/task-command.sql"].includes(field.label));
  const renamed = apply(updated, { op: "rename", value: "Northwind 🏁" });
  assert.equal(getModel(compile(result, renamed)).businessName, "Northwind 🏁");
  const bundle = await build(options(result));
  assert.equal(bundle.outputFiles.length, 2);
});

test("reject unsafe, colliding or destructive changes before generating SQL", () => {
  const first = apply(m, { op: "addField", field });
  for (const id of ["title", "Id", "projectId", "x]", "CustomerRef", "prototype", "a".repeat(61)]) {
    assert.throws(() => apply(first, { op: "addField", field: { ...field, id, label: "Another" } }));
  }
  assert.throws(() => validateModel(m, first));
  assert.throws(() => validateModel({ ...first, fields: [{ ...field, kind: "integer" }] }, first));
  assert.throws(() => apply(m, { op: "rename", value: "\n" }));
  assert.equal(suggestId("Cústomer reference"), "customerReference");
});

test("browser resolver accepts only the client tree and shipped dependencies", async () => {
  for (const path of [
    "https://example.invalid/src.js",
    "node:fs",
    "../../../../scripts/migrate.ts",
    "other",
  ]) {
    await assert.rejects(
      build(options({ ...files, [cardPath]: 'import "' + path + '";export function TaskCard(){}' })),
      /Only project source/,
    );
  }
});
