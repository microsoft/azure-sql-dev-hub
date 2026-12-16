import { useEffect, useRef, useState } from "react";
import { ExternalLink, Download, CheckCircle2 } from "lucide-react";
import { config } from "../config.ts";
import { type Environment } from "./journal.ts";
import { download, note } from "./diagnostics.ts";
import { ProviderMessage } from "./github.tsx";
import { useRemote } from "./remote.tsx";
import { useWorkspace } from "./workspace.tsx";
import { ReviewEvent } from "./review-event.tsx";
import { reviewDate } from "./review-date.ts";
import { ensure } from "../../packages/azure/arm.ts";
import { Detail } from "./azure.tsx";
import { CheckHelp } from "./check-help.tsx";
import { checkIssues } from "./check-issue.ts";

export function DownloadReceipt({ environment }: { environment: Environment }) {
  function exportReceipt() {
    download(
      new Blob([JSON.stringify(environment.release.receipt, null, 2) + "\n"], { type: "application/json" }),
      "receipt.json",
    );
    note("export", config.simulation ? "simulated" : "pass");
  }
  return (
    <button onClick={exportReceipt}>
      <Download />
      Download receipt
    </button>
  );
}
// Mount only with a live observation from a connected Azure session.
// Never turn a URL loaded from IndexedDB or a GitHub file into an app link.
export function Receipt({ observed }: { observed: Environment }) {
  const { project, azure, run, busy } = useRemote();
  const { environment } = project;
  const { show, navigate } = useWorkspace();
  const [checked, setChecked] = useState(false);
  const [expired, setExpired] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.closest("dialog")?.scrollTo(0, 0);
    heading.current?.closest(".publish-flow")?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(observed.confirmedAt) + 300000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [observed]);
  const { release } = observed;
  const { receipt, plan } = release;
  const current = environment?.release.receipt.operationId === receipt.operationId ? environment : undefined;
  const verified = current?.manualAt;
  const report = current?.visitor;
  const enabled =
    !!current &&
    !expired &&
    !!azure &&
    azure.member.owner === plan.owner &&
    azure.member.tenant === plan.tenant;
  function confirm() {
    if (!enabled || (!config.simulation && !checked)) return;
    void run("sql", async (book) => {
      const current = book.current().environment;
      ensure(current && current.release.receipt.operationId === receipt.operationId, "stale");
      await book.commit({
        environment: { ...current, visitor: undefined, manualAt: new Date().toISOString() },
      });
      note("visitorCheck", config.simulation ? "simulated" : "manual");
    });
  }
  return (
    <div className="publish-layout">
      <section className="stack">
        <h2 ref={heading} tabIndex={-1}>
          {config.simulation
            ? "Deployment rehearsal complete"
            : verified
              ? "App check recorded"
              : "Check it from inside the app"}
        </h2>
        <div className="source-confirmed line">
          <CheckCircle2 />
          <div>
            <strong>{config.simulation ? "Simulated deployment" : "Deployment confirmed"}</strong> ·{" "}
            {receipt.sha.slice(0, 10)}
            <p>Release recorded. Temporary role and trust removed.</p>
          </div>
        </div>
        <dl className="release-details">
          <Detail title="App version">{receipt.activeAppVersionId}</Detail>
          <Detail title="Deployment">{receipt.activeDeploymentId}</Detail>
          <Detail title="Sign-in">
            Owner only.{" "}
            {config.simulation
              ? "Anonymous denial simulated."
              : "The release job confirmed anonymous requests were refused."}
          </Detail>
          <Detail title="Read, save and reload">
            {verified
              ? (config.simulation ? "Simulated check" : "Confirmed by you") +
                " · " +
                new Date(verified).toLocaleString()
              : report
                ? checkIssues[report.issue].label
                : "Waiting for you"}
          </Detail>
        </dl>
        <ProviderMessage />
        {!enabled ? (
          <p className="warning">
            Check the deployment in Manage resources to refresh the active version and app address.
          </p>
        ) : config.simulation ? (
          <div className="stack small">
            <p>
              No app was hosted and no data reached Azure SQL.{" "}
              {verified
                ? "The local record is marked as simulated."
                : "Try recording a simulated read, write, reload and cleanup."}
            </p>
            {!verified && (
              <button className="primary" disabled={!!busy} onClick={confirm}>
                Simulate app check
              </button>
            )}
          </div>
        ) : (
          <>
            <p>
              Open a separate tab, sign in and check that the revision starts with{" "}
              <code>{receipt.sha.slice(0, 10)}</code>. Choose <strong>Run the check</strong>. It writes,
              reloads and removes a marked test row. A read can take up to 90 seconds while SQL wakes up.
            </p>
            <a target="_blank" rel="noreferrer" href={release.evidence.origin + "/verify/"}>
              Open test app check <ExternalLink />
            </a>
            {!verified && (
              <>
                <label className="check">
                  <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I
                  saw the read, save, reload and cleanup succeed in this version of my app.
                </label>
                <button className="primary" disabled={!checked || !!busy} onClick={confirm}>
                  Record my confirmation
                </button>
              </>
            )}
          </>
        )}
        {enabled && current && <CheckHelp current={current} reset={() => setChecked(false)} />}
        <div className="line">
          <button
            className={verified ? "primary" : ""}
            onClick={() => {
              show(null);
              navigate("project");
            }}
          >
            Open project
          </button>
          <DownloadReceipt environment={observed} />
        </div>
      </section>
      <aside className="steps-info stack small">
        <h3>Resource review</h3>
        <ReviewEvent date={reviewDate(project, plan)} />
        <p>
          Resources stay in your subscription until you remove them. Review usage and costs even if the app is
          stopped.
        </p>
        <h3>What this proves</h3>
        <p>
          The workspace checks the release receipt against resource IDs and the active version. It can’t see
          your signed-in app. Your confirmation stays on this device.
        </p>
        <p>
          Keep the version receipt with your private project. It includes identifiers for GitHub and Builder.
        </p>
      </aside>
    </div>
  );
}
