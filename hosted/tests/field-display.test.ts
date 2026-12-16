import assert from "node:assert/strict";
import { test } from "node:test";
import { starter } from "../scripts/starter.ts";
import { displayChange } from "../apps/web/field-display.ts";
import { cardPath, compile, getModel, modelPath, uiRoot, validateModel } from "../packages/compiler/model.ts";
import type { Field } from "../packages/compiler/model.ts";
import { changedPaths } from "../packages/contracts/integrity.ts";

const base = starter();
const fields: Field[] = [
  { id: "projectRef", label: "Reference", kind: "shortText", card: true },
  { id: "dueBack", label: "Return date", kind: "date", card: false },
];
const model = validateModel({ ...getModel(base), fields });
const files = compile({ ...base, [cardPath]: "export const Custom = null;" }, model);

test("changing a label and card placement keeps SQL, protected files and handwritten source identical", () => {
  const before = JSON.stringify(files);
  const result = displayChange(files, "projectRef", "  Re\u0301fe\u0301rence projet  ", false);
  assert.equal(result.state, "changed");
  assert.equal(result.label, "Référence projet");
  const next = validateModel(getModel(result.output), model);
  assert.deepEqual(next.fields, [{ ...fields[0], label: result.label, card: false }, fields[1]]);
  assert.deepEqual(changedPaths(files, result.output).sort(), [uiRoot + "generated/model.ts", modelPath]);
  assert.equal(result.output[cardPath], files[cardPath]);
  assert.equal(before, JSON.stringify(files));
  const revert = displayChange(result.output, "projectRef", "Reference", true);
  assert.equal(revert.state, "changed");
  assert.deepEqual(revert.output, files);
});
test("reject ambiguous labels and any regeneration outside the two allowed display files", () => {
  for (const text of ["", "  ", "Title", "TASK\u200b", "return DATE", "a".repeat(61), "\ud800"]) {
    assert.equal(displayChange(files, "projectRef", text, false).state, "invalid");
  }
  assert.equal(displayChange(files, "projectRef", " Reference ", true).state, "unchanged");
  assert.equal(displayChange(files, "memberId", "Member", false).state, "stale");
  assert.equal(displayChange({ ...files, [modelPath]: "{" }, "projectRef", "New", true).state, "stale");
  for (const path of [
    "db/migrations/0002_projectRef.sql",
    "db/generated/views.sql",
    "db/generated/task-command.sql",
    ".azuresql/quickstart.json",
  ]) {
    assert.equal(displayChange({ ...files, [path]: "older" }, "projectRef", "New", true).state, "stale");
  }
});
