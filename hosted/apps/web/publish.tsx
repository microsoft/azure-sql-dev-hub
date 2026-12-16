import { useEffect, useMemo, useState, useRef } from "react";
import { ExternalLink, GitCommitHorizontal } from "lucide-react";
import { config, githubEnabled } from "../config.ts";
import { milestone } from "./diagnostics.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { type Intent } from "../../packages/github/auth.ts";
import { repoUrl, sameOwner, operatorOf, selectedOwner } from "../../packages/github/api.ts";
import { guidedTarget, prepareSave, type Target, type Revision } from "../../packages/github/repository.ts";
import { projectName } from "./project-name.ts";
import { CredentialWarning } from "./credential-warning.tsx";
import { firstCredential, withTaskDocuments } from "../../packages/github/source.ts";
import { starterChanges } from "../../packages/github/upgrade.ts";
import { SaveChecks } from "./save-checks.tsx";
import { FileDiff } from "./code.tsx";
import { remoteRevision } from "../../packages/github/compare.ts";
import { active } from "../../packages/github/actions.ts";
import { Modal, useWorkspace } from "./workspace.tsx";
import { commitReviewed, useRemote } from "./remote.tsx";
import {
  Account,
  allowed,
  CompareRevision,
  GrantAccess,
  ProviderInfo,
  ProviderMessage,
  RevisionLabel,
  SourceList,
  SuggestName,
} from "./github.tsx";
import { beginCheck, Terms, Verification } from "./verification.tsx";
import { AzureStage } from "./azure.tsx";
import { Deployment } from "./deploy.tsx";
import { ReleaseReview } from "./release-review.tsx";
import { Receipt } from "./receipt.tsx";
import type { Environment } from "./journal.ts";
import type { ReviewedTarget } from "./azure-target.ts";
import "./publish.css";

