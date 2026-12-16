import { test } from "node:test";
import assert from "node:assert/strict";
import { starter } from "../scripts/starter.ts";
import { getModel, type Field } from "../packages/compiler/model.ts";
import { columns, type Table } from "../packages/preview-data/columns.ts";
import { formatRead, parseRead, readPage, type ReadPlan } from "../packages/preview-data/reads.ts";
import { request } from "../packages/preview-data/index.ts";
import { tableColumns } from "../apps/web/tables.ts";

const files = starter();
const fields: Field[] = [
  { id: "customerRef", label: "Customer reference", kind: "shortText", card: false },
  { id: "renewal", label: "Renewal", kind: "date", card: true },
  { id: "score", label: "Score", kind: "integer", card: true },
  { id: "approved", label: "Approved", kind: "boolean", card: true },
];
const model = { ...getModel(files), fields };
function result(text: string, page = 1) {
  return request(files, model, "tasks", "/api/tasks?" + text, "Success", page);
}
test("format and parse typed equality, literal delimiters, sort, selection and page size", () => {
  for (const filter of [
    { key: "title", value: "O'Brien + 20% = R&D? #1 / 中" },
    { key: "title", value: "" },
    { key: "customerRef", value: "null" },
    { key: "approved", value: true },
    { key: "approved", value: false },
    { key: "renewal", value: "2032-02-29" },
    { key: "memberId", value: null },
    { key: "score", value: -2147483648 },
    { key: "version", value: 1 },
  ]) {
    const plan: ReadPlan = { fields: ["id", filter.key], filter, first: 3, sort: { key: "id", desc: true } };
    const path = formatRead("tasks", plan);
    assert.equal(new URL(path, "https://sample.invalid").searchParams.size, 4);
    assert.deepEqual(parseRead(model, "tasks", path), plan);
  }
  assert.equal(formatRead("members", {}), "/api/members");
  assert.equal(
    formatRead("tasks", { filter: { key: "title", value: "Check the 50% offer" } }),
    "/api/tasks?$filter=title eq 'Check the 50%25 offer'",
  );
  assert.deepEqual(result("$filter=title eq 'Check the 50%25 offer'&$select=id").body, {
    value: [{ id: 13 }],
  });
  assert.deepEqual(result("$filter=status eq 'DOING'&$select=id&$first=02").body, {
    value: [{ id: 2 }, { id: 5 }],
  });
  assert.deepEqual(result("$filter=title eq 'Sketch the launch page   '&$select=id").body, {
    value: [{ id: 1 }],
  });
  assert.deepEqual(result("$filter=status eq 'never'").page, {
    number: 1,
    pages: 1,
    total: 0,
    from: 0,
    to: 0,
    nullableSort: false,
  });
});
test("order every named column, preserving all rows and the source across local pages", () => {
  const seed = files["dab/ui/src/data/seed.json"];
  for (const table of ["members", "tasks", "projects"] as Table[]) {
    const schema = columns(table, model);
    assert.deepEqual(
      schema.map((c) => c.id),
      tableColumns(table, model).map(([key]) => key),
    );
    for (const { id: key, nullable } of schema)
      for (const desc of [true, false]) {
        const plan = { sort: { key, desc }, first: 4 };
        const page = readPage(files, model, table, plan);
        assert.equal(page.info.nullableSort, nullable);
        const all = readPage(files, model, table, { sort: plan.sort });
        const result = Array.from(
          { length: page.info.pages },
          (_, i) => readPage(files, model, table, plan, i + 1).value,
        ).flat();
        assert.deepEqual(result, all.value);
        assert.equal(new Set(result.map((r) => r.id)).size, JSON.parse(seed)[table].length);
        assert.equal(readPage(files, model, table, plan, 0).info.number, 1);
        assert.equal(readPage(files, model, table, plan, 150).info.number, page.info.pages);
        if (table === "tasks" && key === "dueDate") {
          const ids = result.filter((row) => row.dueDate === null).map((row) => row.id);
          assert.deepEqual(ids, [6, 10, 20, 30]);
          assert.equal(result[desc ? 29 : 0].dueDate, null);
        }
      }
  }
  assert.equal(files["dab/ui/src/data/seed.json"], seed);
});
test("reject mismatched endpoints, paths, type coercions and unsupported options without echoing input", () => {
  for (const path of [
    "//invalid.example/api/tasks",
    "/api/members",
    "/api/tasks??$first=1",
    "/api/tasks/../tasks",
    "/api/tasks#note",
    "/api/tasks?" + "x".repeat(502),
    ...[
      "$first=0",
      "$first=101",
      "$first=1e1",
      "$first=0x20",
      "$first=1.0",
      "$first=1&%24first=2",
      "$select=",
      "$select=id,__proto__",
      "$select=id,",
      "$orderby=constructor",
      "$orderby=id,version",
      "$orderby=approved faster",
      "$filter=approved eq 0",
      "$filter=id eq '1'",
      "$filter=status eq 1",
      "$filter=dueDate eq 2027-03-15",
      "$filter=score eq true",
      "$filter=title eq 'secret-marker'%0a",
      "$filter=title eq 'secret-marker' or id eq 1",
      "$filter=title eq 'secret-marker",
      "$after=secret-marker",
      "$filter=id eq 2&$filter=id eq 3",
    ].map((q) => "/api/tasks?" + q),
  ]) {
    const response = request(files, model, "tasks", path, "Success");
    assert.equal(response.status, 400, path);
    assert.equal(response.page, undefined);
    assert.ok(!JSON.stringify(response).includes("secret-marker"));
  }
  assert.equal(request(files, model, "tasks", "/api/tasks", "Cold start").page, undefined);
  assert.equal(request(files, model, "task-commands", "/api/task-commands", "Success").page, undefined);
});
