import { test } from "node:test";
import assert from "node:assert/strict";
import { suggestion, components, type AgentTarget } from "../apps/web/agent-context.ts";
import { getModel, editable, cardPath } from "../packages/compiler/model.ts";
import { document } from "../packages/agent-handoff/request.ts";
import { starter } from "../scripts/starter.ts";

test("agent suggestions bind to existing managed components and reject forged selections", () => {
  const files = starter();
  const model = getModel(files);
  const select = (item: AgentTarget) => suggestion(item, model, files);
  for (const slot of ["card", "editor", "header"] as const) {
    const path = components[slot].path;
    assert.ok(editable(path) && Object.hasOwn(files, path));
    const { brief } = select({ kind: "design", slot })!;
    assert.ok(document(brief, "rq_" + "1".repeat(32)).includes(path));
  }
  assert.ok(select({ kind: "model", table: "tasks", field: "dueDate" }));
  assert.ok(select({ kind: "file", path: cardPath }));
  assert.equal(select({ kind: "file", path: "dab/ui/src/screens/Unknown.tsx" }), undefined);
  assert.equal(select({ kind: "model", table: "tasks", field: "privateText" }), undefined);
  assert.equal(select({ kind: "model", table: "members", field: "memberId" }), undefined);
  assert.equal(select({ kind: "file", path: "dab/ui/src/screens/Verify.tsx" }), undefined);
  assert.equal(select({ kind: "api", endpoint: "__proto__" } as unknown as AgentTarget), undefined);
  const failure = select({ kind: "repair", path: "private path", line: Number.NaN })!;
  assert.doesNotMatch(JSON.stringify(failure), /private path|NaN|line /);
});

test("a type repair suggestion carries only a current editable file, a real location and an error number", () => {
  const files = { ...starter() };
  const model = getModel(files);
  files[cardPath] = "// SecretOne\r\n// SecretTwo\u2028// SecretThree\u2029// SecretFour";
  const target = {
    kind: "type-error" as const,
    path: cardPath,
    line: 4,
    code: 2339,
    message: "Secret source text",
  };
  const select = (item: AgentTarget) => suggestion(item, model, files);
  const { brief } = select(target)!;
  assert.ok(brief.goal.includes("TS2339 in " + cardPath + " near line 4"));
  assert.doesNotMatch(document(brief, "rq_" + "e".repeat(32)), /Secret/);
  for (const path of [
    "model/app.json",
    "dab/ui/src/theme.css",
    "dab/ui/src/screens/Verify.tsx",
    "dab/ui/src/screens/Unknown.tsx",
    "tests/agent-loans.test.ts",
    "__proto__",
    "dab/ui/src/../" + cardPath,
  ])
    assert.equal(select({ ...target, path, line: 1 }), undefined);
  for (const code of [0, -1, 2.9, NaN, Infinity, 100000])
    assert.equal(select({ ...target, code }), undefined);
  for (const line of [0, -1, 2.9, NaN, Infinity, 5, 999999])
    assert.equal(select({ ...target, line }), undefined);
});
