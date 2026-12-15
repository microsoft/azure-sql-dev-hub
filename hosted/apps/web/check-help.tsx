import { useState } from "react";
import { config } from "../config.ts";
import { ensure } from "../../packages/azure/arm.ts";
import { type Environment } from "./journal.ts";
import { useRemote } from "./remote.tsx";
import { CopyAction } from "./copy.tsx";
import { note } from "./diagnostics.ts";
import { type CheckIssue, checkIssues } from "./check-issue.ts";

// The workspace never receives a visitor's sign-in response or app data.
// Treat reports as local observations about this one confirmed release.
export function CheckHelp({ current, reset }: { current: Environment; reset: () => void }) {
  const { busy, run } = useRemote();
  const { visitor, release } = current;
  const [open, setOpen] = useState(!!visitor);
  const [issue, select] = useState<CheckIssue>(visitor?.issue || "consent");
  const update = async () => {
    reset();
    await run("review", async (book) => {
      const environment = book.current().environment;
      ensure(environment && environment.release.receipt.operationId === release.receipt.operationId, "stale");
      await book.commit({
        environment: {
          ...environment,
          manualAt: undefined,
          visitor: { issue, reportedAt: new Date().toISOString() },
        },
      });
      note(
        "visitorCheck",
        config.simulation
          ? "simulated"
          : ["consent", "access", "allowance"].includes(issue)
            ? "blocked"
            : "fail",
        checkIssues[issue].cause,
      );
    });
  };
  const site = config.simulation ? "https://app.example.invalid" : release.evidence.origin;
  const request =
    (config.simulation ? "Example only. " : "") +
    "Please review the sign-in consent request for my Azure App Service Builder test app at " +
    site +
    ". Microsoft Entra requires administrator approval. Please verify the publisher, application and requested permissions against our policy and tell me whether I can sign in. I can supply the time and request ID from the approval screen privately if needed.";
  return (
    <div className="stack small">
      <button className="link" aria-expanded={open} aria-controls="check-help" onClick={() => setOpen(!open)}>
        {open ? "Hide check help" : "Trouble checking the app?"}
      </button>
      <section id="check-help" hidden={!open}>
        {open && (
          <div className="stack small panel">
            <h3>Check the signed-in app</h3>
            <p>
              The deployment was confirmed. You can record a problem on this device and retry the check
              without deploying again.
            </p>
            <label>
              What happened?
              <select value={issue} onChange={(e) => select(e.target.value as CheckIssue)} disabled={!!busy}>
                {Object.entries(checkIssues).map(([id, item]) => (
                  <option key={id} value={id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <p>{checkIssues[issue].advice}</p>
            {issue === "consent" && (
              <div className="stack small">
                <strong>Request for your administrator</strong>
                <p className="wrap">{request}</p>
                <p>Review the app address before sharing privately. Nothing is sent from here.</p>
                <div className="line">
                  <CopyAction text={request} label="Copy request" />
                </div>
              </div>
            )}
            {visitor?.issue === issue ? (
              <p className="warning" role="status">
                {config.simulation ? "Simulated issue" : "Reported by you"} · {checkIssues[issue].label} ·{" "}
                {new Date(visitor.reportedAt).toLocaleString()}. Record a successful check to clear this
                report.
              </p>
            ) : (
              <>
                {current.manualAt && (
                  <p className="warning">
                    Recording this problem replaces the previous confirmation on this device.
                  </p>
                )}
                <button disabled={!!busy} onClick={() => void update()}>
                  Record problem on this device
                </button>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
