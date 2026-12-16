import { test } from "node:test";
import assert from "node:assert/strict";
import { isMetric, type Metric, type Action, type Cause, type Result } from "../packages/checks/events.ts";
import { guidance, attention, outcomes, areas, steps } from "../packages/checks/guidance.ts";

function event(action: Action, cause: Cause, result: Result = "fail"): Metric {
  return { action, cause, result, v: 1, durationMs: 20, build: "local" };
}

test("summaries cover the diagnostic vocabulary without treating a pause, retry or simulation as a live result", () => {
  for (const action of Object.keys(steps) as Action[]) {
    const [group, label] = steps[action];
    assert.ok(areas[group] && label);
    for (const result of Object.keys(outcomes) as Result[]) {
      const record = event(action, "none", result);
      assert.ok(isMetric(record));
      assert.equal(attention(record), ["fail", "conflict", "blocked"].includes(result));
      if (attention(record)) assert.ok(guidance(record));
    }
  }
  assert.match(guidance(event("sql", "none", "manual"))!, /owner report/);
  assert.match(guidance(event("activeRelease", "none", "simulated"))!, /demo/);
  assert.match(guidance(event("taskHandoff", "none", "pass"))!, /does not start/);
});
test("uncertain writes require reconciliation and distinct type checks have different next steps", () => {
  for (const action of ["save", "taskSubmitted", "deploy", "remove"] as const) {
    assert.match(guidance(event(action, "partial"))!, /existing request/);
  }
  assert.match(guidance(event("typeCheck", "validation"))!, /Open Code/);
  assert.match(guidance(event("proposalTypeCheck", "validation"))!, /saved base/);
  assert.match(guidance(event("previewBackup", "quota"))!, /download/);
  assert.match(guidance(event("cleanup", "grants"))!, /grants/);
  assert.match(guidance(event("save", "stale", "conflict"))!, /Compare/);
  const record = { ...event("auth", "network"), build: "private-value", message: "private-value" };
  assert.doesNotMatch(guidance(record)!, /private-value/);
});
