import { useState } from "react";
import { ArrowRight, ArrowLeft, Check, Copy, ExternalLink, LockKeyhole, FolderGit2 } from "lucide-react";
import { config } from "../../config.ts";
import { repoUrl } from "../../../packages/github/api.ts";
import { codespace } from "../../../packages/github/desktop.ts";
import { available } from "../../../packages/checks/controls.ts";
import { allowed } from "../github.tsx";
import { note } from "../diagnostics.ts";
import type { BriefSession } from "./useBrief.ts";

function Install({ session: s }: { session: BriefSession }) {
  const app = s.session!.installation;
  const url = app
    ? "https://github.com/settings/installations/" + app.id
    : "https://github.com/apps/" + encodeURIComponent(config.githubInstall) + "/installations/new";
  return (
    <div className="brief-buttons">
      {!config.simulation && (
        <a href={url} target="_blank" rel="noreferrer">
          {app ? "Review repository access" : "Install the GitHub App"} <ExternalLink />
        </a>
      )}
      <button type="button" onClick={() => void s.recheck()} disabled={!!s.busy}>
        Check access
      </button>
    </div>
  );
}

function Target({ session: s }: { session: BriefSession }) {
  const account = s.session!;
  const [existing, setExisting] = useState(!account.installation?.create);
  const [approved, approve] = useState(false);
  const pending = s.record!.pending;
  const name = pending?.name || s.name;
  const repo = account.owner.login + "/" + name;
  const manual = existing || !account.installation?.create;
  const valid = allowed(name);
  const canSave = !!pending || (valid && (manual ? !!s.target : !!account.installation?.create));
  return (
    <>
      {!pending && (
        <>
          {account.installation?.create && (
            <fieldset className="brief-target">
              <legend>Private repository</legend>
              {[false, true].map((value) => (
                <label key={String(value)}>
                  <input
                    type="radio"
                    checked={manual === value}
                    onChange={() => {
                      setExisting(value);
                      approve(false);
                      s.editName(s.name);
                    }}
                    name="new-repo"
                    disabled={!!s.busy}
                  />
                  {value ? "Use a private repository with just a README" : "Create a new private repository"}
                </label>
              ))}
            </fieldset>
          )}
          {manual && (
            <p>
              Use a new private repository you created under your own account. Initialize it with only a
              README, then give the GitHub App access. We’ll keep that README.{" "}
              {!config.simulation && (
                <a target="_blank" rel="noreferrer" href="https://github.com/new">
                  New repository <ExternalLink />
                </a>
              )}
            </p>
          )}
          <label className="brief-input">
            Repository name
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={80}
              aria-invalid={!valid}
              aria-describedby="brief-name-hint"
              disabled={!!s.busy}
              value={s.name}
              onChange={(e) => {
                s.editName(e.target.value);
                approve(false);
              }}
            />
          </label>
          <p className="brief-hint" id="brief-name-hint">
            {valid
              ? "Use up to 80 characters."
              : "Use up to 80 letters, numbers, periods, hyphens or underscores. Start with a letter or number. Avoid consecutive periods and endings like a period or .git."}
          </p>
          {manual && (
            <button
              disabled={!!s.busy || !valid}
              onClick={() => {
                approve(false);
                void s.inspect();
              }}
            >
              Inspect repository
            </button>
          )}
          {manual && s.target && (
            <details open>
              <summary>Initial README at {s.target.parent.slice(0, 8)}</summary>
              <pre>{s.target.readme}</pre>
            </details>
          )}
        </>
      )}
      {pending && (
        <p role="status">
          There’s an unfinished save for <strong>{repo}</strong>. Check your repository and installation
          before resuming. We’ll look for the original operation.
          {!pending.repo &&
            !pending.submitted &&
            " If creation never started, this will create the named private repository."}
        </p>
      )}
      {canSave && (
        <div className="brief-consent">
          <p>
            <LockKeyhole /> <strong>{repo}</strong> · private
            {(pending?.repo || s.target?.repo) && " · " + (pending?.repo || s.target?.repo)?.branch}
          </p>
          <p>
            Everyone with access can read the committed files. They remain in Git history even after later
            edits. No agent or workflow starts here.
          </p>
          <label>
            <input
              type="checkbox"
              checked={approved}
              onChange={(e) => approve(e.target.checked)}
              disabled={!!s.busy}
            />
            I reviewed both files and approve saving them in this repository.
          </label>
          <button
            className="primary"
            disabled={!!s.busy || !approved}
            onClick={() => {
              approve(false);
              void s.save();
            }}
          >
            <FolderGit2 />
            {pending ? "Resume this save" : manual ? "Add the two files" : "Create repository and save"}
          </button>
        </div>
      )}
      {pending && (
        <details>
          <summary>Choose a different repository</summary>
          <p>
            First check GitHub for a repository or commit that already exists. Forgetting this attempt keeps
            any remote work in place.
          </p>
          <button disabled={!!s.busy} onClick={() => void s.changeTarget()}>
            I checked GitHub. Reset this attempt
          </button>
        </details>
      )}
    </>
  );
}

