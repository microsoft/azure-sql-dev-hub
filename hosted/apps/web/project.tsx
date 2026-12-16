import { useState, type ReactNode } from "react";
import {
  Check,
  Download,
  PackageOpen,
  ClipboardPenLine,
  Pencil,
  Sparkles,
  Database,
  Palette,
  ExternalLink,
} from "lucide-react";
import { checkLabels, runProjectChecks } from "../../packages/preview-data/project-checks.ts";
import { useWorkspace } from "./workspace.tsx";
import { note } from "./diagnostics.ts";
import { useRemote } from "./remote.tsx";
import { projectName } from "./project-name.ts";
import { config, githubEnabled } from "../config.ts";
import { taskTitle } from "./task-title.ts";
import { taskLabels } from "./agent-run.tsx";
import { names } from "../../packages/agent-handoff/request.ts";
import { TypeCheckButton } from "./types.tsx";
import { labels } from "./verification.tsx";
import { ProjectRelease, cloudLabel } from "./project-release.tsx";
import { cardPath } from "../../packages/compiler/model.ts";

const stages = ["Set up", "Build", "Make it yours", "Run and debug", "Secure", "Ship"];
const guidance = [
  [
    "Start with the browser",
    "This workspace validates a versioned starter and stores edits on this device. You can export the whole project at any time.",
  ],
  [
    "Run the starter",
    "The app runs in an isolated frame with synthetic data. Try adding a task and moving it to another stage.",
  ],
  ["Make it yours", "Edit the app directly or prepare an agent task for review."],
  [
    "Run and debug",
    "Use the source editor to fix a problem. Check SQL behavior in the generated project's separate test suite.",
  ],
  [
    "Secure your app",
    "Before a test deployment, review the owner account, sign-in, runtime grants and network access. Use synthetic data only.",
  ],
  [
    githubEnabled ? "Ship to a test environment" : "Take your work with you",
    githubEnabled
      ? "Save your changes to GitHub. Deployment has its own review step and requires a qualified Azure environment."
      : "Check the files and download a ZIP. Open it in VS Code or add the project to your own private repository.",
  ],
] as const;

function Card({
  icon,
  title,
  text,
  label,
  action,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  label: string;
  action: () => void;
}) {
  return (
    <article className="panel card">
      {icon}
      <h3>{title}</h3>
      <p>{text}</p>
      <button className="link" onClick={action}>
        {label}
      </button>
    </article>
  );
}

