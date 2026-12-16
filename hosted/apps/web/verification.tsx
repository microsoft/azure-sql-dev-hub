import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { active, dispatch, refreshRun, runUrl, type Run } from "../../packages/github/actions.ts";
import { type Connection, type Revision } from "../../packages/github/repository.ts";
import { type Files } from "../../packages/contracts/index.ts";
import { useRemote } from "./remote.tsx";
import { useWorkspace } from "./workspace.tsx";
import { type Journal } from "./journal.ts";
import { available } from "../../packages/checks/controls.ts";
import { config } from "../config.ts";
import { WorkflowSteps } from "./workflow-steps.tsx";
import { jobResult } from "./diagnostics.ts";

export const labels: Record<Run["result"], string> = {
  queued: "Waiting for a runner",
  running: "Building and testing",
  waiting: "Waiting for approval",
  unconfirmed: "Start unconfirmed",
  passed: "Checks passed",
  failed: "Checks failed or incomplete",
  cancelled: "Cancelled",
};
export function Terms({ checked, set }: { checked: boolean; set: (v: boolean) => void }) {
  return (
    <div className="vertical">
      <label className="check">
        <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} />
        <span>
          {config.simulation
            ? "Simulate accepting SQL Server terms and approving Actions minutes. No compute will start."
            : "I agree to the SQL Server container license terms and authorize a verification run using my GitHub Actions minutes."}
        </span>
      </label>
      <a href="https://go.microsoft.com/fwlink/?LinkId=746388" target="_blank" rel="noreferrer">
        Read the license terms <ExternalLink />
      </a>
    </div>
  );
}
export async function beginCheck(connection: Connection, book: Journal, base: Files, saved: Revision) {
  const previous = book.current().check;
  if (previous && active(previous)) return;
  await available(config, "verify");
  await dispatch(connection, base, saved, (check) => book.commit({ check }));
}
export function Verification({ saved, onNext }: { saved: Revision; onNext: () => void }) {
  const { base } = useWorkspace();
  const { project, connection, busy, error, run } = useRemote();
  const [terms, setTerms] = useState(false);
  const check = project.check;
  const [allowClear, confirmClear] = useState(false);
  async function refresh() {
    if (!connection || !check) return;
    await run("recover", async (book) => {
      const next = await refreshRun(connection, saved, check);
      const proposal = book.current().lastProposal;
      const related = proposal && proposal.mergedSha === next.revision;
      await book.commit({
        check: next,
        ...(related
          ? {
              lastProposal: {
                ...proposal,
                ...(next.id ? { runs: Array.from(new Set([...proposal.runs, next.id])).slice(-100) } : {}),
                verifiedSha: next.result === "passed" ? next.revision : undefined,
              },
            }
          : {}),
      });
      jobResult(check, next);
    });
  }
  useEffect(() => {
    if (!connection || !check || !active(check) || busy || error || !check.id) return;
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === "visible" && navigator.onLine) void refresh();
      },
      config.simulation ? 700 : check.result === "queued" ? 5500 : 12000,
    );
    return () => clearInterval(timer);
  }, [check, connection, busy, error]);
  const authorized = connection?.installation.actions;
  return (
    <section className="panel stack small">
      <h3>
        {check
          ? (config.simulation ? "Simulated Actions · " : "Actions · ") + labels[check.result]
          : "Verify this revision"}
      </h3>
      {!check && (
        <p>
          Run a read-only build and test this commit against a disposable SQL Server database. You can also
          keep the repository and stop here.
        </p>
      )}
      {check && (
        <>
          {check.id && (
            <p>
              Run {check.id} · Attempt {check.attempt} · {new Date(check.observedAt).toLocaleTimeString()}
            </p>
          )}
          {check.id && !config.simulation && (
            <a href={runUrl(saved.repo, check)} target="_blank" rel="noreferrer">
              Open Actions run <ExternalLink />
            </a>
          )}
          {active(check) && (
            <p>
              {check.id
                ? "You can close this tab. Reconnect to check the result."
                : "Look for the matching run before retrying. No second run will start here."}
            </p>
          )}
          <button
            disabled={!!busy || !authorized || (!check.id && !active(check))}
            onClick={() => void refresh()}
          >
            Refresh checks
          </button>
          <WorkflowSteps key={check.id + "-" + check.attempt} workflow={check} saved={saved} />
          {check.result === "unconfirmed" && (
            <div className="stack small">
              <p>
                Match the run named <code>Verify {check.operation}</code> in GitHub Actions.
              </p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={allowClear}
                  onChange={(e) => confirmClear(e.target.checked)}
                />
                I checked GitHub. No matching run exists.
              </label>
              <button
                disabled={!!busy || !authorized || !allowClear}
                onClick={() => void run("recover", (book) => book.commit({ check: undefined }))}
              >
                Dismiss unconfirmed request
              </button>
            </div>
          )}
        </>
      )}
      {!authorized && connection && <p>Enable Actions access for this app to verify from the workspace.</p>}
      {(!check || (!active(check) && check.result !== "passed")) && authorized && (
        <>
          <Terms checked={terms} set={setTerms} />
          <button
            className="primary"
            disabled={!terms || !!busy}
            onClick={() => {
              setTerms(false);
              void run("verify", (book) => beginCheck(connection, book, base, saved));
            }}
          >
            {config.simulation ? "Simulate verification" : "Run verification"}
          </button>
        </>
      )}
      {check?.result === "passed" && (
        <button className="primary" disabled={!!busy || !authorized} onClick={onNext}>
          Continue to Azure
        </button>
      )}
    </section>
  );
}