export function SaveBrief({ session: s }: { session: BriefSession }) {
  const app = s.session?.installation;
  const pending = s.record!.pending;
  const available = config.simulation || !!(config.githubClientId && config.githubInstall);
  return (
    <section className="brief-card">
      <h2>Save privately</h2>
      {!s.session && (
        <>
          <p>
            {pending
              ? "Reconnect as " + pending.owner.login + " to check the original save."
              : "Connect your personal GitHub account to choose a private repository. Your files stay here until you approve the save."}
          </p>
          {available ? (
            <div className="brief-buttons">
              <button className="primary" disabled={!!s.busy} onClick={() => void s.signIn()}>
                {config.simulation ? "Connect demo account" : "Connect GitHub"} <ArrowRight />
              </button>
              {!config.simulation && (
                <button disabled={!!s.busy} onClick={() => void s.signIn("redirect")}>
                  Sign in in this tab
                </button>
              )}
            </div>
          ) : (
            <p className="brief-alert">
              GitHub sign-in is unavailable on this site. Download the files and add them to your own private
              repository.
            </p>
          )}
          <p>Access lasts up to 30 minutes in this tab. You can disconnect at any time between steps.</p>
          {s.busy === "auth" && <button onClick={s.cancel}>Stop waiting</button>}
        </>
      )}
      {s.session && (
        <>
          <div className="brief-buttons">
            <strong>Connected as {s.session.owner.login}</strong>
            <button disabled={!!s.busy} onClick={s.disconnect}>
              Disconnect
            </button>
          </div>
          {app?.contents ? (
            <Target session={s} />
          ) : (
            <p>
              Allow the GitHub App to write repository contents. Select only the repository for this project.
            </p>
          )}
          <Install session={s} />
        </>
      )}
      {!pending && (
        <div className="brief-buttons">
          <button
            disabled={!!s.busy}
            onClick={() => {
              if (s.session) s.disconnect();
              s.clear();
              s.go(2);
            }}
          >
            <ArrowLeft /> Back to review
          </button>
        </div>
      )}
    </section>
  );
}

export function Continue({ session: s }: { session: BriefSession }) {
  const { repo, head } = s.record!.saved!;
  const [copied, show] = useState<"ok" | "manual">();
  const task =
    "Read AGENTS.md and BRIEF.md at commit " +
    head +
    ". Start by proposing the screens, SQL design and test plan. Wait for approval. Work on a branch and return a draft pull request. Do not deploy or start paid jobs.";
  async function copy() {
    await s.run("ideaHandoff", async () => {
      await available(config, "agent");
      try {
        await navigator.clipboard.writeText(task);
        show("ok");
      } catch {
        show("manual");
      }
    });
  }
  return (
    <section className="brief-card">
      <h2>
        <Check /> {config.simulation ? "Demo brief saved" : "Brief saved on GitHub"}
      </h2>
      <p>
        <strong>
          {repo.owner.login}/{repo.name}
        </strong>{" "}
        · {repo.branch} · <code>{head.slice(0, 12)}</code>
      </p>
      <p>
        We saved two documents and disconnected this tab. The project still needs implementation and testing.
      </p>
      {!config.simulation && (
        <a href={repoUrl(repo) + "/tree/" + head} target="_blank" rel="noreferrer">
          View saved commit <ExternalLink />
        </a>
      )}
      <h3>Give the work to an agent</h3>
      <p>
        Choose the private repository in your approved GitHub, Codex or Claude environment. Review access and
        costs there before starting. Copying instructions doesn’t start a task.
      </p>
      <div className="brief-buttons">
        <button className="primary" disabled={!!s.busy} onClick={() => void copy()}>
          <Copy /> Copy agent instructions
        </button>
        {copied === "ok" && <span role="status">Instructions copied</span>}
      </div>
      {copied === "manual" && (
        <label className="brief-input">
          Copy these instructions
          <textarea rows={6} readOnly value={task} onFocus={(e) => e.target.select()} />
        </label>
      )}
      <h3>Build it yourself</h3>
      <p>
        Open the repository’s current default branch in Codespaces or clone it in VS Code. Check the commit
        above before working. Codespaces can incur compute and storage charges.
      </p>
      {config.simulation ? (
        <p>External project links are disabled in simulation.</p>
      ) : (
        <a
          href={codespace(repo)}
          onClick={() => note("codespaces", "manual")}
          target="_blank"
          rel="noreferrer"
        >
          Open in Codespaces <ExternalLink />
        </a>
      )}
    </section>
  );
}
