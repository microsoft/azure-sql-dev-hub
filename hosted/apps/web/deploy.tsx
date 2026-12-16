import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { active, runUrl } from "../../packages/github/actions.ts";
import { operatorOf, selectedOwner, sameOwner } from "../../packages/github/api.ts";
import { portal } from "../../packages/azure/inventory.ts";
import { historyUrl } from "../../packages/azure/history.ts";
import { type Operation } from "../../packages/azure/operation.ts";
import { phases } from "../../packages/azure/release.ts";
import { approvalText, dispatchInputs, workflowPin } from "../../packages/azure/workflow.ts";
import { useRemote } from "./remote.tsx";
import { useWorkspace } from "./workspace.tsx";
import { config } from "../config.ts";
import { Account, ProviderMessage } from "./github.tsx";
import { AzureAccount } from "./azure-account.tsx";
import { act, type Command } from "./release-actions.ts";
import type { Environment } from "./journal.ts";
import { WorkflowSteps } from "./workflow-steps.tsx";
import "./deploy.css";

const descriptions = {
  approval: ["Independent approval", "The reviewer must confirm the exact release record."],
  resources: ["Azure resources", "Check the group, SQL server, database and app shell."],
  authentication: ["Owner sign-in", "Require sign-in before activating code."],
  database: ["Database access", "Check the separate runtime identity and database grants."],
  build: ["App version", "Match the active Builder deployment to the approved version."],
  probe: ["Anonymous access", "Require an unauthenticated API request to be refused."],
  receipt: ["Release record", "Compare the active app and resource IDs with the receipt."],
};

