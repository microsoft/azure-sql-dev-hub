import { test } from "node:test";
import assert from "node:assert/strict";
import { starter } from "../scripts/starter.ts";
import { apply, getModel, generate, validateModel, type Field } from "../packages/compiler/model.ts";
import { runProjectChecks } from "../packages/preview-data/project-checks.ts";
import { fieldValue } from "../packages/preview-data/commands.ts";
import { formatRead, parseRead } from "../packages/preview-data/reads.ts";
import { command, emptyTask, validTask } from "../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import { fixture, sample } from "../templates/task-board/react-dab/dab/ui/src/data/fixture.ts";

const field: Field = { id: "estimate", kind: "decimal", label: "Estimate", card: true };
const schema = [field];
const model = () => apply(getModel(starter()), { op: "addField", field });

test("add a nullable fixed decimal with an exact text projection and immutable storage type", () => {
  const added = model();
  const files = generate(added);
  assert.equal(
    files["db/migrations/0002_estimate.sql"],
    "ALTER TABLE dbo.Tasks ADD [estimate] decimal(18,2) NULL;\n",
  );
  assert.match(files["db/generated/views.sql"], /CONVERT\(varchar\(20\), \[estimate\]\) AS \[estimate\]/);
  assert.match(files["dab/ui/src/generated/model.ts"], /estimate: string \| null/);
  assert.throws(() => validateModel({ ...added, fields: [{ ...field, kind: "integer" }] }, added));
  assert.throws(() => validateModel({ ...added, fields: [{ ...field, kind: "decimal(10,4)" }] }));
});

test("plain decimal entries become exact command strings without mutating the form or losing cents", async () => {
  const state = sample();
  const local = fixture(state, undefined, schema);
  const inputs = [
    ["0", "0.00"],
    ["-0.00", "0.00"],
    ["-0.0", "0.00"],
    ["0.01", "0.01"],
    ["-7", "-7.00"],
    ["6.1", "6.10"],
    ["-0.1", "-0.10"],
    ["9999999999999999.99", "9999999999999999.99"],
    ["-9999999999999999.99", "-9999999999999999.99"],
    ["9007199254740993.01", "9007199254740993.01"],
  ];
  for (const [entry, canonical] of inputs) {
    assert.equal(fieldValue("decimal", entry), canonical);
    const task = { ...emptyTask(1, schema), title: "Estimate", estimate: entry };
    assert.ok(validTask(task, state.board, schema));
    const change = command(task, false, schema);
    assert.equal(JSON.parse(change.payload).estimate, canonical);
    assert.equal(task.estimate, entry);
    const result = await local.write(change);
    assert.equal(result.code, "applied");
    assert.deepEqual(await local.write(change), result);
    assert.equal((await local.read()).tasks.find((t) => t.id === result.id)?.estimate, canonical);
  }
  assert.equal(fieldValue("decimal", ""), null);
  assert.ok((await runProjectChecks(schema)).every(Boolean));
});

test("reject overflow, rounding, locale-dependent input and noncanonical raw payloads", async () => {
  const state = sample();
  const local = fixture(state, undefined, schema);
  const task = { ...emptyTask(1, schema), title: "Estimate" };
  const change = command(task, false, schema);
  const invalid = [
    "12.000",
    "99999999999999999.99",
    "-10000000000000000.00",
    "0.001",
    ".5",
    "1.",
    "1e2",
    "--1",
    "1,50",
    " 1.50",
    "01.23",
    "１２.００",
    "+1.00",
    "7.00 ",
    "1.00\n",
    "NaN",
    "Infinity",
  ];
  for (const value of invalid) {
    assert.equal(fieldValue("decimal", value), undefined, value);
    assert.ok(!validTask({ ...task, estimate: value }, state.board, schema));
    assert.throws(() => command({ ...task, estimate: value }, false, schema));
  }
  for (const value of [...invalid, "", "7", "7.0", "-0.00", 0, 1.99, false, ["1.00"], {}]) {
    const payload = JSON.stringify({ ...JSON.parse(change.payload), estimate: value });
    assert.equal((await local.write({ ...change, payload })).code, "invalid_request", String(value));
  }
  assert.equal(state.receipts.size, 0);
  assert.equal((await local.write(change)).code, "applied");
});

test("read sample filters use the same quoted decimal representation as the SQL view", () => {
  for (const value of ["-9999999999999999.99", "0.00", "0.01", null]) {
    const plan = { filter: { key: "estimate", value } };
    assert.deepEqual(parseRead(model(), "tasks", formatRead("tasks", plan)), plan);
  }
  for (const raw of ["'1.2'", "1.00", "'-0.00'", "'1e2'", "'1.000'", "'99999999999999999.99'"]) {
    assert.ok("error" in parseRead(model(), "tasks", "/api/tasks?$filter=estimate eq " + raw));
  }
  assert.ok("error" in parseRead(model(), "tasks", "/api/tasks?$orderby=estimate asc"));
});