export function Project({ children }: { children?: ReactNode }) {
  const { model, modelError, preview, download, show, navigate, code, files, types } = useWorkspace();
  const { project } = useRemote();
  const { saved, pending, check, task, proposal, lastProposal, environment } = project;
  const title = task && saved && taskTitle(saved);
  const [stage, setStage] = useState(2);
  const [proof, setProof] = useState<{ source: typeof files; results: boolean[] }>();
  async function checkSamples() {
    types.run();
    if (modelError) {
      setProof(undefined);
      note("sampleCheck", "blocked", "invalid");
      return;
    }
    const start = performance.now();
    try {
      const results = await runProjectChecks(model.fields);
      const passed = results.length === checkLabels.length && results.every(Boolean);
      setProof({ source: files, results });
      note(
        "sampleCheck",
        passed ? "pass" : "fail",
        passed ? "none" : "validation",
        performance.now() - start,
      );
    } catch {
      setProof({ source: files, results: [] });
      note("sampleCheck", "fail", "runtime", performance.now() - start);
    }
  }
  return (
    <section className="project content">
      <div className="project-inner stack">
        <div className="line">
          <h1>{projectName(model.businessName)} task board</h1>
          <button className="push" onClick={() => navigate("design")}>
            Open preview
          </button>
          <button onClick={() => navigate("changes")}>Changes</button>
          <button onClick={() => show("desktop")}>Continue in VS Code</button>
          {(githubEnabled || saved) && <button onClick={() => show("codespaces")}>Open in Codespaces</button>}
        </div>
        <p>Team task board · React, TypeScript and Data API builder</p>
        <div className="line status-line">
          <span className="badge">
            This browser ·{" "}
            {preview.healthy
              ? "Running on samples"
              : preview.loading
                ? "Building preview"
                : preview.paused
                  ? "Preview paused"
                  : "Check preview"}
          </span>
          <span className="badge">{cloudLabel(project)}</span>
        </div>
        {(saved || pending) && (
          <section className="panel line">
            <div>
              <h3>
                {config.simulation ? "Simulation · " : ""}
                {pending ? "Save in progress" : saved?.repo.owner.login + "/" + saved?.repo.name}
              </h3>
              {saved && (
                <p>
                  <code>{saved.head.slice(0, 12)}</code> ·{" "}
                  {check ? labels[check.result] : "Verification not started"}
                </p>
              )}
            </div>
            <button className="push" onClick={() => show("publish")}>
              {pending ? "Resume save" : "Open saved project"}
            </button>
          </section>
        )}
        <ProjectRelease />
        {task && (
          <section className="panel line agent-card">
            <div>
              <h3>
                {config.simulation ? "Simulation · " : ""}
                {names[task.provider]}
              </h3>
              {title && (
                <p>
                  <bdi>{title}</bdi>
                </p>
              )}
              <p>
                {task.state === "completed" && proposal ? "Task complete" : taskLabels[task.state]}
                {proposal && (
                  <>
                    {" "}
                    · PR #{proposal.number} ·{" "}
                    {proposal.reviewedSha ? "Workspace review recorded" : "Last inspected"} at{" "}
                    <code>{proposal.headSha.slice(0, 12)}</code>
                  </>
                )}
              </p>
              <p className="caption">
                Base <code>{task.baseSha.slice(0, 12)}</code> ·{" "}
                {task.providerTaskId ? "Task checked" : "Recorded"}{" "}
                <time dateTime={task.observedAt}>{new Date(task.observedAt).toLocaleString()}</time>
              </p>
            </div>
            <button className="push primary" onClick={() => show("agent")}>
              Open agent work
            </button>
          </section>
        )}
        {lastProposal && lastProposal.mergedSha === saved?.head && (
          <p>
            Reviewed pull request #{lastProposal.number} ·{" "}
            {lastProposal.verifiedSha ? "Merged revision checked" : "Verify the merged revision in Publish"}
          </p>
        )}
        {children}
        <div className="stages">
          {stages.map((title, i) => (
            <button key={title} aria-pressed={stage === i} onClick={() => setStage(i)}>
              <span>{preview.healthy && i < 2 ? <Check /> : i + 1}</span>
              {title}
            </button>
          ))}
        </div>
        <div className="project-body">
          <div className="stack">
            <div>
              <h2>{guidance[stage][0]}</h2>
              <p>{guidance[stage][1]}</p>
            </div>
            {stage === 2 ? (
              <div className="cards">
                <Card
                  icon={<Pencil />}
                  title="Rename the business"
                  text={
                    projectName(model.businessName) === model.businessName
                      ? "Now " + model.businessName + " on every screen."
                      : "Review the business name in Design before sharing."
                  }
                  label="Edit name"
                  action={() => document.getElementById("business")?.focus()}
                />
                <Card
                  icon={<Database />}
                  title="Add a field"
                  text="Add a nullable field to the task card, form and database."
                  label="Add field"
                  action={() => navigate("data")}
                />
                <Card
                  icon={<Palette />}
                  title="Change the look"
                  text="Choose an app color or edit the theme stylesheet."
                  label="Open design"
                  action={() => navigate("design")}
                />
                <Card
                  icon={<ClipboardPenLine />}
                  title="Add a form"
                  text="Turn a problem report into a task. Try it here or copy the brief."
                  label="Ask an agent"
                  action={() => show("agent", { kind: "problem" })}
                />
                <Card
                  icon={<PackageOpen />}
                  title="Try a change"
                  text="Try a form, equipment loans, a due date list or a reference field."
                  label="Try an example"
                  action={() => show("examples")}
                />
                <Card
                  icon={<Sparkles />}
                  title="Ask for a new view"
                  text={
                    githubEnabled
                      ? "Prepare a reviewed request for a hosted coding agent."
                      : "Write a brief to copy to your own editor."
                  }
                  label="Build with an agent"
                  action={() => show("agent")}
                />
                <Card
                  icon={<ExternalLink />}
                  title="Edit a component"
                  text="Change real TSX and see the result in the preview."
                  label="Edit the card"
                  action={() => code(cardPath)}
                />
                <Card
                  icon={<Download />}
                  title="Keep a local copy"
                  text="Get the project, SQL migrations and instructions."
                  label="Download project"
                  action={download}
                />
              </div>
            ) : (
              <div className="panel line">
                {stage === 0 && <button onClick={download}>Download project</button>}
                {stage === 1 && <button onClick={() => navigate("design")}>Try the board</button>}
                {stage === 3 && (
                  <>
                    <button onClick={() => navigate("code")}>Open code</button>
                    <button onClick={() => show("diagnostics")}>Diagnostics</button>
                  </>
                )}
                {stage === 4 && (
                  <>
                    <button onClick={() => navigate("api")}>Inspect permissions</button>
                    <button onClick={() => code("db/grants.sql")}>Review SQL grants</button>
                  </>
                )}
                {stage === 5 && (
                  <button className="primary" onClick={() => show("publish")}>
                    {githubEnabled ? "Publish" : "Export"}
                  </button>
                )}
              </div>
            )}
          </div>
          <aside className="stack">
            <section className="panel stack small">
              <div className="line">
                <h2>Check it works</h2>
                <button className="push" onClick={checkSamples}>
                  Run checks
                </button>
              </div>
              <div className="test-row">
                Current app source
                <TypeCheckButton />
              </div>
              <p className="caption">
                These checks use your model and the current starter's sample client. They run separately from
                your edited UI and database.
              </p>
              {modelError && <p className="warning">Repair the model to run the sample checks.</p>}
              {checkLabels.map((label, i) => (
                <div key={i} className="test-row">
                  {label}
                  <span className={"badge " + (proof?.source === files && proof.results[i] ? "success" : "")}>
                    {modelError
                      ? "Model needs repair"
                      : proof?.source === files
                        ? !proof.results.length
                          ? "Unavailable"
                          : proof.results[i]
                            ? "Pass on sample data"
                            : "Failed"
                        : "Ready to test"}
                  </span>
                </div>
              ))}
              {proof?.source === files && (
                <p role="status" className="caption">
                  {proof.results.length === 0
                    ? "Could not run the sample. Try again or reopen this draft."
                    : proof.results.every(Boolean)
                      ? "Sample checks passed. Review source and deployment checks separately."
                      : "A sample check failed. Inspect the model and try a sample command in API."}
                </p>
              )}
              <button className="link" onClick={() => navigate("api", "task-commands")}>
                Explore task commands
              </button>
              <div className="test-row">
                Save, reload and remove a task in your deployed app
                <span className="badge">{environment ? cloudLabel(project) : "Requires Azure SQL"}</span>
              </div>
            </section>
            <div className="panel stack small">
              <h2>Tools</h2>
              {!environment && (
                <button className="link" onClick={() => show("manage")}>
                  Manage resources
                </button>
              )}
              <button className="link" onClick={() => navigate("data")}>
                Data model and sample rows
              </button>
              <button className="link" onClick={() => navigate("api")}>
                API and permissions
              </button>
              <button className="link" onClick={() => show("diagnostics")}>
                Diagnostics and privacy
              </button>
              <button className="link" onClick={() => show("restore")}>
                Open a project ZIP
              </button>
              <button className="link" onClick={() => show("drafts")}>
                Browse local drafts
              </button>
              <button className="link" onClick={() => show("new")}>
                New local draft
              </button>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
