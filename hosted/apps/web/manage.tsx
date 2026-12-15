import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { operatorOf, selectedOwner, sameOwner, repoUrl } from "../../packages/github/api.ts";
import { reviewBy, portal } from "../../packages/azure/inventory.ts";
import { pending, type Ledger } from "../../packages/azure/history.ts";
import type { ResourceAction } from "../../packages/azure/resources.ts";
import { config } from "../config.ts";
import { Modal, useWorkspace } from "./workspace.tsx";
import { useRemote } from "./remote.tsx";
import { ProviderInfo, ProviderMessage, Account } from "./github.tsx";
import { AzureAccount } from "./azure-account.tsx";
import { LocalCopy } from "./local-copy.tsx";
import { Receipt } from "./receipt.tsx";
import { type Environment } from "./journal.ts";
import { ResourceTable, actionText } from "./resource-table.tsx";
import {
  adoptRecord,
  archiveRemoved,
  applyResourceChange,
  findRecord,
  refreshResources,
  resourceSource,
  verifyRelease,
  type ResourceView,
} from "./resource-state.ts";
import "./manage.css";

export function Manage() {
  const { base, show, download } = useWorkspace();
  const { run, busy, error, project, azure, connection, clear } = useRemote();
  const { saved, environment, deployment, task, changing } = project;
  const [view, setView] = useState<ResourceView>();
  const [ledger, setLedger] = useState<Ledger>();
  const [observed, setObserved] = useState<Environment>();
  const [message, setMessage] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [forget, ask] = useState(false);
  const source = resourceSource(project);
  const plan = source?.plan;
  const azureOwner =
    !!azure && (!plan || (plan.owner === azure.member.owner && plan.tenant === azure.member.tenant));
  const githubOwner =
    !!connection &&
    !!saved &&
    sameOwner(connection.owner, operatorOf(saved.repo)) &&
    selectedOwner(connection.installation, saved.repo);
  const close = () => show(null);
  const header = useRef<HTMLDivElement>(null);
  const focusStatus = () =>
    requestAnimationFrame(() => {
      header.current?.scrollIntoView({ block: "nearest" });
    });
  useEffect(() => {
    setView(undefined);
    setObserved(undefined);
    setLedger(undefined);
    setMessage("");
  }, [connection?.api, azure]);
  const current =
    view && view.session === azure && view.scan.operation === plan?.operationId ? view : undefined;
  const state = current?.scan.state || project.inventory?.state;
  const releaseAvailable =
    !state ||
    (state.group &&
      state.app === "running" &&
      state.database !== "absent" &&
      state.ownerOnly &&
      state.firewall &&
      state.versionMatch);
  async function refresh() {
    if (!azure) return;
    setView(undefined);
    setArchiving(false);
    ask(false);
    setMessage("");
    setLedger(undefined);
    await run("resources", async (book) => {
      const next = await refreshResources(book, { base, azure });
      setView(next);
      if (changing && !book.current().changing) setMessage("The inventory confirms the requested change.");
    });
    focusStatus();
  }
  async function apply(action: ResourceAction, confirmation: string) {
    if (!current || !azure) return;
    setMessage("");
    setView(undefined);
    setLedger(undefined);
    const event = ["start", "stop", "revoke"].includes(action)
      ? (action as "start" | "stop" | "revoke")
      : "remove";
    focusStatus();
    await run(event, async (book) => {
      const next = await applyResourceChange(book, { base, azure }, current, action, confirmation);
      setView(next);
      setMessage(actionText[action][0] + " · Change confirmed by the inventory.");
    });
    focusStatus();
  }
  function archive() {
    if (!current || !azure || !connection) return;
    setMessage("");
    void run("cleanup", async (book) => {
      await archiveRemoved(book, { base, azure }, connection, current);
      setView(undefined);
      setLedger(undefined);
      setArchiving(false);
      setMessage(
        "Environment archived. Your source and release history remain. Publish again to review a new setup.",
      );
    });
  }
  function discover() {
    if (!githubOwner || !connection) return;
    setLedger(undefined);
    setMessage("");
    setView(undefined);
    void run("recover", async (book) => {
      const found = await findRecord(book, connection);
      if (found?.snapshot.retired)
        setMessage("The previous environment is archived. Publish again for a new test setup.");
      else if (found) setLedger(found);
      else setMessage("No release branch was found for this repository.");
    });
  }
  function adopt() {
    if (!ledger || !connection || !azure) return;
    void run("recover", async (book) => {
      const kind = await adoptRecord(book, { base, azure }, connection, ledger);
      setLedger(undefined);
      setView(undefined);
      if (kind === "pending") show("publish");
      else setMessage("Release record loaded. Refresh the inventory to check current resources.");
    });
  }
  function recheck() {
    if (!azure || !connection) return;
    setMessage("");
    void run("receipt", async (book) => {
      setObserved(await verifyRelease(book, { base, azure }, connection));
    });
  }
  return (
    <Modal title={observed ? "Check the test app" : "Manage resources"} wide close={close}>
      <div className="stack publish-flow management">
        <ProviderInfo />
        {observed ? (
          <>
            <Receipt observed={observed} />
            <button
              onClick={() => {
                setObserved(undefined);
                clear();
              }}
            >
              Back to resources
            </button>
          </>
        ) : (
          <>
            <p>
              Review the subscription and private project independently. Disconnecting ends access in this
              tab. It leaves jobs, permissions and resources in place.
            </p>
            {deployment ? (
              <div className="panel line">
                <p>Resolve the deployment before changing resources.</p>
                <button className="primary" onClick={() => show("publish")}>
                  Open deployment
                </button>
              </div>
            ) : (
              <>
                {saved && (
                  <div className="account-panels">
                    <Account intent="publish" />
                    <AzureAccount />
                  </div>
                )}
                {plan && (
                  <>
                    <div className="line inventory-actions">
                      <div>
                        <h3>{plan.group}</h3>
                        <p className="caption">Subscription · {plan.subscription}</p>
                      </div>
                      <button
                        className="primary push"
                        disabled={!!busy || !azureOwner}
                        onClick={() => void refresh()}
                      >
                        Refresh resources
                      </button>
                      {environment && (
                        <button
                          disabled={!!busy || !!changing || !azureOwner || !githubOwner || !releaseAvailable}
                          onClick={recheck}
                        >
                          Verify active release
                        </button>
                      )}
                    </div>
                    {!azureOwner && (
                      <p>
                        Connect the Azure owner to read this group. To recheck the release, also connect the
                        GitHub account that owns the project.
                      </p>
                    )}
                    {!config.simulation && (
                      <a target="_blank" rel="noreferrer" href={portal(plan)}>
                        Review in the Azure portal <ExternalLink />
                      </a>
                    )}
                  </>
                )}
                <div ref={header} className="stack small management-state">
                  <ProviderMessage />
                  {!!message && !error && !busy && (
                    <p className="source-confirmed" role="status">
                      {message}
                    </p>
                  )}
                  {changing && (
                    <div className="warning stack small">
                      <strong>{actionText[changing.action][0]} · Result unconfirmed</strong>
                      <p>
                        Requested {new Date(changing.started).toLocaleString()}. Refresh the existing
                        inventory first. A pending change can still complete. No request is automatically
                        repeated.
                      </p>
                      {current &&
                        !busy &&
                        (!forget ? (
                          <button onClick={() => ask(true)}>Stop tracking this change</button>
                        ) : (
                          <>
                            <p>
                              I confirmed this operation is no longer pending. Clear its local status only.
                            </p>
                            <div className="line">
                              <button
                                onClick={() => {
                                  setView(undefined);
                                  ask(false);
                                  void run("recover", (book) => book.commit({ changing: undefined }));
                                }}
                              >
                                Clear request status
                              </button>
                              <button onClick={() => ask(false)}>Keep tracking</button>
                            </div>
                          </>
                        ))}
                    </div>
                  )}
                </div>
                {current && (
                  <ResourceTable
                    key={current.scan.checkedAt}
                    view={current}
                    apply={(action, text) => void apply(action, text)}
                  />
                )}
                {current && !current.scan.state.group && (
                  <section className="panel stack small">
                    <h3>Start fresh with the same repository</h3>
                    <p>
                      Archiving records that the group was removed. The private history branch preserves
                      previous receipts. A new deployment requires a fresh review and creates a new database.
                    </p>
                    {!archiving ? (
                      <button
                        disabled={!!busy || !githubOwner || !!changing || !!task || !!project.pending}
                        onClick={() => setArchiving(true)}
                      >
                        Archive removed environment
                      </button>
                    ) : (
                      <div className="line">
                        <button className="primary" disabled={!!busy || !githubOwner} onClick={archive}>
                          Confirm archive
                        </button>
                        <button disabled={!!busy} onClick={() => setArchiving(false)}>
                          Keep tracking
                        </button>
                      </div>
                    )}
                  </section>
                )}
                {plan && state?.group !== false && (
                  <div className="panel stack small">
                    <h3>Access and review</h3>
                    <p>
                      The test profile permits only the approved directory member. Database access is
                      separate. Recheck sign-in before opening the app.
                    </p>
                    <p>
                      Review by{" "}
                      {current?.scan.state.review || project.inventory?.state.review || reviewBy(plan)}. No
                      automatic deletion or reminders. Verify costs in your subscription.
                    </p>
                  </div>
                )}
                {saved && (
                  <section className="panel stack small">
                    <h3>
                      Private GitHub project · {saved.repo.owner.login}/{saved.repo.name}
                    </h3>
                    <p>
                      GitHub owns the workflow history. Your repository and Actions usage stay on your
                      account. Removing Azure resources leaves them in place.
                    </p>
                    <div className="line">
                      <button
                        disabled={!!busy || !githubOwner || !!changing || !!task || !!project.pending}
                        onClick={discover}
                      >
                        Find release on GitHub
                      </button>
                      {task && <button onClick={() => show("agent")}>Open agent work</button>}
                      {!config.simulation && (
                        <>
                          <a href={repoUrl(saved.repo) + "/settings"} target="_blank" rel="noreferrer">
                            Repository settings <ExternalLink />
                          </a>
                          <a
                            href="https://github.com/settings/installations"
                            target="_blank"
                            rel="noreferrer"
                          >
                            App installations <ExternalLink />
                          </a>
                        </>
                      )}
                    </div>
                    <p className="caption">
                      Manage agent installations and account permissions separately with the provider.
                      Stopping local tracking doesn’t cancel a hosted task.
                    </p>
                    {ledger && (
                      <div className="stack small disclosure">
                        <h3>
                          {pending(ledger)
                            ? "Pending deployment"
                            : ledger.snapshot.abandoned
                              ? "Closed release record"
                              : "Version receipt found"}
                        </h3>
                        <p>
                          {ledger.snapshot.plan.group} · {ledger.snapshot.plan.subscription}
                        </p>
                        <p>
                          Plan for <code>{ledger.snapshot.plan.sha.slice(0, 10)}</code>. Reconnect the
                          matching Azure owner. Loading this record replaces local release tracking, retains
                          your draft and creates no access.
                        </p>
                        <div className="line">
                          <button disabled={!!busy || !azure} className="primary" onClick={adopt}>
                            Load release record
                          </button>
                          <button disabled={!!busy} onClick={() => setLedger(undefined)}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
            <LocalCopy />
            <div className="line">
              <button onClick={download}>Download local draft</button>
              <button className="push" onClick={close}>
                Back to workspace
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
