import { useLayoutEffect, useRef } from "react";
import type { Task } from "../../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import type { Trial, Turn } from "../../packages/preview-data/commands.ts";

function changes(before: Task | undefined, after: Task | undefined) {
  return Object.keys(after ?? before ?? {}).filter((k) => before?.[k] !== after?.[k]);
}
function display(value: Task[string] | undefined) {
  if (value === undefined) return "—";
  if (value === null) return <span className="caption">null</span>;
  return String(value);
}
function summary({ turns }: Trial) {
  switch (turns.at(-1)!.receipt.code) {
    case "request_id_conflict":
      return "Second request rejected · ID already used";
    case "version_conflict":
      return "Your request was rejected · Newer version saved";
    case "invalid_request":
      return "Request rejected · Check required fields";
    case "access_denied":
      return "Request rejected · Access denied";
    case "applied":
      return turns.length === 2 ? "Two requests · One change" : "One request · One change";
  }
}
function explain(turn: Turn, replay: boolean) {
  switch (turn.receipt.code) {
    case "request_id_conflict":
      return "This ID already belongs to a different request. Start a new change with a fresh ID.";
    case "version_conflict":
      return "The task has changed. Refresh it and review the newer version before trying again.";
    case "access_denied":
      return "The signed-in caller cannot write this board.";
    case "invalid_request":
      return "This request is missing a required field. Correct the task before saving.";
    case "applied":
      if (replay) return "Same receipt. Retrying the identical request made no second change.";
      return turn.row
        ? "Task #" + turn.receipt.id + " saved at version " + turn.receipt.version + "."
        : "Task #" + turn.receipt.id + " removed.";
  }
}
export function CommandResult({ result }: { result: Trial }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [result]);
  return (
    <section className="sample-result stack small" aria-label="Sample results">
      <h3 ref={heading} tabIndex={-1}>
        {summary(result)}
      </h3>
      <p className="caption">This sample models DAB. Check the receipt code even on HTTP 201.</p>
      {result.turns.map((turn, i) => {
        const before = i === 0 ? result.before : result.turns[i - 1].row;
        const changed = changes(before, turn.row);
        const replay =
          i > 0 &&
          turn.receipt.code === "applied" &&
          turn.input.requestId === result.turns[0].input.requestId;
        return (
          <article className="sample-turn stack small" key={i}>
            <h4>
              {i + 1}. {turn.label}
            </h4>
            <div className="line">
              <span className="badge">HTTP 201</span>
              <code className={turn.receipt.code === "applied" ? "sample-success" : "error"}>
                {turn.receipt.code}
              </code>
            </div>
            <p>{explain(turn, replay)}</p>
            {changed.length ? (
              <table aria-label={"Row changes after request " + (i + 1)}>
                <thead>
                  <tr>
                    <th>Column</th>
                    <th>Before</th>
                    <th>After</th>
                  </tr>
                </thead>
                <tbody>
                  {changed.map((key) => (
                    <tr key={key}>
                      <th scope="row">
                        <code>{key}</code>
                      </th>
                      <td>{display(before?.[key])}</td>
                      <td>{display(turn.row?.[key])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="caption">No row change.</p>
            )}
            <details>
              <summary>Response and row</summary>
              <pre aria-label={"Response " + (i + 1)}>
                {JSON.stringify({ value: [turn.receipt] }, null, 2)}
              </pre>
              {turn.row ? (
                <pre aria-label={"Row " + (i + 1)}>{JSON.stringify(turn.row, null, 2)}</pre>
              ) : (
                <p>No row in this sample.</p>
              )}
            </details>
          </article>
        );
      })}
    </section>
  );
}
