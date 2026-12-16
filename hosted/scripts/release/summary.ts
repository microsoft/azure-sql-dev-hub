import { appendFileSync } from "node:fs";
import { phases } from "../../packages/azure/release.ts";
import type { PhaseTime } from "../../packages/azure/phase-times.ts";

// Generate the private job summary exclusively from the internal clock.
// Do not add request IDs, provider messages, inputs or revision labels here.
export function phaseSummary(records: readonly PhaseTime[]) {
  const rows = records
    .filter(
      ({ phase, result, durationMs }) =>
        phases.includes(phase) &&
        (result === "pass" || result === "fail") &&
        Number.isInteger(durationMs) &&
        durationMs >= 0 &&
        durationMs <= 3600000,
    )
    .slice(0, phases.length);
  if (!rows.length) return "";
  return [
    "## SQL test deployment timings",
    "",
    "| Phase | Outcome | Elapsed (ms) |",
    "| --- | --- | ---: |",
    ...rows.map((row) => "| " + row.phase + " | " + row.result + " | " + row.durationMs + " |"),
    "",
    "Build includes Builder configuration, upload or rollback, activation and status checks. Check the separate record job and verify the live app in the workspace.",
    "",
  ].join("\n");
}
export function writeTimes(path: string | undefined, records: readonly PhaseTime[]) {
  if (!path || !records.length) return;
  try {
    appendFileSync(path, phaseSummary(records));
  } catch {
    console.log("SQL app timings unavailable in the job summary");
  }
}
