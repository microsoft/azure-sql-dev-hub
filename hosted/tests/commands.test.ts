import { test } from "node:test";
import { checkLabels, runProjectChecks } from "../packages/preview-data/project-checks.ts";
import assert from "node:assert/strict";
import { sample } from "../templates/task-board/react-dab/dab/ui/src/data/fixture.ts";
import {
  fieldValue,
  prepare,
  runSample,
  scenarios,
  startEditing,
  startingRow,
  type Action,
  type Scenario,
} from "../packages/preview-data/commands.ts";

const schema = [
  { id: "refCode", label: "Reference", kind: "shortText", card: false },
  { id: "expires", label: "Expires", kind: "date", card: false },
  { id: "score", label: "Score", kind: "integer", card: true },
  { id: "approved", label: "Approved", kind: "boolean", card: true },
] as const;

test("choose one of the seeded rows, write each custom type and keep each retry isolated", async (t) => {
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw Error("Unexpected network");
  });
  const { board } = sample();
  const prior = structuredClone(board);
  const row = startingRow(schema, board, 2);
  const values = {
    ...startEditing(row),
    title: "  Client · 東京  ",
    refCode: "Réf | 8",
    expires: "2028-02-29",
    score: "-2147483648",
    approved: "false",
    memberId: "",
    dueDate: "",
  };
  const plan = prepare(board, schema, row, values, "update", "replay")!;
  assert.equal(plan.target, 2);
  assert.deepEqual(plan.steps[0].input, plan.steps[1].input);
  const runs = await Promise.all([runSample(schema, plan), runSample(schema, plan)]);
  assert.deepEqual(runs[0], runs[1]);
  const { before, turns } = runs[0];
  assert.deepEqual(before, row);
  const changed = {
    ...row,
    title: "Client · 東京",
    status: "done",
    score: -2147483648,
    approved: false,
    expires: values.expires,
    refCode: values.refCode,
    memberId: null,
    dueDate: null,
    version: 2,
  };
  for (const result of turns) {
    assert.deepEqual(result.receipt, { code: "applied", id: 2, version: 2 });
    assert.deepEqual(result.row, changed);
    assert.deepEqual(JSON.parse(result.input.payload), { ...changed, version: 1 });
  }
  assert.deepEqual(board, prior);
  assert.equal(network.mock.callCount(), 0);
});
test("show applied, replayed, invalid and stale commands using the shipped client for every action", async () => {
  const { board } = sample();
  for (const action of ["create", "update", "delete"] as Action[]) {
    const row = startingRow(schema, board, action === "create" ? 0 : 1);
    for (const kind of Object.keys(scenarios) as Scenario[]) {
      const plan = prepare(board, schema, row, startEditing(row), action, kind);
      if ((kind === "stale" && action === "create") || (kind === "invalid" && action === "delete")) {
        assert.equal(plan, undefined);
        continue;
      }
      assert.ok(plan);
      const { before, turns } = await runSample(schema, plan);
      assert.equal(Boolean(before), action !== "create");
      const last = turns.at(-1)!;
      assert.equal(turns.length, kind === "once" || kind === "invalid" ? 1 : 2);
      assert.equal(last.input.action, action);
      assert.equal(
        last.receipt.code,
        kind === "stale"
          ? "version_conflict"
          : kind === "invalid"
            ? "invalid_request"
            : kind === "reuse"
              ? "request_id_conflict"
              : "applied",
      );
      if (kind === "stale") {
        assert.notEqual(turns[0].input.requestId, last.input.requestId);
        assert.equal(last.row?.title, "Changed by another editor");
        assert.equal(last.row?.version, 2);
      } else if (kind === "invalid") {
        assert.deepEqual(last.row, before);
        assert.equal(Object.hasOwn(JSON.parse(last.input.payload), "title"), false);
      } else {
        assert.equal(turns[0].receipt.code, "applied");
        assert.equal(turns[0].input.requestId, last.input.requestId);
        if (kind === "reuse") assert.notEqual(turns[0].input.payload, last.input.payload);
        if (kind === "replay") assert.deepEqual(turns[0].receipt, last.receipt);
        if (action === "delete") {
          assert.equal(last.row, undefined);
          assert.deepEqual(Object.keys(JSON.parse(last.input.payload)), ["id", "version"]);
        } else if (action === "create") {
          assert.equal(last.row?.id, 31);
          assert.equal(last.row.version, 1);
          assert.equal(Object.hasOwn(JSON.parse(last.input.payload), "id"), false);
        } else assert.equal(last.row?.version, 2);
      }
    }
  }
});

test("normalize empty optional values and stop invalid form input before any demonstration", () => {
  for (const { kind } of schema) assert.equal(fieldValue(kind, ""), null);
  for (const text of ["1.2", "1e3", "0x10", " ", "-2147483649", "2147483648"])
    assert.equal(fieldValue("integer", text), undefined);
  assert.equal(fieldValue("integer", "0"), 0);
  assert.equal(fieldValue("boolean", "false"), false);
  assert.equal(fieldValue("boolean", "maybe"), undefined);
  assert.equal(fieldValue("shortText", "🌱".repeat(41)), undefined);
  assert.equal(fieldValue("date", "2027-02-29"), undefined);
  const { board } = sample();
  const row = startingRow(schema, board, 1);
  const form = startEditing(row);
  for (const [key, text] of Object.entries({
    title: " ",
    priority: "extra",
    projectId: "0",
    memberId: "-1",
    status: "x",
    dueDate: "today",
    score: "1.1",
    expires: "2029-02-29",
    approved: "yes",
    refCode: "a".repeat(81),
  }))
    assert.equal(prepare(board, schema, row, { ...form, [key]: text }, "update", "once"), undefined);
  assert.equal(prepare(board, schema, row, form, "create", "once"), undefined);
  assert.throws(() => startingRow(schema, board, 99));
});

test("Project covers custom values, omission, clearing and stale updates across supported field counts", async (t) => {
  const http = t.mock.method(globalThis, "fetch", async () => {
    throw Error("Unexpected network");
  });
  for (const count of [0, 1, 4, 12]) {
    const fields = Array.from({ length: count }, (_, i) => ({
      ...schema[i % schema.length],
      id: "field" + i,
      label: "Extra " + i,
    }));
    const prior = structuredClone(fields);
    assert.deepEqual(
      await runProjectChecks(fields),
      checkLabels.map(() => true),
    );
    assert.deepEqual(fields, prior);
  }
  assert.equal(http.mock.callCount(), 0);
});
