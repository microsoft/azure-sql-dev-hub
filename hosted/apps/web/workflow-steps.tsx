import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { config } from "../config.ts";
import { runUrl, type Run } from "../../packages/github/actions.ts";
import { jobProgress, type JobKey, type Observation } from "../../packages/github/job-progress.ts";
import type { Revision } from "../../packages/github/repository.ts";
import { useRemote } from "./remote.tsx";

const titles: Record<JobKey, string> = {
  verify: "Verification",
  review: "Review plan",
  deploy: "Publish test app",
  record: "Record release",
};
const labels: Record<Observation["state"], string> = {
  waiting: "Waiting",
  running: "Running",
  passed: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
  skipped: "Skipped",
  unreported: "Not reported",
};
function status({ state, durationMs }: Observation) {
  if (durationMs === undefined) return labels[state];
  const seconds = Math.floor(durationMs / 1000);
  const duration =
    seconds === 0
      ? "<1 s"
      : seconds < 60
        ? seconds + " s"
        : Math.floor(seconds / 60) + " min " + (seconds % 60) + " s";
  return labels[state] + " · " + duration;
}
type Snapshot = Awaited<ReturnType<typeof jobProgress>>;
export function WorkflowSteps({ saved, workflow }: { saved: Revision; workflow: Run }) {
  const { connection, run, busy } = useRemote();
  const [data, setData] = useState<Snapshot>();
  useEffect(() => setData(undefined), [connection?.api, connection?.installation.id]);
  if (
    !workflow.id ||
    !connection ||
    (!connection.installation.actions && !connection.installation.actionsRead)
  )
    return null;
  const inspect = () => {
    setData(undefined);
    void run("workflowSteps", async (_, signal) => {
      setData(await jobProgress(connection, saved, workflow, signal));
    });
  };
  return (
    <div className="stack small">
      <div className="line">
        <button className="link" disabled={!!busy} onClick={inspect}>
          {busy === "workflowSteps" ? "Checking steps…" : data ? "Refresh steps" : "Inspect workflow steps"}
        </button>
        {data && (
          <button className="link" onClick={() => setData(undefined)}>
            Hide steps
          </button>
        )}
      </div>
      {data && (
        <section className="stack small inset" aria-label="Workflow steps">
          <p role="status">
            {config.simulation ? "Simulated steps" : "Workflow steps"} · Attempt {workflow.attempt} ·{" "}
            {new Date(data.observedAt).toLocaleTimeString()}
          </p>
          {!data.jobs.length && <p>GitHub has not reported any jobs for this attempt yet.</p>}
          {data.jobs.map((job) => (
            <div key={job.id} className="stack small">
              <div className="line">
                <strong>
                  {titles[job.job]} · {status(job)}
                </strong>
                {!config.simulation && (
                  <a href={runUrl(saved.repo, workflow) + "/job/" + job.id} target="_blank" rel="noreferrer">
                    Open job <ExternalLink />
                  </a>
                )}
              </div>
              <ol className="workflow-steps">
                {job.steps.map((step) => (
                  <li key={step.name}>
                    <div className="step-label">
                      <span>{step.name}</span>
                      <strong data-step={step.state}>{status(step)}</strong>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ))}
          <p className="caption">
            Snapshot of known steps. Missing steps can appear later.{" "}
            {workflow.kind === "verify"
              ? "A job may skip a step. Use Refresh checks to confirm the revision."
              : "Use Check deployment to confirm the release and access removal."}
          </p>
        </section>
      )}
    </div>
  );
}