function Progress({ op }: { op: Operation }) {
  const { plan, run, setup, phase } = op;
  const failed = run?.result === "failed" || run?.result === "cancelled";
  const rows = [
    ["Checks passed", "Commit " + plan.sha.slice(0, 10) + " · Run " + plan.verifyRunId, true],
    ["Deployment identity", "Dedicated to " + plan.group, !!setup.access],
    ["Release plan saved", "Private sql-app-releases branch", !!op.intent],
    [
      "GitHub Actions",
      run?.id ? "Run " + run.id + " · Attempt " + run.attempt : "Start the protected workflow.",
      !!run?.id,
    ],
    [
      "Deploy access",
      op.revokedAt ? "Access removed" : "Restrict trust to this commit and run.",
      !!op.grantedAt,
    ],
    ...phases.map((key, i) => [...descriptions[key], !!phase && i < phases.indexOf(phase)]),
  ] as const;
  const current = rows.findIndex(([, , complete]) => !complete);
  return (
    <ol className="release-progress" aria-label="Deployment progress">
      {rows.map(([heading, detail, done], i) => {
        const status = done
          ? "Done"
          : i !== current
            ? "Waiting"
            : failed
              ? "Stopped"
              : i === 5 && run?.result === "waiting"
                ? "Review"
                : i >= 5 && !config.simulation
                  ? "Check run"
                  : "Current";
        return (
          <li
            key={String(heading)}
            data-progress={done ? "complete" : i === current ? "now" : "later"}
            aria-current={i === current ? "step" : undefined}
          >
            <span>{status}</span>
            <div>
              <strong>{heading}</strong>
              <p>{detail}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Deployment({
  op,
  complete,
  close,
}: {
  op: Operation;
  complete: (env: Environment) => void;
  close: () => void;
}) {
  const { base } = useWorkspace();
  const {
    project: { saved },
    connection,
    azure,
    busy,
    error,
    run,
  } = useRemote();
  const [approval, setApproval] = useState("");
  const [cancel, askCancel] = useState(false);
  const [closing, askClose] = useState(false);
  const [absent, setAbsent] = useState(false);
  const [clock, time] = useState(Date.now);
  const { plan, run: workflow, intent } = op;
  const title = useRef<HTMLHeadingElement>(null);
  const matched = !!azure && azure.member.owner === plan.owner && azure.member.tenant === plan.tenant;
  const github =
    !!saved &&
    !!connection &&
    sameOwner(connection.owner, operatorOf(saved.repo)) &&
    selectedOwner(connection.installation, saved.repo) &&
    connection.installation.actions;
  const enabled = github && matched && !busy;
  const expired = clock >= Date.parse(plan.expiresAt);
  const tracking = workflow && active(workflow);
  const earlierWorkflow = workflowPin(base) !== plan.workflow;
  const canLaunch =
    !earlierWorkflow &&
    !op.recovered &&
    !expired &&
    !op.grantedAt &&
    !op.revokedAt &&
    !op.cancelledAt &&
    (!workflow || tracking);
  const canClose =
    !workflow || (!tracking && workflow.result !== "passed") || workflow.result === "unconfirmed";
  const canSimulate = config.simulation && op.grantedAt && !op.revokedAt && !op.cancelledAt && tracking;
  function command(action: Command) {
    if (!azure || !connection || !enabled) return;
    void run(action, async (book) => {
      const env = await act(book, { connection, azure, base }, action, absent);
      if (env) complete(env);
      else if (action === "cleanup") close();
    });
  }
  useEffect(() => {
    title.current?.closest("dialog")?.scrollTo(0, 0);
    title.current?.closest(".publish-flow")?.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
    const tick = setInterval(() => time(Date.now()), 5000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    let live = true;
    if (intent)
      void dispatchInputs(intent).then((inputs) => {
        if (live) setApproval(approvalText(inputs.review_digest));
      });
    return () => {
      live = false;
    };
  }, [intent]);
  useEffect(() => {
    if (config.simulation || !tracking || !enabled || error || !workflow?.id || !op.grantedAt) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) command("releaseStatus");
    }, 15000);
    return () => clearInterval(timer);
  }, [tracking, enabled, error, op]);
  if (!saved) return null;
  const status = workflow?.result;
  const heading =
    op.cancelledAt && tracking
      ? "Cancellation requested"
      : status === "cancelled"
        ? "Workflow cancelled"
        : status === "failed"
          ? "Deployment needs attention"
          : earlierWorkflow
            ? "Check the earlier deployment"
            : op.revokedAt
              ? "Check your release"
              : op.phase || (status === "running" && !config.simulation)
                ? "Deploying your test app"
                : op.grantedAt
                  ? "Waiting for release review"
                  : "Preparing your deployment";
  return (
    <div className="publish-layout">
      <section className="stack">
        <div>
          <h2 tabIndex={-1} ref={title} aria-live="polite">
            {heading}
          </h2>
          <p>
            Started {new Date(plan.createdAt).toLocaleTimeString()} ·{" "}
            {Math.max(0, Math.floor((clock - Date.parse(plan.createdAt)) / 60000))} min elapsed
            {workflow && " · Checked " + new Date(workflow.observedAt).toLocaleTimeString()}
          </p>
        </div>
        {op.recovered && !earlierWorkflow && (
          <p className="warning">
            Recovered from GitHub. Check or cancel the existing run here. Only the original browser can finish
            granting access.
          </p>
        )}
        {!github && <Account intent="publish" />}
        {!matched && <AzureAccount />}
        {azure && !matched && <p className="warning">Reconnect the Azure owner shown in this plan.</p>}
        <ProviderMessage />
        {busy === "deploy" && !op.grantedAt && (
          <p role="status">Keep this tab open while deployment access is set up.</p>
        )}
        {op.cancelledAt && tracking && (
          <p className="warning" role="status">
            Waiting for GitHub to confirm cancellation. Some work can still complete. Check this run again.
          </p>
        )}
        {earlierWorkflow && (
          <p className="warning">
            This run used a previous release workflow. Check its status and remove temporary access. You can
            stop an unfinished run here. Review the starter update before deploying again.
          </p>
        )}
        {expired && tracking && (
          <p className="warning">This plan expired. Check its status before stopping or closing the run.</p>
        )}
        {canLaunch && !busy && (
          <section className="panel stack small">
            <h3>{!workflow ? "Resume the reviewed plan" : "Confirm the run before granting access"}</h3>
            <p>
              Recheck the approved revision, any existing requests and the dedicated identity. Approval
              expires at {new Date(plan.expiresAt).toLocaleTimeString()}.
            </p>
            <button className="primary" disabled={!enabled} onClick={() => command("deploy")}>
              Resume deployment
            </button>
          </section>
        )}
        {!earlierWorkflow && op.grantedAt && !op.revokedAt && !op.cancelledAt && tracking && (
          <section className="panel stack small">
            <h3>
              {config.simulation ? "Try the independent approval step" : "A separate reviewer must approve"}
            </h3>
            <p>
              {config.simulation
                ? "Play the reviewer’s part in this rehearsal. The same validation code checks the submitted plan."
                : "The enrolled reviewer checks the protected run and uses the exact approval comment in the GitHub environment review."}
            </p>
            <code className="review-digest">{approval}</code>
            {canSimulate && (
              <button
                disabled={!enabled || !approval || expired}
                className="primary"
                onClick={() => command("review")}
              >
                {status === "running" ? "Resume simulated job" : "Simulate reviewer approval"}
              </button>
            )}
          </section>
        )}
        {workflow && (
          <div className="line">
            <button disabled={!enabled} onClick={() => command("releaseStatus")}>
              Check deployment
            </button>
            {workflow.id && !config.simulation && (
              <a href={runUrl(saved.repo, workflow)} target="_blank" rel="noreferrer">
                Open Actions run <ExternalLink />
              </a>
            )}
            <span className="caption" role="status">
              {op.phase && busy === "review"
                ? descriptions[op.phase][0]
                : status === "unconfirmed"
                  ? "Start unconfirmed"
                  : status === "waiting"
                    ? "Waiting for approval"
                    : status === "passed"
                      ? "Run succeeded. Checking the receipt."
                      : status === "cancelled"
                        ? "Cancelled"
                        : status === "failed"
                          ? "Run failed"
                          : status === "queued"
                            ? "Queued"
                            : "Running"}
            </span>
          </div>
        )}
        {workflow && (
          <WorkflowSteps key={workflow.id + "-" + workflow.attempt} workflow={workflow} saved={saved} />
        )}
        <Progress op={op} />
      </section>
      <div className="stack">
        <aside className="steps-info stack small">
          <h3>Created so far</h3>
          <p>
            Private repository · {saved.repo.owner.login}/{saved.repo.name}
          </p>
          <p>Resource group · {op.setup.group ? plan.group : "Planned"}</p>
          <p>Deploy identity · {op.setup.access ? "deploy-" + plan.app : "Planned"}</p>
          <p>
            Deploy access ·{" "}
            {op.revokedAt
              ? "Removal confirmed"
              : op.grantedAt
                ? "Granted"
                : workflow?.id
                  ? "Check before leaving"
                  : "Pending"}
          </p>
          <p className="caption">
            Azure owner · {plan.owner}
            <br />
            Subscription · {plan.subscription}
          </p>
          {config.simulation ? (
            <p>
              {earlierWorkflow
                ? "Reopen Publish to check progress or remove access."
                : "Reopen Publish to resume the rehearsal on this device."}
            </p>
          ) : (
            <>
              <p>
                Once access is granted, the run continues on GitHub. Return to confirm its result and remove
                access.
              </p>
              <a target="_blank" rel="noreferrer" href={portal(plan)}>
                Open resource group <ExternalLink />
              </a>
              {op.intent && (
                <a target="_blank" rel="noreferrer" href={historyUrl(saved.repo)}>
                  Private release branch <ExternalLink />
                </a>
              )}
            </>
          )}
        </aside>
        {tracking && workflow.id && (
          <section className="panel stack small">
            <h3>Stop the run</h3>
            <p>Cancellation can interrupt setup. Anything already created remains and may cost money.</p>
            {!cancel ? (
              <button disabled={!enabled} onClick={() => askCancel(true)}>
                Stop deployment
              </button>
            ) : (
              <>
                <p>Check the SQL administrator and remove temporary access when the run ends.</p>
                <button
                  disabled={!enabled}
                  onClick={() => {
                    askCancel(false);
                    command("cancelRun");
                  }}
                >
                  Request cancellation
                </button>
                <button disabled={!!busy} onClick={() => askCancel(false)}>
                  Keep running
                </button>
              </>
            )}
          </section>
        )}
        {workflow?.id && !tracking && !op.revokedAt && (
          <button disabled={!enabled} onClick={() => command("revoke")}>
            Remove deploy access
          </button>
        )}
        {canClose && !busy && (
          <section className="panel stack small">
            <h3>Finish tracking</h3>
            {!closing ? (
              <button disabled={!enabled} onClick={() => askClose(true)}>
                Close deployment
              </button>
            ) : (
              <>
                <p>
                  Close the release record. Keep the repository and any resources. Review anything left in
                  Manage resources.
                </p>
                {status === "unconfirmed" && (
                  <label className="check">
                    <input type="checkbox" checked={absent} onChange={(e) => setAbsent(e.target.checked)} />
                    <span>I checked GitHub and found no run named Deploy {plan.operationId}.</span>
                  </label>
                )}
                <button
                  disabled={!enabled || (status === "unconfirmed" && !absent)}
                  onClick={() => command("cleanup")}
                >
                  Confirm close
                </button>
                <button onClick={() => askClose(false)}>Keep tracking</button>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
