import { useState } from "react";
import type { Files } from "../../packages/contracts/index.ts";
import type { TypeState } from "./useTypes.ts";
import type { Findings, TypeProblem } from "../../packages/compiler/typecheck.ts";
import { CircleAlert, Check } from "lucide-react";
import { note } from "./diagnostics.ts";
import { editable, uiRoot, modelPath } from "../../packages/compiler/model.ts";
import { Modal, useWorkspace } from "./workspace.tsx";

export function TypeCheckButton() {
  const { types, show } = useWorkspace();
  const { state } = types;
  const count = state.status === "done" ? state.findings.total : 0;
  const advice = state.status === "done" && state.findings.fields.length > 0;
  const label =
    state.status === "running"
      ? "Checking types…"
      : state.status === "done"
        ? count
          ? count + (count === 1 ? " type error" : " type errors")
          : advice
            ? "Review field names"
            : "Types passed"
        : state.status === "failed"
          ? "Type check unavailable"
          : state.status === "model"
            ? "Model needs repair"
            : "Check types";
  return (
    <button
      className={"link type-outcome" + (count ? " error" : "")}
      onClick={() => {
        if (state.status === "ready" || state.status === "stopped") types.run();
        show("types");
      }}
    >
      {state.status === "done" && (count || advice ? <CircleAlert /> : <Check />)}
      {label}
    </button>
  );
}

const failure = {
  network: "Couldn’t load the type library. Check your connection and try again.",
  integrity: "The library does not match the workspace. Save your work, then reload the page.",
  timeout: "The check took too long. Try again or run the exported project checks.",
  unavailable: "The TypeScript worker stopped. Retry or check the downloaded project.",
};

type Issue = TypeProblem | Findings["fields"][number];
type Target =
  | { files: Files }
  | { jump: (issue: Issue) => void; data: () => void; suggest: (issue: TypeProblem) => void };

function Location({ issue, target }: { issue: Issue; target: Target }) {
  const [open, toggle] = useState(false);
  const label = (
    <>
      <span>
        <bdi>{issue.file.slice(uiRoot.length)}</bdi> · line {issue.line}, column {issue.column}
      </span>
      <span>
        {"code" in issue ? (
          <>
            TS{issue.code} · <bdi>{issue.message}</bdi>
          </>
        ) : (
          <bdi>{issue.field}</bdi>
        )}
      </span>
    </>
  );
  if ("jump" in target)
    return (
      <button className="type-jump" onClick={() => target.jump(issue)}>
        {label}
      </button>
    );
  return (
    <details className="type-excerpt" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>{label}</summary>
      {open && <SourceLines source={target.files[issue.file]} issue={issue} />}
    </details>
  );
}

// Render text only and keep very long lines bounded around the diagnostic.
// The compiler's line and column are one-based UTF-16 positions.
function SourceLines({ source, issue }: { source: string; issue: Issue }) {
  const lines = source.split(/\r\n?|[\n\u2028\u2029]/);
  const start = Math.max(0, issue.line - 3);
  return (
    <pre tabIndex={0} aria-label="Read-only source excerpt">
      {lines.slice(start, issue.line + 2).map((line, i) => {
        const n = start + i + 1;
        const point = n === issue.line;
        const left = point ? Math.max(0, issue.column - 1 - 90) : 0;
        const text =
          (left > 0 ? "…" : "") + line.slice(left, left + 180) + (line.length > left + 180 ? "…" : "");
        return (
          <span key={n} className={point ? "type-line" : ""}>
            {n}
            {"  "}
            <bdi dir="ltr">{text}</bdi>
            {"\n"}
          </span>
        );
      })}
    </pre>
  );
}

export function TypeResults({ state, target }: { state: TypeState; target: Target }) {
  const done = state.status === "done" ? state.findings : undefined;
  return (
    <>
      <div role="status" className="stack small">
        {state.status === "running" && <p>Checking types… This can take a few seconds.</p>}
        {state.status === "ready" && <p>Run a check for this draft.</p>}
        {state.status === "stopped" && <p>Type check stopped.</p>}
        {state.status === "model" && <p className="warning">Repair the model before checking types.</p>}
        {state.status === "failed" && <p className="warning">{failure[state.reason]}</p>}
        {done && (
          <p className="line">
            {done.total === 0 ? (
              <>
                <Check />
                No type errors in the app source.
              </>
            ) : (
              <>
                <CircleAlert />
                {done.total} {done.total === 1 ? "type error" : "type errors"} in the app source.
                {done.total > done.problems.length && " Showing the first " + done.problems.length + "."}
              </>
            )}
          </p>
        )}
      </div>

      {done && done.total > 0 && (
        <ol aria-label="Type errors" className="type-errors stack small">
          {done.problems.map((issue, i) => (
            <li key={i}>
              <Location issue={issue} target={target} />
              {"suggest" in target && editable(issue.file) && issue.file.startsWith(uiRoot) && (
                <button
                  className="link"
                  onClick={() => target.suggest(issue)}
                  aria-label={
                    "Ask an agent about TS" +
                    issue.code +
                    " on line " +
                    issue.line +
                    " of " +
                    issue.file.slice(uiRoot.length)
                  }
                >
                  Ask an agent about TS{issue.code}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {done && done.fields.length > 0 && (
        <section className="stack small">
          <h3>Check task fields</h3>
          <p>
            TypeScript allows dynamic task fields. These names are missing from this version of the model.{" "}
            {"jump" in target
              ? "Check the spelling in Code or add a field in Data."
              : "Review the spelling and model before merging."}{" "}
            Showing up to ten references.
          </p>
          <ol aria-label="Task fields to review" className="type-errors stack small">
            {done.fields.map((issue, i) => (
              <li key={i}>
                <Location issue={issue} target={target} />
              </li>
            ))}
          </ol>
          {"jump" in target && (
            <div className="line">
              <button onClick={target.data}>Open Data</button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

export function TypeReview() {
  const { types, code, show, navigate } = useWorkspace();
  const close = () => show(null);
  const { state } = types;
  return (
    <Modal title="App type check" wide close={close}>
      <div className="stack type-report">
        <p>
          Check the current React and TypeScript files in this browser. Your source stays here. Editing the
          draft clears this result.
        </p>

        <TypeResults
          state={state}
          target={{
            suggest(issue) {
              note("typeSuggestion", "pass");
              show("agent", { kind: "type-error", path: issue.file, line: issue.line, code: issue.code });
            },
            jump(issue) {
              close();
              code(issue.file, issue.line, issue.column);
            },
            data() {
              close();
              navigate("data");
            },
          }}
        />
        <p className="caption">
          This check covers supported app imports. Run verification on the saved revision to check the
          complete build, tests and SQL.
        </p>
        <div className="line">
          {state.status === "running" ? (
            <button onClick={types.stop}>Cancel check</button>
          ) : state.status === "model" ? (
            <button
              onClick={() => {
                close();
                code(modelPath);
              }}
            >
              Open model
            </button>
          ) : (
            <button onClick={types.run}>{state.status === "ready" ? "Check types" : "Run again"}</button>
          )}
          <button className="primary" onClick={close}>
            {state.status === "running" ? "Continue editing" : "Done"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
