import assert from "node:assert/strict";
import { test } from "node:test";
import { starter } from "../scripts/starter.ts";
import { tableColumns, tables, type Table } from "../apps/web/tables.ts";
import { describeColumn, columnQuery, type FieldLink } from "../apps/web/field-source.ts";
import { cardPath, compile, getModel, apply, type Field } from "../packages/compiler/model.ts";
import { request } from "../packages/preview-data/index.ts";

const template = starter();
const extra: Field[] = [
  { id: "init", label: "Initial note", kind: "shortText", card: true },
  { id: "customerRef", label: "Customer reference", kind: "integer", card: false },
  { id: "Ref", label: "Reference flag", kind: "boolean", card: true },
  { id: "reviewDate", label: "Review date", kind: "date", card: true },
];
const model = extra.reduce((m, field) => apply(m, { op: "addField", field }), getModel(template));
const files = compile(template, model);
function selected(link: FieldLink) {
  assert.ok(link.location, "Missing " + link.path + " for " + link.label);
  const { path, line, column, length } = link.location;
  assert.equal(path, link.path);
  return files[path].split("\n")[line - 1].slice(column - 1, column - 1 + (length ?? 0));
}

test("every field points at its own view, migration, client and write contract", () => {
  for (const table of Object.keys(tables) as Table[]) {
    for (const [id] of tableColumns(table, model)) {
      const trace = describeColumn(files, model, table, id);
      assert.ok(trace?.storage);
      const column = trace.extra ? "[" + id + "]" : id;
      assert.equal(selected(trace.storage), column);
      assert.equal(selected(trace.projection), column);
      for (const link of trace.client.concat(trace.reads, trace.writes)) assert.ok(selected(link));
      assert.equal(selected(trace.reads[0]), "/api/" + table);
      assert.equal(selected(trace.reads[1]), "app.v_" + table);
      if (table === "tasks") {
        assert.equal(selected(trace.writes[2]), "'$." + id + "'");
      } else assert.deepEqual(trace.writes, []);
      if (trace.extra) {
        assert.equal(selected(trace.client[0]), id + ":");
        const whole = files[trace.client[0].path].split("\n")[trace.client[0].location!.line - 1].trim();
        assert.equal(whole.split(":")[0], id);
        assert.equal(trace.nullable, true);
      }
      const result = request(files, model, table, trace.query, "Success");
      assert.equal(result.status, 200);
      assert.ok("value" in result.body);
      const rows = result.body.value!;
      assert.equal(rows.length, 3);
      for (const row of rows) {
        assert.deepEqual(Object.keys(row), id === "id" ? ["id"] : ["id", id]);
        if (trace.extra) assert.equal((row as Record<string, unknown>)[id], null);
      }
    }
  }
  assert.equal(describeColumn(files, model, "tasks", "init")?.storage?.path, "db/migrations/0002_init.sql");
  assert.equal(describeColumn(files, model, "tasks", "Ref")?.storage?.path, "db/migrations/0004_Ref.sql");
  for (const bad of ["", "id,title", "customerRef&$first=100", "constructor", "missing"]) {
    assert.equal(columnQuery(model, "tasks", bad), undefined);
    assert.equal(describeColumn(files, model, "tasks", bad), undefined);
  }
});

test("card visibility, nullable assignments, missing steps and customized files stay distinct", () => {
  const off = { ...model, showDue: false, showMember: false };
  for (const key of ["dueDate", "memberId", "customerRef"]) {
    const item = describeColumn(files, off, "tasks", key)!;
    assert.equal(item.shown, "Form");
    assert.equal(item.nullable, true);
    assert.equal(
      item.client.some((c) => c.path === cardPath),
      false,
    );
  }
  assert.equal(describeColumn(files, off, "tasks", "projectId")?.nullable, false);
  const custom = {
    ...files,
    [cardPath]: "export const task = {titleChanged:true};\nvoid task.titleChanged;",
  };
  delete custom["db/migrations/0002_init.sql"];
  const title = describeColumn(custom, model, "tasks", "title");
  assert.equal(title?.client.find((link) => link.path === cardPath)?.location, undefined);
  assert.equal(describeColumn(custom, model, "tasks", "init")?.storage, undefined);
});
