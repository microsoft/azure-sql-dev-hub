import { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { getModel } from "../../packages/compiler/model.ts";
import { recent } from "../../packages/azure/history.ts";
import { reviewDays } from "../../packages/azure/inventory.ts";
import { config } from "../config.ts";
import { milestone } from "./diagnostics.ts";
import { useWorkspace } from "./workspace.tsx";
import { useRemote } from "./remote.tsx";
import { ProviderMessage } from "./github.tsx";
import { Region, Detail, Resources } from "./azure.tsx";
import type { ReviewedTarget } from "./azure-target.ts";
import { launch } from "./release-actions.ts";

export function ReleaseReview({ choice, back }: { choice: ReviewedTarget; back: () => void }) {
  const { base, show } = useWorkspace();
  const {
    azure,
    connection,
    project: { saved, lastProposal },
    busy,
    run,
  } = useRemote();
  const { target, checkedAt } = choice.discovery;
  const [cost, setCost] = useState(false);
  const [test, setTest] = useState(false);
  const [undo, setUndo] = useState(false);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (choice.policy && saved) milestone("azureReview");
    const timer = setTimeout(() => setExpired(true), Math.max(0, checkedAt + 300000 - Date.now()));
    return () => clearTimeout(timer);
  }, [checkedAt]);
  if (!saved || !choice.policy) return <button onClick={back}>Back to subscription</button>;
  const { current, rollback } = recent(choice.ledger);
  const previous = rollback?.receipt.sha.slice(0, 10);
  const added = current ? getModel(saved.files).fields.length - current.evidence.columnCount : 0;
  const databaseChange = !current || (!undo && added > 0);
  const action = undo
    ? "Restore previous app"
    : !current
      ? "Deploy test app"
      : databaseChange
        ? "Apply migration and deploy"
        : "Deploy update";
  const disabled = !!busy || !test || !cost || !azure || !connection || expired;
  function publish() {
    if (disabled || !azure || !connection) return;
    void run(undo ? "rollback" : "deploy", async (book) => {
      await launch(
        book,
        { base, azure, connection },
        choice,
        {
          allowCosts: cost,
          syntheticOnly: test,
          allowAzureServices: choice.allowAzureServices,
          allowCrossRegion: choice.allowCrossRegion,
        },
        undo,
      );
    });
  }
  return (
    <div className="publish-layout">
      <section className="stack">
        <div className="source-confirmed line">
          <CheckCircle2 />
          <div>
            <strong>{config.simulation ? "Simulated checks passed" : "Checks passed"}</strong> ·{" "}
            {saved.repo.owner.login}/{saved.repo.name} · {saved.repo.branch}
            <p>
              Verified commit <code>{saved.head.slice(0, 10)}</code> · Run {choice.checked.id} · Attempt{" "}
              {choice.checked.attempt}
              {lastProposal?.mergedSha === saved.head && " · Merged PR #" + lastProposal.number}
            </p>
          </div>
        </div>
        {current && (
          <div className="stack small">
            <h3>Current test app · {current.receipt.sha.slice(0, 10)}</h3>
            {rollback && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={undo}
                  onChange={(e) => {
                    setUndo(e.target.checked);
                    setCost(false);
                    setTest(false);
                  }}
                />
                Restore the previous app version from {previous}. Keep the database, newer columns and
                repository unchanged.
              </label>
            )}
          </div>
        )}
        <dl className="release-details">
          <Detail title="Test app">
            {undo
              ? "Activate version " + rollback?.receipt.activeAppVersionId
              : "Build " + saved.head.slice(0, 10)}{" "}
            in App Service Builder, West US 2. Only your Microsoft Entra account can sign in.
          </Detail>
          <Detail title="Database">
            Azure SQL · <Region code={target.sqlRegion} />.{" "}
            {!current
              ? "Create a database with synthetic rows."
              : undo
                ? "Keep the latest schema and all rows."
                : databaseChange
                  ? "Add " +
                    added +
                    " nullable field" +
                    (added === 1 ? "" : "s") +
                    " and preserve existing data."
                  : "Use the existing database without a schema change."}{" "}
            SQL compute pauses at the free limit.
          </Detail>
          <Detail title="Access">
            Allow a dedicated identity for one Actions run on this resource group.{" "}
            {databaseChange
              ? "It temporarily administers SQL for setup, then restores you as administrator."
              : "This release has no SQL setup rights."}{" "}
            The app uses a separate identity.
          </Detail>
          <Detail title="Network">
            Public SQL endpoint. You accepted access from Azure services in all tenants.
            {choice.allowCrossRegion && " You also accepted cross-region traffic."}
          </Detail>
        </dl>
        <label className="check">
          <input type="checkbox" checked={test} onChange={(e) => setTest(e.target.checked)} />
          <span>
            I reviewed the code, identity and target. I’ll use only synthetic data in this test app. Signed-in
            code can read and change that data.
          </span>
        </label>
        <label className="check">
          <input type="checkbox" checked={cost} onChange={(e) => setCost(e.target.checked)} />
          <span>
            {config.simulation
              ? "Simulate cost approval."
              : "I authorize this use of Azure and GitHub Actions."}{" "}
            Builder is in preview. SQL has a monthly allowance. Actions, network traffic and other resources
            may incur charges.
          </span>
        </label>
        <ProviderMessage />
        {(!connection || !azure || expired) && (
          <p className="warning" role="status">
            Return to the previous step and check your accounts and subscription again.
          </p>
        )}
        <div className="line">
          <button disabled={!!busy} onClick={back}>
            Back to subscription
          </button>
          <button disabled={disabled} className="primary push" onClick={publish}>
            {action}
          </button>
        </div>
        <button className="link" disabled={!!busy} onClick={() => show(null)}>
          Stop here and keep the GitHub project
        </button>
      </section>
      <aside className="steps-info stack small">
        <h3>
          <bdi>{choice.label}</bdi>
        </h3>
        <p className="caption">{target.subscription}</p>
        <Resources target={target} />
        <details>
          <summary>Owner and review details</summary>
          <p>Directory · {target.tenant}</p>
          <p>Owner · {target.owner}</p>
          <p>Deploying user · GitHub ID {choice.policy.githubActorId}</p>
          <p>Reviewer · GitHub ID {choice.policy.reviewerId}</p>
          <p>
            Workspace snapshot · <code>{saved.digest}</code>
          </p>
          <p>
            Release workflow · <code>{choice.policy.workflow}</code>
          </p>
        </details>
        <h3>After you continue</h3>
        <p>
          The private release branch records your resource and identity IDs. A separate reviewer must approve
          this plan within 30 minutes.
        </p>
        <p>
          Keep this tab open until access is ready. Return to confirm removal of the temporary role and trust.
          {current ? (
            "This doesn’t extend the resource group’s review date."
          ) : (
            <>Review remaining resources within {reviewDays} days.</>
          )}
        </p>
      </aside>
    </div>
  );
}
