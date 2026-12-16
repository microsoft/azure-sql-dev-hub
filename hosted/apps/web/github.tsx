import { useEffect, useRef, useState } from "react";
import { ExternalLink, ShieldCheck } from "lucide-react";
import { config, githubEnabled } from "../config.ts";
import { milestone } from "./diagnostics.ts";
import { type Files } from "../../packages/contracts/index.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { repoUrl, repoName, operatorOf, sameOwner } from "../../packages/github/api.ts";
import { type Intent } from "../../packages/github/auth.ts";
import { starterChanges } from "../../packages/github/upgrade.ts";
import { type Revision, verifyImport } from "../../packages/github/repository.ts";
import { combine, compare, type VersionChoice } from "../../packages/github/compare.ts";
import { modelPath } from "../../packages/compiler/model.ts";
import { ModelChanges } from "./model-review.tsx";
import { useRemote } from "./remote.tsx";
import { useWorkspace } from "./workspace.tsx";
import { FileDiff } from "./code.tsx";

export function ProviderInfo() {
  return (
    config.simulation && (
      <div className="simulation">
        <strong>Simulation</strong> · All providers run in this browser. No uploads, charges or cloud
        resources.
      </div>
    )
  );
}
export function ProviderMessage() {
  const { busy, error, cancel, clear, outdated } = useRemote();
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const { show } = useWorkspace();
  return (
    <>
      {busy && (
        <div className="line progress-info" role="status">
          {busy === "azureAuth"
            ? "Waiting for Microsoft Entra…"
            : busy === "subscriptions"
              ? "Finding Azure subscriptions…"
              : busy === "releaseSource"
                ? "Checking the recorded app files on GitHub…"
                : busy === "preflight"
                  ? "Checking your subscription, region, permissions and limits…"
                  : busy === "deploy" || busy === "rollback"
                    ? "Preparing the reviewed deployment…"
                    : busy === "auth"
                      ? "Waiting for GitHub…"
                      : busy === "save"
                        ? "Saving the reviewed files…"
                        : busy === "verify"
                          ? "Checking the workflow…"
                          : busy === "agent"
                            ? "Waiting for the agent provider…"
                            : busy === "prActivity"
                              ? "Checking reviews and workflows for this commit…"
                              : busy === "prSearch"
                                ? "Looking for matching pull requests…"
                                : busy === "proposal"
                                  ? "Checking the pull request and generated files…"
                                  : "Checking project status…"}
          {(busy === "auth" || busy === "azureAuth") && (
            <button className="link push" onClick={cancel}>
              Stop waiting
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="warning stack small" role="alert" ref={alert}>
          <div>
            {error.message}
            {error.retrySeconds ? " Try again in " + error.retrySeconds + " seconds." : ""}
          </div>
          {error.requestId && (
            <span>
              {error.provider || "GitHub"} request <code>{error.requestId}</code>
            </span>
          )}
          <div className="line">
            {outdated && <button onClick={() => show("manage")}>Review local data</button>}
            {error.issue === "concurrent" && <button onClick={() => location.reload()}>Reload</button>}
            <button className="link" onClick={clear}>
              Dismiss
            </button>
          </div>
        </div>
      )}
    </>
  );
}
export function GrantAccess() {
  const { session, busy, recheck } = useRemote();
  const installation = session?.installation;
  const prefix = installation?.organization ? "/organizations/" + installation.organization.login : "";
  const url = installation
    ? "https://github.com" + prefix + "/settings/installations/" + installation.id
    : "https://github.com/apps/" + encodeURIComponent(config.githubInstall) + "/installations/new";
  return (
    <div className="line">
      {!config.simulation && (
        <a href={url} target="_blank" rel="noreferrer">
          {installation ? "Review repository access" : "Install the GitHub App"} <ExternalLink />
        </a>
      )}
      <button disabled={!!busy} onClick={() => void recheck()}>
        Check access
      </button>
    </div>
  );
}
function OrganizationPicker() {
  const { session, busy, recheck } = useRemote();
  const selected = session?.organization;
  const [name, setName] = useState(selected || (config.simulation ? "demo-team" : ""));
  return (
    <details className="account-choice" open={!!selected || undefined}>
      <summary>{selected ? "Organization · " + selected : "Use an organization repository"}</summary>
      <div className="stack small">
        <p>
          Choose an organization with the GitHub App installed. You’ll inspect an existing private repository
          and confirm before saving. Organization members with access can see your source.
        </p>
        {config.simulation && (
          <p>
            Try <strong>demo-team</strong> with the initialized repository <strong>team-pilot</strong>.
          </p>
        )}
        <label>
          GitHub organization
          <input
            autoComplete="off"
            spellCheck={false}
            maxLength={39}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="line">
          <button disabled={!!busy || !name.trim()} onClick={() => void recheck(name.trim())}>
            Check organization access
          </button>
          {selected && (
            <button disabled={!!busy} onClick={() => void recheck("")}>
              Use personal account
            </button>
          )}
        </div>
      </div>
    </details>
  );
}
export function Account({ intent }: { intent: Intent }) {
  const { session, busy, error, ready, signIn, disconnect, project } = useRemote();
  const { draft } = useWorkspace();
  if (!session)
    return (
      <section className="panel stack small">
        <h3>
          {config.simulation
            ? "Try GitHub with a demo account"
            : githubEnabled
              ? "Connect your GitHub account"
              : "GitHub is unavailable on this host"}
        </h3>
        <p>
          {config.simulation
            ? "Use a private project simulated on this device. Refresh to rehearse reconnecting safely."
            : githubEnabled
              ? "Choose a personal or organization repository after sign-in. Review your files before saving. Access lasts up to 30 minutes in this tab."
              : "You can keep editing and download the complete project."}
        </p>
        {githubEnabled && (
          <div className="line">
            <button disabled={!ready || !!busy} className="primary" onClick={() => void signIn(intent)}>
              {config.simulation ? "Connect demo account" : "Connect GitHub"}
            </button>
            {!config.simulation && (
              <button
                disabled={!ready || !!busy || draft.status === "memory"}
                className={error?.issue === "popup" ? "primary" : "link"}
                onClick={() => void signIn(intent, "redirect")}
              >
                Sign in in this tab
              </button>
            )}
          </div>
        )}
      </section>
    );
  const { owner, installation } = session;
  const expected = project.saved ? operatorOf(project.saved.repo) : project.pending?.owner;
  return (
    <section className="panel stack small">
      <div className="line">
        <span className="person" aria-hidden="true">
          {owner.login.slice(0, 2).toUpperCase()}
        </span>
        <div>
          <h3>Connected as {owner.login}</h3>
          <p className="caption">
            {installation
              ? "App access · " +
                (installation.organization?.login || owner.login) +
                " · " +
                (installation.selection === "all" ? "All repositories" : "Selected repositories")
              : "Check app access for " + (session.organization || owner.login)}
          </p>
        </div>
        <button className="push" disabled={!!busy} onClick={disconnect}>
          Disconnect
        </button>
      </div>
      {expected && !sameOwner(expected, owner) && (
        <p className="warning">Reconnect as {expected.login} to continue this project.</p>
      )}
      {!expected && <OrganizationPicker />}
      {!installation?.write && <GrantAccess />}
      <details>
        <summary>What the GitHub App can do</summary>
        <div className="stack small">
          <p>
            Saving requires access to code and workflow files. Creating a repository from here requires
            administration access on your personal account. You can create a private repository on GitHub
            yourself and grant the app access to it. Check every permission before granting access.
          </p>
          {installation && (
            <p>
              Installed access ·{" "}
              {installation.write ? "Code and workflows" : "Missing code or workflow access"}
              {installation.create ? " · Repository administration" : ""}
              {installation.actions ? " · Run workflows" : ""}
              {installation.pullRequests ? " · Read pull requests" : ""}
              {installation.tasks ? " · Start agent tasks" : ""}
            </p>
          )}
          {installation?.write && <GrantAccess />}
          <p>
            Disconnect drops the credential in this tab. The project, its local history and any running work
            remain. Revoke the app in GitHub settings to remove its access.
          </p>
          {!config.simulation && (
            <a target="_blank" rel="noreferrer" href="https://github.com/settings/apps/authorizations">
              GitHub authorizations <ExternalLink />
            </a>
          )}
        </div>
      </details>
    </section>
  );
}
export function SourceList({ files, prior }: { files: Files; prior?: Files }) {
  const [path, select] = useState("");
  const paths = Object.keys(files).sort();
  const bytes = Object.values(files).reduce(
    (total, text) => total + new TextEncoder().encode(text).length,
    0,
  );
  const changed = prior ? changedPaths(prior, files) : paths;
  return (
    <details className="file-review">
      <summary>
        Review {paths.length} files · {Math.ceil(bytes / 1024)} KB
        {prior ? " · " + changed.length + " changed" : ""}
      </summary>
      <p>
        Check for private information. Source includes sample fixtures, dependencies, SQL scripts and
        verification workflows. Edits to sample rows stay in this browser.
      </p>
      <label>
        Inspect a file
        <select value={path} onChange={(e) => select(e.target.value)}>
          <option value="">Choose a file</option>
          {paths.map((p) => (
            <option key={p} value={p}>
              {prior && changed.includes(p) ? "Changed · " : ""}
              {p}
            </option>
          ))}
        </select>
      </label>
      {path && prior && changed.includes(path) && <FileDiff path={path} base={prior} files={files} />}
      {path && <pre tabIndex={0}>{files[path]}</pre>}
    </details>
  );
}
export function RevisionLabel({ saved }: { saved: Revision }) {
  const { repo, head } = saved;
  const title = repo.owner.login + "/" + repo.name;
  return (
    <div className="vertical">
      <strong className="repository">
        {config.simulation ? (
          title
        ) : (
          <a href={repoUrl(repo)} target="_blank" rel="noreferrer">
            {title} <ExternalLink />
          </a>
        )}{" "}
        · Private
      </strong>
      <span>
        {repo.branch} · <code title={head}>{head.slice(0, 12)}</code>
      </span>
      <details>
        <summary>Revision details</summary>
        <p>Repository ID {repo.id}</p>
        <code>{head}</code>
        <p>Source digest</p>
        <code>{saved.digest}</code>
        {!config.simulation && (
          <p>
            <a href={repoUrl(repo) + "/commit/" + head} target="_blank" rel="noreferrer">
              Inspect commit on GitHub
            </a>
          </p>
        )}
      </details>
    </div>
  );
}
export function SuggestName({ value, set }: { value: string; set: (value: string) => void }) {
  const { session } = useRemote();
  const valid = allowed(value);
  return (
    <div className="owner-grid">
      <label>
        Owner
        <input value={session?.organization || session?.owner.login || ""} readOnly />
      </label>
      <label>
        Repository name
        <input
          maxLength={80}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={!valid}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <p className="caption">
        {valid
          ? session?.installation?.create
            ? "Private · GitHub confirms availability when you create it."
            : "Private · Inspect the selected repository before saving."
          : "Use letters, numbers, periods, hyphens or underscores. Start with a letter or number."}
      </p>
    </div>
  );
}
export function allowed(name: string) {
  try {
    repoName(name);
    return true;
  } catch {
    return false;
  }
}

export function CompareRevision({
  remote,
  close,
  accepted,
}: {
  remote: Revision;
  close: () => void;
  accepted?: () => void;
}) {
  const { files, base, replace, preview } = useWorkspace();
  const { project, connection, busy, run } = useRemote();
  const [choices, choose] = useState<Record<string, VersionChoice>>({});
  const previous = project.saved?.files || base;
  const { mine, theirs, ancestor, latest, overlaps, model } = compare(base, previous, files, remote.files);
  const changes = Array.from(new Set([...mine, ...theirs]));
  async function adopt(merge: boolean) {
    if (!connection) return;
    const ok = await run("recover", async (book) => {
      const result = merge ? await combine(base, previous, files, remote.files, choices) : latest;
      await verifyImport(connection, remote, base, project.saved?.files);
      if (project.task && (!accepted || !project.proposal?.reviewedSha))
        throw new Error("First review the proposal");
      await book.commit({
        ...(project.task
          ? {
              task: undefined,
              proposal: undefined,
              dismissed: project.task.requestId,
              lastProposal: { ...project.proposal!, mergedSha: remote.head },
            }
          : {}),
        saved: remote,
        pending: undefined,
        check: remote.head === project.saved?.head ? project.check : undefined,
      });
      if (project.task) milestone("prMerged");
      replace(result);
      preview.reset();
    });
    if (ok) (accepted || close)();
  }
  return (
    <section className="stack small">
      <h3>
        <ShieldCheck /> Compare the GitHub version
      </h3>
      <RevisionLabel saved={remote} />
      {starterChanges(base, remote.files).length > 0 && (
        <p className="warning">
          This project uses a previous starter. Loading or combining will keep its editable files and rebuild
          the draft with the current starter. Review the update before saving it to GitHub.
        </p>
      )}
      <p>
        {mine.length} local edits · {theirs.length} remote edits · {overlaps.length} overlapping files.
        Loading or combining updates this draft only. You can undo local file changes.
      </p>
      {changes.map((path) => (
        <details key={path} open={overlaps.includes(path) || undefined}>
          <summary>{path}</summary>
          {mine.includes(path) && (
            <>
              <p>Local changes from the common base</p>
              <FileDiff path={path} base={ancestor} files={files} />
            </>
          )}
          {theirs.includes(path) && (
            <>
              <p>Changes on GitHub from the common base</p>
              <FileDiff path={path} base={ancestor} files={latest} />
            </>
          )}
          {path === modelPath && model && <ModelChanges review={model} latest={latest} />}
          {overlaps.includes(path) && (
            <label>
              Keep version
              <select
                value={choices[path] || ""}
                onChange={(e) => {
                  const next = { ...choices };
                  const value = e.target.value;
                  if (value === "local" || value === "remote" || value === "combined") next[path] = value;
                  else delete next[path];
                  choose(next);
                }}
              >
                <option value="">Decide for this file</option>
                {path === modelPath && model?.combined && (
                  <option value="combined">Both · combine settings and fields</option>
                )}
                <option disabled={path === modelPath && !model?.allowLocal} value="local">
                  Local
                </option>
                <option value="remote">GitHub</option>
              </select>
            </label>
          )}
        </details>
      ))}
      <div className="line">
        <button
          className="primary"
          disabled={!!busy || !connection || overlaps.some((path) => !choices[path])}
          onClick={() => void adopt(true)}
        >
          Combine in draft
        </button>
        <button disabled={!!busy || !connection} onClick={() => void adopt(false)}>
          Load GitHub version
        </button>
        <button disabled={!!busy} onClick={close}>
          Cancel
        </button>
      </div>
    </section>
  );
}
