import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowLeft,
  Check,
  ChevronRight,
  Database,
  Download,
  FileText,
  FolderGit2,
  LockKeyhole,
  Pencil,
  ShieldCheck,
} from "lucide-react";
import { config, githubEnabled } from "../../config.ts";
import { possibleCredential } from "../../../packages/checks/private-text.ts";
import { choice } from "../../../packages/ideas/brief.ts";
import { SimulationLabel } from "../provider-mode.tsx";
import { BriefEvents } from "../recent-events.tsx";
import { shareMetrics, sharingMetrics, supportFile } from "../diagnostics.ts";
import type { BriefBook } from "./record.ts";
import { type BriefSession, type Callback, useBrief } from "./useBrief.ts";
import { SaveBrief, Continue } from "./save.tsx";
import "./ideas.css";

export { openBrief } from "./record.ts";

function Editor({ session: s, book }: { session: BriefSession; book: BriefBook }) {
  const [idea, set] = useState(s.record?.idea ?? book.initial);
  const sample = choice(idea.template);
  const goal = possibleCredential(idea.goal, "prose");
  const examples = possibleCredential(idea.acceptance, "prose");
  return (
    <form
      className="brief-card"
      onSubmit={(e) => {
        e.preventDefault();
        void s.review(idea);
      }}
    >
      <h2>Describe your app</h2>
      <p>
        {idea.template === "custom"
          ? "Describe your idea here. Text in the template gallery stays on that page."
          : "Adapt the suggested goal and examples to the way your team works."}
      </p>
      <label className="brief-input">
        What should it do?
        <textarea
          rows={3}
          aria-invalid={!!goal}
          aria-describedby={s.error && goal ? "idea-review-error" : undefined}
          value={idea.goal}
          disabled={!!s.busy}
          maxLength={2000}
          required
          autoComplete="off"
          placeholder="For example, let volunteers sign up for an available shift."
          onChange={(e) => {
            s.clear();
            set({ ...idea, goal: e.target.value });
          }}
        />
      </label>
      <label className="brief-input">
        How will you know it works?
        <textarea
          rows={6}
          aria-invalid={!!examples}
          aria-describedby={s.error && examples ? "idea-review-error" : undefined}
          value={idea.acceptance}
          disabled={!!s.busy}
          maxLength={2000}
          autoComplete="off"
          required
          onChange={(e) => {
            s.clear();
            set({ ...idea, acceptance: e.target.value });
          }}
        />
      </label>
      {s.error && (
        <p role="alert" className="brief-alert" id="idea-review-error">
          {goal ? "Goal, line " + goal.line + ". " : examples ? "Examples, line " + examples.line + ". " : ""}
          {s.error}
        </p>
      )}
      <p className="brief-hint">
        Use fictional examples and leave out private data, passwords and connection strings. Up to 2,000
        characters per field.
      </p>
      <p>
        <LockKeyhole /> Review keeps a copy in this browser profile. Changes before review are lost on reload.
      </p>
      <div className="brief-buttons">
        <button type="submit" className="primary" disabled={!!s.busy}>
          Review files <ArrowRight />
        </button>
        {s.record ? (
          <button
            type="button"
            disabled={!!s.busy}
            onClick={() => {
              s.clear();
              s.go(2);
            }}
          >
            Discard edits
          </button>
        ) : (
          <a href={config.hub + "templates/" + (sample.id === "custom" ? "" : sample.id + "/")}>
            Back to templates
          </a>
        )}
      </div>
    </form>
  );
}

function Files({ session: s }: { session: BriefSession }) {
  const [name, select] = useState("BRIEF.md");
  return (
    <section className="brief-card">
      <h2>Review the two files</h2>
      <p>
        Read the exact Markdown that goes into the repository. Check the instructions before sharing the
        project with an agent.
      </p>
      <div className="brief-docs" role="group" aria-label="Project files">
        {["BRIEF.md", "AGENTS.md"].map((path) => (
          <button key={path} type="button" aria-pressed={name === path} onClick={() => select(path)}>
            <FileText />
            {path}
          </button>
        ))}
      </div>
      <pre className="brief-preview" role="region" aria-label={name + " contents"} tabIndex={0} key={name}>
        {s.record!.files[name]}
      </pre>
    </section>
  );
}

function Review({ session: s }: { session: BriefSession }) {
  return (
    <section className="brief-card">
      <h2>Ready to share?</h2>
      <p>
        These files describe the project and how to test it. The repository will still need code. Preview,
        automated checks and Azure deployment are unavailable for briefs.
      </p>
      {s.volatile && (
        <p role="alert" className="brief-alert">
          This browser couldn’t store the reviewed files. Download them before leaving. You can try reviewing
          again after enabling storage.
        </p>
      )}
      {!githubEnabled ? (
        <>
          <p>
            GitHub is unavailable on this site. Take the two files to an editor or private repository of your
            choice.
          </p>
          <button className="primary" onClick={s.exportFiles}>
            <Download /> Download ZIP
          </button>
        </>
      ) : (
        !s.volatile && (
          <button
            className="primary"
            onClick={() => {
              s.clear();
              s.go(3);
            }}
          >
            Continue to GitHub <ArrowRight />
          </button>
        )
      )}
      <button
        onClick={() => {
          s.clear();
          s.go(1);
        }}
      >
        <ArrowLeft /> Edit brief
      </button>
    </section>
  );
}

