import { checkSteps, matchedRun, type Run } from "./actions.ts";
import { identifier, list, operatorOf, requireThat, sameOwner, selectedOwner } from "./api.ts";
import type { Connection, Revision } from "./repository.ts";

export const deploySteps = {
  review: "Check the managed profile and show the exact approval digest",
  deploy: "Check approval, bind identity and publish the test app",
  record: "Commit the validated receipt on the separate release branch",
};
export type JobKey = "verify" | keyof typeof deploySteps;
type Row = Record<string, unknown>;
type State = "waiting" | "running" | "passed" | "failed" | "cancelled" | "skipped" | "unreported";
export interface Observation {
  state: State;
  durationMs?: number;
}
export interface JobView extends Observation {
  job: JobKey;
  id: string;
  steps: (Observation & { name: string })[];
}
const order: JobKey[] = ["verify", "review", "deploy", "record"];
function keyOf(name: unknown, kind: Run["kind"]): JobKey {
  if (kind === "verify") {
    requireThat(name === "verify", "stale");
    return "verify";
  }
  const match = order.find((key) => key !== "verify" && (name === key || name === "deliver / " + key));
  requireThat(match, "stale");
  return match;
}

function timestamp(raw: unknown) {
  if (
    typeof raw !== "string" ||
    !/^(?:20\d\d)-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(raw)
  )
    return NaN;
  return Date.parse(raw);
}

function observation(record: Row | undefined): Observation {
  if (!record) return { state: "unreported" };
  const { status, conclusion } = record;
  if (status === "completed") {
    const state: State =
      conclusion === "success"
        ? "passed"
        : conclusion === "cancelled"
          ? "cancelled"
          : conclusion === "skipped"
            ? "skipped"
            : conclusion === "failure" ||
                conclusion === "timed_out" ||
                conclusion === "action_required" ||
                conclusion === "startup_failure"
              ? "failed"
              : "unreported";
    const elapsed = timestamp(record.completed_at) - timestamp(record.started_at);
    return { state, ...(elapsed >= 0 && elapsed <= 3600000 ? { durationMs: elapsed } : {}) };
  }
  if (conclusion !== null && conclusion !== undefined) return { state: "unreported" };
  if (status === "in_progress") return { state: "running" };
  return {
    state:
      typeof status === "string" && ["queued", "pending", "requested", "waiting"].includes(status)
        ? "waiting"
        : "unreported",
  };
}

// Advisory and deliberately independent of the check and release records.
// Keep only known labels, statuses and bounded elapsed times, never provider
// messages, arbitrary step names, logs or provider-supplied link targets.
export async function jobProgress(connection: Connection, saved: Revision, run: Run, signal?: AbortSignal) {
  const { owner, installation, api } = connection;
  requireThat(
    (installation.actions || installation.actionsRead) &&
      selectedOwner(installation, saved.repo) &&
      sameOwner(owner, operatorOf(saved.repo)),
    "access",
  );
  requireThat(run.id && (run.kind === "deploy" || run.kind === "verify"), "stale");
  const first = await matchedRun(connection, saved, run, signal);
  requireThat(first.attempt === run.attempt, "stale");
  const result = await api.get(first.route + "/attempts/" + first.attempt + "/jobs?per_page=100", signal);
  const observedAt = new Date().toISOString();
  const records = list(result.jobs, run.kind === "verify" ? 1 : 3);
  requireThat(records.length === result.total_count, "stale");
  const jobs: JobView[] = [];
  for (const record of records) {
    const id = identifier(record.id);
    const job = keyOf(record.name, run.kind);
    requireThat(
      identifier(record.run_id) === first.id &&
        record.run_attempt === first.attempt &&
        record.head_sha === run.revision &&
        !jobs.some((j) => j.job === job || j.id === id),
      "stale",
    );
    const steps = record.steps == null ? [] : list(record.steps);
    const labels = job === "verify" ? checkSteps : [deploySteps[job]];
    jobs.push({
      job,
      id,
      ...observation(record),
      steps: labels.map((name) => {
        const matching = steps.filter((step) => step.name === name);
        requireThat(matching.length <= 1, "stale");
        return { name, ...observation(matching[0]) };
      }),
    });
  }
  const last = await matchedRun(connection, saved, run, signal);
  requireThat(last.id === first.id && last.attempt === first.attempt, "stale");
  return { observedAt, jobs: jobs.sort((a, b) => order.indexOf(a.job) - order.indexOf(b.job)) };
}
