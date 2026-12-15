import { test } from "node:test";
import assert from "node:assert/strict";
import { starter } from "../scripts/starter.ts";
import { precompile } from "../scripts/precompile.ts";
import { substitute, generatedModel } from "../packages/compiler/prebuilt.ts";
import { apply, compile, getModel, cardPath, uiRoot } from "../packages/compiler/model.ts";

test("structured edits use only validated JSON and matching generated files in the precompiled client", async () => {
  const files = starter();
  const preset = await precompile(files);
  const label = 'Café "Q" </script> \\\\ ${x}';
  const changed = compile(files, apply(getModel(files), { op: "rename", value: label }));
  const result = await substitute(changed, preset);
  assert.ok(result);
  const literal = result.js.slice(preset.prefix.length, -preset.suffix.length);
  assert.equal(JSON.parse(JSON.parse(literal)).businessName, label);
  for (const path of [cardPath, uiRoot + "theme.css", uiRoot + "screens/Extra.tsx", generatedModel])
    assert.equal(await substitute({ ...changed, [path]: (changed[path] || "") + " " }, preset), undefined);
  const removed = { ...files };
  delete removed[cardPath];
  assert.equal(await substitute(removed, preset), undefined);
  assert.equal(
    await substitute({ ...files, "tests/agent-coverage.test.ts": " " }, preset).then(Boolean),
    true,
  );
});