function About({ book }: { book: BriefBook }) {
  const entry = choice(book.initial.template);
  return (
    <section className="brief-card brief-about">
      <div className="brief-heading">
        <span>
          <FolderGit2 />
        </span>
        <div>
          <h2>{entry.title}</h2>
          <p>{entry.stack}</p>
        </div>
      </div>
      {entry.feature.map((item) => (
        <p key={item}>{item}</p>
      ))}
      <hr />
      <h3>What you’ll get</h3>
      <p>
        <strong>BRIEF.md</strong> contains your goal, acceptance examples and suggested stack.
      </p>
      <p>
        <strong>AGENTS.md</strong> asks for a plan, tests and a draft pull request for you to review.
      </p>
      <p>
        {githubEnabled
          ? "Download both without signing in or save them in a private repository."
          : "Download both files as a ZIP."}{" "}
        This creates a starting brief only.
      </p>
      {entry.id === "task-board" && (
        <a href="/?template=task-board&variant=react-dab">
          Try the runnable task board <ChevronRight />
        </a>
      )}
    </section>
  );
}

function Tools({ s, locked }: { s: BriefSession; locked: boolean }) {
  const [sharing, update] = useState(sharingMetrics);
  return (
    <div className="brief-tools">
      {s.record && s.step !== 1 && (locked || s.step !== 2 || githubEnabled) && (
        <button onClick={s.exportFiles}>
          <Download /> Download ZIP
        </button>
      )}
      <details>
        <summary>Diagnostics and local data</summary>
        <p>
          Download a report of actions, durations and error categories. It leaves out the text, repository and
          account.
        </p>
        {config.diagnostics && (
          <label>
            <input
              type="checkbox"
              checked={sharing}
              onChange={(e) => {
                shareMetrics(e.target.checked);
                update(sharingMetrics());
              }}
            />
            Share these measurements for this visit
          </label>
        )}
        <button onClick={() => supportFile("brief")}>Download diagnostics</button>
        <BriefEvents />
        {s.record && !s.volatile && (
          <details>
            <summary>Remove local copy</summary>
            <p>
              Delete this browser’s saved brief, recovery details and any local simulation. GitHub keeps the
              repository and commit history. Check any unfinished save before continuing.
            </p>
            <button disabled={!!s.busy} onClick={() => void s.forget()}>
              Remove this local copy
            </button>
          </details>
        )}
      </details>
    </div>
  );
}

export function BriefWorkspace({ start, callback }: { start: BriefBook; callback?: Callback }) {
  const s = useBrief(start, callback);
  const step = s.step;
  const local = !githubEnabled && step <= 2;
  const heading = useRef<HTMLHeadingElement>(null);
  const prior = useRef(step);
  useEffect(() => {
    if (prior.current !== step) {
      prior.current = step;
      heading.current?.focus();
      window.scrollTo({ top: 0 });
    }
  }, [step]);
  return (
    <div className="brief-page">
      <header>
        <div>
          <a href={config.hub + "templates/"}>
            <Database /> Azure SQL Developer Hub
          </a>
          <SimulationLabel />
          <a href={config.hub + "templates/"}>Templates</a>
        </div>
      </header>
      <main>
        <h1 ref={heading} tabIndex={-1}>
          {local ? "Create a project brief" : "Build on GitHub"}
        </h1>
        <p>
          {!start.locked && start.initial.template !== "custom" ? (
            <>
              <strong>{choice(start.initial.template).title}</strong> · {choice(start.initial.template).stack}
            </>
          ) : (
            "Start with a project brief, then choose where to write the code."
          )}
        </p>
        <ol className="brief-progress" aria-label="Project progress">
          {(local
            ? ["Describe", "Review and download"]
            : ["Describe", "Review", "Save privately", "Continue"]
          ).map((label, i) => (
            <li key={label} aria-current={step === i + 1 ? "step" : undefined}>
              <span>{i + 1 < step ? <Check /> : i + 1}</span>
              {label}
            </li>
          ))}
        </ol>
        {start.locked && (
          <p className="brief-alert" role="alert">
            {start.finding
              ? "Possible credential in " +
                start.finding.path +
                " on line " +
                start.finding.line +
                ". The ZIP includes the original files. Remove any private values before sharing or "
              : "This brief was reviewed with a different version of the template. Download the original files or "}
            <a href={config.hub + "templates/"}>start a fresh brief</a>.
          </p>
        )}
        {s.error && (step !== 1 || start.locked) && (
          <p className="brief-alert" role="alert">
            {s.error}
          </p>
        )}
        {s.busy && (
          <p className="brief-status" role="status">
            {s.busy === "auth"
              ? "Waiting for GitHub…"
              : s.busy === "ideaSave"
                ? "Saving the reviewed files…"
                : "Checking the project…"}
          </p>
        )}
        <div className="brief-layout">
          {start.locked ? (
            <Files session={s} />
          ) : step === 1 ? (
            <Editor session={s} book={start} />
          ) : step === 2 ? (
            <Files session={s} />
          ) : step === 3 ? (
            <SaveBrief session={s} />
          ) : (
            <Continue session={s} />
          )}
          <aside aria-label="Project options">
            {start.locked ? null : step === 1 ? (
              <About book={start} />
            ) : step === 2 ? (
              <Review session={s} />
            ) : (
              <div className="brief-card">
                <h2>
                  <ShieldCheck /> Reviewed files
                </h2>
                <p>BRIEF.md and AGENTS.md</p>
                <details>
                  <summary>
                    <Pencil /> Inspect files
                  </summary>
                  <Files session={s} />
                </details>
              </div>
            )}
            <Tools s={s} locked={!!start.locked} />
          </aside>
        </div>
      </main>
    </div>
  );
}
