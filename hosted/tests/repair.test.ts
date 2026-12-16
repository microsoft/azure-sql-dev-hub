import assert from "node:assert/strict";
import { test } from "node:test";
import { starter } from "../scripts/starter.ts";
import { localExample } from "../packages/compiler/examples.ts";
import { repairFile, repairChoices } from "../packages/compiler/repair.ts";
import { cardPath, modelPath, compile, getModel } from "../packages/compiler/model.ts";
import { changedPaths } from "../packages/contracts/integrity.ts";

const base = starter();

test("repair only an editable file common to both versions", () => {
  const previous = { ...base, [cardPath]: base[cardPath] + "\n// recent" };
  const files = { ...localExample(base, base, "loans"), [cardPath]: "bad code" };
  const repaired = repairFile(files, previous, cardPath);
  assert.equal(repaired[cardPath], previous[cardPath]);
  assert.deepEqual(changedPaths(repaired, files), [cardPath]);
  const choices = repairChoices(files, previous);
  assert.ok(choices.includes(cardPath) && choices.includes(modelPath));
  for (const path of [
    "db/grants.sql",
    "package.json",
    "dab/ui/src/screens/Verify.tsx",
    ".github/workflows/deploy.yml",
    "dab/ui/src/components/LoanDesk.tsx",
    "../unsafe.tsx",
    ".azuresql/receipt.json",
  ]) {
    assert.ok(!choices.includes(path));
    assert.throws(() => repairFile(files, previous, path));
    assert.throws(() => repairFile(previous, files, path));
  }
  assert.throws(() => repairFile(files, { ...previous, [cardPath]: "x".repeat(512 * 1024 + 1) }, cardPath));
});

test("repairing the model restores generated outputs as one change and preserves other UI edits", () => {
  const previous = localExample(base, base, "reference");
  const newFiles = compile(base, { ...getModel(base), businessName: "Other revision" });
  const broken = { ...newFiles, [cardPath]: "keep this edit", [modelPath]: "bad JSON" };
  const repaired = repairFile(broken, previous, modelPath);
  assert.equal(repaired[cardPath], broken[cardPath]);
  assert.deepEqual(getModel(repaired), getModel(previous));
  for (const name of [
    "db/migrations/0002_reference.sql",
    "db/generated/views.sql",
    "db/generated/task-command.sql",
    "dab/ui/src/generated/model.ts",
    ".azuresql/quickstart.json",
  ]) {
    assert.ok(repaired[name]);
    assert.equal(repaired[name], previous[name]);
  }
  assert.equal(repaired["tests/agent-reference.test.ts"], undefined);
  assert.throws(() => repairFile(previous, broken, modelPath));
});
