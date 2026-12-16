import { CircleAlert, Check } from "lucide-react";
import { uiRoot, modelPath } from "../../packages/compiler/model.ts";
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

export function TypeReview() {
  const { types, code, show, navigate } = useWorkspace();
  const close = () => show(null);
  const { state } = types;
  const done = state.status === "done" ? state.findings : undefined;
  return (
    <Modal title="App type check" wide close={close}>
      <div className="stack type-report">
        <p>
          Check the current React and TypeScript files in this browser. Your source stays here. Editing the
          draft clears this result.
        </p>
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
                <button
                  className="type-jump"
                  onClick={() => {
                    close();
                    code(issue.file, issue.line, issue.column);
                  }}
                >
                  <span>
                    <bdi>{issue.file.slice(uiRoot.length)}</bdi> · line {issue.line}, column {issue.column}
                  </span>
                  <span>
                    TS{issue.code} · <bdi>{issue.message}</bdi>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {done && done.fields.length > 0 && (
          <section className="stack small">
            <h3>Check task fields</h3>
            <p>
              TypeScript allows dynamic task fields. These names are missing from the current model. Check the
              spelling in Code or add a field in Data. Showing up to ten references.
            </p>
            <ol aria-label="Task fields to review" className="type-errors stack small">
              {done.fields.map((issue, i) => (
                <li key={i}>
                  <button
                    className="type-jump"
                    onClick={() => {
                      close();
                      code(issue.file, issue.line, issue.column);
                    }}
                  >
                    <span>
                      <bdi>{issue.file.slice(uiRoot.length)}</bdi> · line {issue.line}, column {issue.column}
                    </span>
                    <span>
                      <bdi>{issue.field}</bdi>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="line">
              <button
                onClick={() => {
                  close();
                  navigate("data");
                }}
              >
                Open Data
              </button>
            </div>
          </section>
        )}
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