function Instructions() {
  return (
    <aside className="stack small steps-info">
      <h3>What happens</h3>
      <ol>
        <li>
          <strong>Save.</strong> Commit your files to the private repository you choose.
        </li>
        <li>
          <strong>Check.</strong> Choose when to run GitHub Actions. It builds your app and tests it against
          SQL Server.
        </li>
        <li>
          <strong>Deploy.</strong> Review a separate plan for an Azure test environment before creating
          resources.
        </li>
        <li>
          <strong>Verify.</strong> Sign in to your deployed app and check that you can save and reload a task.
        </li>
      </ol>
      <p>You can stop after saving. Your app won’t deploy on a push.</p>
    </aside>
  );
}
export function GitHubStage({ intent, onNext }: { intent: Intent; onNext: () => void }) {
  const { base, files, model, download, modelError, draft, show } = useWorkspace();
  const { busy, connection, session, project, error, run, clear } = useRemote();
  const { pending, saved } = project;
  const [name, setName] = useState(
    () =>
      saved?.repo.name ||
      pending?.name ||
      (projectName(model.businessName)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .slice(0, 57)
        .replace(/^-|-$/g, "") || "team") + "-tasks",
  );
  const [target, setTarget] = useState<Target>();
  const [compare, setCompare] = useState<Revision>();
  const [verify, setVerify] = useState(false);
  const [terms, setTerms] = useState(false);
  const [forget, setForget] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const source = useMemo(() => withTaskDocuments(files, saved?.files), [files, saved]);
  const finding = useMemo(() => firstCredential(pending?.files ?? source), [pending, source]);
  const changes = saved ? changedPaths(saved.files, source) : [];
  const changed = !saved || !!changes.length;
  const upgrades = saved ? starterChanges(base, saved.files) : [];
  const oldPending = !!pending && starterChanges(base, pending.files).length > 0;
  const [accepted, setAccepted] = useState<{ saved: Revision; files: typeof files }>();
  const updateNeeded =
    upgrades.length > 0 && (!accepted || accepted.saved !== saved || accepted.files !== files);
  const first = !saved && !pending;
  const agent = intent === "agent";
  const repo = saved?.repo || pending?.repo;
  const actor = saved ? operatorOf(saved.repo) : pending?.owner;
  const ok =
    !!connection?.installation.write &&
    (!actor || sameOwner(connection.owner, actor)) &&
    (!repo || selectedOwner(connection.installation, repo));
  const inspectFirst = first && ok && !connection.installation.create;
  // Recovery resubmits the journal’s validated intent. A later invalid model
  // must block new saves without preventing reconciliation of that intent.
  const blocked =
    !!finding ||
    !!busy ||
    !ok ||
    draft.status === "memory" ||
    (!pending && modelError) ||
    draft.files !== files;
  const valid = allowed(name);
  const reviewVisible = ok && changed && !project.task && !showImport && !compare;
  useEffect(() => {
    if (reviewVisible) milestone("saveReview");
  }, [reviewVisible]);
  useEffect(() => {
    setTarget(undefined);
    setAccepted(undefined);
    setCompare(undefined);
    setTerms(false);
    setForget(false);
    setVerify(false);
    setShowImport(false);
  }, [session?.owner.id, session?.organization, session?.installation?.id]);
  useEffect(() => {
    if (saved) setName(saved.repo.name);
    else if (pending) setName(pending.name);
  }, [saved, pending]);
  async function submit(check: boolean) {
    if (
      !connection ||
      !ok ||
      blocked ||
      oldPending ||
      (!pending && updateNeeded) ||
      (check && !terms) ||
      (inspectFirst && !target)
    )
      return;
    setTerms(false);
    const success = await run("save", async (book) => {
      const intent =
        pending ||
        (await prepareSave(base, source, connection.owner, target?.repo.name || name, saved, target));
      const revision = await commitReviewed(connection, book, base, intent);
      if (upgrades.length && revision.head !== saved?.head) milestone("starterUpdated");
      if (check) await beginCheck(connection, book, base, revision);
    });
    if (success) {
      setVerify(false);
      setTarget(undefined);
      if (agent) onNext();
    }
  }
  function review() {
    if (!connection) return;
    void run("recover", async () => {
      const latest = await remoteRevision(connection, base, saved?.repo.name || name, saved);
      setCompare(latest);
    });
  }
  if (project.task)
    return (
      <section className="stack">
        <h3>Review the active agent request</h3>
        <p>
          Your draft stays editable. Review or stop tracking this request before saving new work to the
          branch.
        </p>
        <div className="line">
          <button className="primary" onClick={() => show("agent")}>
            Open agent work
          </button>
          <button onClick={download}>Download local draft</button>
        </div>
      </section>
    );
  return (
    <div className="publish-layout">
      <div className="stack">
        <div className="disclosure">
          {config.simulation
            ? "In a live workspace, this step sends your source to a private GitHub repository."
            : "Saving sends your source and design to the selected private GitHub repository."}{" "}
          Sample edits stay here. This browser keeps a copy of the saved files and repository details for
          recovery.
        </div>
        <CredentialWarning finding={finding} pending={!!pending} busy={!!busy} />
        <Account intent={intent} />
        <ProviderMessage />
        {draft.status === "memory" && (
          <p className="warning">
            Saving requires browser storage for recovery. Download your files to keep them.
          </p>
        )}
        {compare ? (
          <CompareRevision
            remote={compare}
            close={() => {
              clear();
              setCompare(undefined);
            }}
          />
        ) : (
          <>
            {saved && (
              <div className="stack small">
                <div className="line">
                  <GitCommitHorizontal />
                  <h3>{config.simulation ? "Simulated private save" : "Saved on GitHub"}</h3>
                </div>
                <RevisionLabel saved={saved} />
                <p>
                  {changes.length
                    ? changes.length + " changed files in this draft. The saved revision is unchanged."
                    : "This draft matches the saved source."}
                </p>
                <div className="line">
                  <button onClick={review} disabled={!ok || !!busy || !!pending}>
                    Compare with GitHub
                  </button>
                  <button onClick={() => show("codespaces")}>Open in Codespaces</button>
                </div>
              </div>
            )}
            {pending ? (
              <section className="panel stack small">
                <h3>Finish the previous save</h3>
                <strong>
                  {(pending.repo?.owner || pending.owner).login}/{pending.name}
                </strong>
                {pending.repo ? (
                  <p>
                    Repository {pending.repo.id} · {pending.repo.branch}
                  </p>
                ) : (
                  <p>
                    Check whether GitHub created this private repository. Reconnecting will never create a
                    second one automatically.
                  </p>
                )}
                {pending.candidate && (
                  <p>
                    Candidate <code>{pending.candidate}</code>
                  </p>
                )}
                <p>The files below are the revision you approved. Newer draft edits remain separate.</p>
                {modelError && (
                  <p className="warning">
                    Your newer draft needs a model repair. Resuming uses only the earlier files below.
                  </p>
                )}
                <SourceList files={pending.files} prior={saved?.files} />
                {oldPending ? (
                  <p className="warning">
                    The pending save used an earlier starter. Check the private repository and candidate
                    commit on GitHub first. Clear this pending record, then compare or import the saved
                    revision before continuing. This workspace won’t submit the old files.
                  </p>
                ) : (
                  <button className="primary" disabled={blocked} onClick={() => void submit(false)}>
                    Resume save
                  </button>
                )}
                {error && <GrantAccess />}
                {!forget ? (
                  <button disabled={!!busy} onClick={() => setForget(true)}>
                    Stop tracking this save
                  </button>
                ) : (
                  <>
                    <p>
                      Any repository, commit or job already created will remain. Check GitHub before starting
                      again.
                    </p>
                    <div className="line">
                      <button
                        disabled={!!busy}
                        onClick={() => void run("recover", (book) => book.commit({ pending: undefined }))}
                      >
                        Clear pending save
                      </button>
                      <button onClick={() => setForget(false)}>Keep tracking</button>
                    </div>
                  </>
                )}
              </section>
            ) : (
              <>
                {first && session && (
                  <>
                    <SuggestName
                      value={name}
                      set={(value) => {
                        setName(value);
                        setTarget(undefined);
                        clear();
                      }}
                    />
                    {target && (
                      <div className="stack small panel">
                        <h3>Confirm the exact initialized repository</h3>
                        <p>
                          {target.repo.owner.login}/{target.repo.name} · ID {target.repo.id} · Private ·{" "}
                          {target.repo.branch}
                        </p>
                        <code>{target.parent}</code>
                        <p>The only file is README.md. Saving will replace its contents below.</p>
                        <pre tabIndex={0}>{target.readme}</pre>
                        <button disabled={!!busy} onClick={() => setTarget(undefined)}>
                          Cancel selection
                        </button>
                      </div>
                    )}
                  </>
                )}
                {saved && upgrades.length > 0 && (
                  <section className="panel stack small">
                    <h3>Update from the starter</h3>
                    <p>
                      Your saved revision uses an earlier starter. The draft uses current deployment and
                      runtime files and keeps your editable source. Review the {upgrades.length} protected
                      file changes. Saving creates a new commit and requires fresh verification. Your previous
                      deployment stays in place.
                    </p>
                    {upgrades.map((path) => (
                      <details key={path}>
                        <summary>{path}</summary>
                        <FileDiff path={path} base={saved.files} files={source} />
                      </details>
                    ))}
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!updateNeeded}
                        disabled={!!busy || !ok}
                        onChange={(e) => {
                          if (e.target.checked) milestone("starterReviewed");
                          setAccepted(e.target.checked ? { saved, files } : undefined);
                        }}
                      />
                      I reviewed the starter update and want to include it in this save.
                    </label>
                  </section>
                )}
                {changed && <SourceList files={source} prior={saved?.files} />}
                <SaveChecks busy={!!busy} changed={changed} />
                {ok && changed && (!inspectFirst || !!target) && (
                  <>
                    {!agent && connection.installation.actions && (
                      <>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={verify}
                            onChange={(e) => {
                              setVerify(e.target.checked);
                              setTerms(false);
                            }}
                          />
                          Run verification after saving
                        </label>
                        {verify && <Terms checked={terms} set={setTerms} />}
                      </>
                    )}
                    {project.check && active(project.check) && (
                      <>
                        <p className="warning">Check the ongoing run before saving another revision.</p>
                        {saved && <Verification saved={saved} onNext={onNext} />}
                      </>
                    )}
                    <div className="line">
                      <button
                        className="primary"
                        disabled={
                          blocked ||
                          updateNeeded ||
                          !valid ||
                          (verify && !terms) ||
                          (!!project.check && active(project.check))
                        }
                        onClick={() => void submit(verify)}
                      >
                        {target
                          ? "Replace README and save"
                          : agent
                            ? "Save and review task"
                            : verify
                              ? "Save and verify"
                              : saved
                                ? "Save changes to GitHub"
                                : "Save to GitHub only"}
                      </button>
                      {verify && (
                        <button
                          disabled={
                            blocked || updateNeeded || !valid || (!!project.check && active(project.check))
                          }
                          onClick={() => void submit(false)}
                        >
                          Save only
                        </button>
                      )}
                    </div>
                  </>
                )}
                {saved &&
                  !changed &&
                  (agent ? (
                    <button className="primary" disabled={!ok || !!busy} onClick={onNext}>
                      Review agent task
                    </button>
                  ) : (
                    <Verification key={saved.head} saved={saved} onNext={onNext} />
                  ))}
                {first && session && !target && (
                  <>
                    {!inspectFirst && (
                      <button
                        className="link"
                        aria-expanded={showImport}
                        onClick={() => setShowImport(!showImport)}
                      >
                        Already have a repository or need to create it on GitHub?
                      </button>
                    )}
                    {(showImport || inspectFirst) && (
                      <div className="stack small panel">
                        <h3>Open a supported private project</h3>
                        <p>
                          Use the name above to inspect a task board saved by this workspace. Review it before
                          updating your draft.
                        </p>
                        <button disabled={!valid || !ok || !!busy} onClick={review}>
                          Inspect existing project
                        </button>
                        <h3>Set up a new repository yourself</h3>
                        <p>
                          Create a private repository under {session.organization || session.owner.login} with
                          a README only. Grant the app access to that repository. Inspect the target and
                          confirm before replacing the README.
                        </p>
                        {!config.simulation && valid && (
                          <a
                            href={
                              "https://github.com/new?name=" +
                              encodeURIComponent(name) +
                              "&visibility=private" +
                              (session.organization
                                ? "&owner=" + encodeURIComponent(session.organization)
                                : "")
                            }
                            target="_blank"
                            rel="noreferrer"
                          >
                            Create on GitHub <ExternalLink />
                          </a>
                        )}
                        <GrantAccess />
                        <button
                          disabled={!valid || !ok || !!busy}
                          onClick={() =>
                            connection &&
                            void run("recover", async () => {
                              setTarget(await guidedTarget(connection, name));
                            })
                          }
                        >
                          Inspect initialized repository
                        </button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
        <div className="line">
          <button className="link" onClick={download}>
            Download a ZIP instead
          </button>
          {!config.simulation && saved && (
            <a target="_blank" rel="noreferrer" href={repoUrl(saved.repo)}>
              Open GitHub <ExternalLink />
            </a>
          )}
        </div>
      </div>
      <Instructions />
    </div>
  );
}

function LocalExport() {
  const { files, model, download, show } = useWorkspace();
  const finding = useMemo(() => firstCredential(files), [files]);
  return (
    <Modal title={"Export " + projectName(model.businessName) + " task board"} close={() => show(null)}>
      <div className="stack publish-flow">
        <div className="panel stack small">
          <h3>GitHub is unavailable on this host</h3>
          <p>
            Keep editing in this browser or take a copy to another device. A ZIP contains your current source,
            SQL scripts and setup instructions. It excludes changes to sample rows.
          </p>
        </div>
        <CredentialWarning finding={finding} local />
        <SourceList files={files} />
        <SaveChecks busy={false} changed />
        <div className="line">
          <button className="primary" onClick={download}>
            Download project
          </button>
          <button onClick={() => show("desktop")}>Continue in VS Code</button>
        </div>
        <p>
          Use Open ZIP to restore a draft in the browser. To publish elsewhere, review the code and workflows
          before adding them to a private repository.
        </p>
      </div>
      <div className="line publish-return">
        <button className="push" onClick={() => show(null)}>
          Back to workspace
        </button>
      </div>
    </Modal>
  );
}

export function Publish() {
  const { model, show } = useWorkspace();
  const {
    project: { deployment, saved, task, pending },
    clear,
  } = useRemote();
  const [observed, setObserved] = useState<Environment>();
  const [step, setStep] = useState(deployment ? 2 : 0);
  const [choice, setChoice] = useState<ReviewedTarget>();
  const stage = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (stage.current) {
      stage.current.closest("dialog")?.scrollTo(0, 0);
      stage.current.closest(".publish-flow")?.scrollTo(0, 0);
      if (step) stage.current.focus({ preventScroll: true });
    }
  }, [step]);
  // Leave existing records accessible even if a newer build removes sign-in.
  if (!githubEnabled && !deployment && !saved && !pending && !task) return <LocalExport />;
  return (
    <Modal title={"Publish " + projectName(model.businessName) + " task board"} close={() => show(null)} wide>
      <div className="stack publish-flow" role="region" aria-label="Publish details">
        <ProviderInfo />
        <ol className="publish-steps" ref={stage} tabIndex={-1} aria-label="Publish steps">
          {["Save to GitHub", "Deploy to Azure", "Review and deploy"].map((label, i) => (
            <li key={label} aria-current={(deployment || observed ? 2 : step) === i ? "step" : undefined}>
              <span>
                Step {i + 1}
                {i === 1 ? ", optional" : ""}
              </span>
              <strong>{label}</strong>
            </li>
          ))}
        </ol>
        {deployment ? (
          <Deployment
            op={deployment}
            complete={setObserved}
            close={() => {
              clear();
              setChoice(undefined);
              setStep(0);
            }}
          />
        ) : observed ? (
          <Receipt observed={observed} />
        ) : step === 0 ? (
          <GitHubStage
            intent="publish"
            onNext={() => {
              clear();
              setStep(1);
            }}
          />
        ) : step === 1 || !choice ? (
          <AzureStage
            back={() => {
              clear();
              setStep(0);
            }}
            next={(selection) => {
              clear();
              setChoice(selection);
              setStep(2);
            }}
          />
        ) : (
          <ReleaseReview
            choice={choice}
            back={() => {
              clear();
              setStep(1);
            }}
          />
        )}
      </div>
      <div className="line publish-return">
        <button className="push" onClick={() => show(null)}>
          Back to workspace
        </button>
      </div>
    </Modal>
  );
}
