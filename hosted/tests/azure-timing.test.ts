import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { phases } from "../packages/azure/release.ts";
import { withPhaseTimes, type PhaseTime } from "../packages/azure/phase-times.ts";
import { phaseSummary, writeTimes } from "../scripts/release/summary.ts";
import { temp } from "./temp.ts";

test("release phases measure work separately from each transition and close the receipt once", async () => {
  let clock = 5;
  const rows: PhaseTime[] = [];
  const done = await withPhaseTimes(
    async (progress) => {
      for (const phase of phases) {
        await progress(phase);
        clock += phase === "build" ? 60000 : 241.3;
      }
      return "real result";
    },
    async () => {
      clock += 370;
    },
    (timing) => {
      rows.push(timing);
      clock += 600;
    },
    () => clock,
  );
  assert.equal(done, "real result");
  assert.deepEqual(
    rows,
    phases.map((phase) => ({ phase, result: "pass", durationMs: phase === "build" ? 60000 : 241 })),
  );
  const { root, dispose } = temp();
  try {
    const file = join(root, "job.md");
    writeTimes(file, rows);
    assert.equal(readFileSync(file, "utf8"), phaseSummary(rows));
    assert.match(phaseSummary(rows), /\| build \| pass \| 60000 \|/);
  } finally {
    dispose();
  }
});

test("interruption reports only the failed phase and earlier completed work", async () => {
  const failure = Error("private-provider-body");
  const rows: PhaseTime[] = [];
  let clock = 0;
  await assert.rejects(
    withPhaseTimes(
      async (progress) => {
        await progress("approval");
        clock += 15;
        await progress("resources");
        clock += 50;
        throw failure;
      },
      async () => {},
      (value) => rows.push(value),
      () => clock,
    ),
    (error) => error === failure,
  );
  assert.deepEqual(rows, [
    { phase: "approval", result: "pass", durationMs: 15 },
    { phase: "resources", result: "fail", durationMs: 50 },
  ]);
  assert.doesNotMatch(phaseSummary(rows), /private-provider-body|database \||receipt \|/);
  assert.equal(phaseSummary([]), "");
  const invalid = [
    { phase: ":::private", durationMs: 1, result: "pass" },
    { phase: "build", result: "private", durationMs: 1 },
    { phase: "receipt", durationMs: "private", result: "pass" },
    { phase: "approval", durationMs: 3600001, result: "pass" },
  ] as unknown as PhaseTime[];
  assert.equal(phaseSummary(invalid), "");
});

test("resume without work has no artificial timing, and a diagnostic error cannot change a job result", async () => {
  const rows: PhaseTime[] = [];
  const none = async () => {};
  assert.equal(
    await withPhaseTimes(
      async () => 7,
      none,
      (x) => rows.push(x),
    ),
    7,
  );
  assert.equal(rows.length, 0);
  assert.equal(
    await withPhaseTimes(
      async (progress) => {
        await progress("receipt");
        return true;
      },
      none,
      () => {
        throw Error("offline");
      },
    ),
    true,
  );
  let clock = 0;
  await withPhaseTimes(
    async (progress) => {
      await progress("build");
      clock += 7_000_000;
    },
    none,
    (x) => rows.push(x),
    () => clock,
  );
  assert.deepEqual(rows, [{ phase: "build", result: "pass", durationMs: 3600000 }]);
});
