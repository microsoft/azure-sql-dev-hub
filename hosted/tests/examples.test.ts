import { test } from "node:test";
import assert from "node:assert/strict";
import { starter } from "../scripts/starter.ts";
import { apply, cardPath, compile, getModel, uiRoot } from "../packages/compiler/model.ts";
import { exampleEdits, localExample } from "../packages/compiler/examples.ts";
import { examples, selectedExample, simulatedExample } from "../packages/agent-handoff/examples.ts";
import { document } from "../packages/agent-handoff/request.ts";
import { validateSource } from "../packages/github/source.ts";
import { changedPaths } from "../packages/contracts/integrity.ts";
import type { AgentRequest } from "../packages/contracts/index.ts";

const base = starter();
test("combine local examples in either order without changing user fields, UI edits or protected bytes", async () => {
  const original = compile(
    { ...base, [cardPath]: base[cardPath] + "// Keep this edit\n" },
    apply(getModel(base), {
      op: "addField",
      field: { id: "notes", kind: "shortText", label: "Notes", card: true },
    }),
  );
  for (const sequence of [
    ["soon", "reference", "loans"],
    ["loans", "soon", "reference"],
  ] as const) {
    let files = original;
    for (const kind of sequence) {
      const proposal = exampleEdits(files, kind);
      assert.ok(changedPaths(files, proposal).every((path) => !path.startsWith("db/")));
      const reviewed = localExample(base, files, kind);
      assert.equal(changedPaths(files, reviewed).length, { soon: 3, reference: 6, loans: 10 }[kind]);
      await validateSource(base, reviewed, files);
      assert.equal(reviewed[cardPath], original[cardPath]);
      assert.equal(reviewed["db/migrations/0002_notes.sql"], original["db/migrations/0002_notes.sql"]);
      assert.throws(() => localExample(base, reviewed, kind));
      files = reviewed;
    }
    assert.equal(getModel(files).fields.length, 3);
    assert.equal(getModel(files).fields.find((f) => f.id === "equipment")?.card, false);
  }
});

test("examples refuse to replace an edited screen, overlapping file or existing column", () => {
  const board = uiRoot + "screens/Board.tsx";
  for (const [path, text] of [
    [board, base[board] + "// My screen"],
    [uiRoot + "components/LoanDesk.tsx", "// My file"],
    [uiRoot + "components/Loans.ts", "// Different case"],
    ["tests/agent-loans.test.ts", "// My test"],
  ]) {
    const files = { ...base, [path]: text };
    assert.throws(() => localExample(base, files, "loans"));
    assert.equal(files[path], text);
  }
  assert.throws(() =>
    localExample(base, { ...base, "tests/agent-reference.test.ts": "// private" }, "reference"),
  );
  const model = apply(getModel(base), {
    op: "addField",
    field: { id: "Equipment", label: "Item", kind: "date", card: true },
  });
  assert.throws(() => localExample(base, compile(base, model), "loans"));
});

test("only unchanged tasks offer built-in changes, and only the reviewed loan brief selects the loan simulation", () => {
  const brief = examples.loans.brief;
  const request = { scope: brief.scope, requestId: "rq_" + "1".repeat(32) } as AgentRequest;
  const files = { "BRIEF.md": document(brief, request.requestId) };
  assert.equal(selectedExample({ ...brief, provider: "claude" }), "loans");
  assert.equal(simulatedExample(files, request), "loans");
  assert.equal(simulatedExample(files, { ...request, scope: "ui" }), "soon");
  const custom = { ...brief, acceptance: brief.acceptance + " Do something else." };
  assert.equal(selectedExample(custom), undefined);
  assert.equal(simulatedExample({ "BRIEF.md": document(custom, request.requestId) }, request), "reference");
});
