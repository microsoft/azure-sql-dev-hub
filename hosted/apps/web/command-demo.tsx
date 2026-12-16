import { useMemo, useState } from "react";
import { sample } from "../../templates/task-board/react-dab/dab/ui/src/data/fixture.ts";
import { stages } from "../../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import {
  prepare,
  runSample,
  scenarios,
  startingRow,
  startEditing,
  type Action,
  type Scenario,
  type Trial,
} from "../../packages/preview-data/commands.ts";
import { Modal, useWorkspace } from "./workspace.tsx";
import { CommandFields } from "./command-fields.tsx";
import { CommandResult } from "./command-result.tsx";
import { note } from "./diagnostics.ts";
import "./command-demo.css";

const descriptions: Record<Scenario, string> = {
  once: "Send the displayed command to a fresh copy of the sample rows.",
  replay: "Repeat the identical command and compare both receipts.",
  stale: "Another editor saves first. Try the original version and inspect the conflict.",
  reuse: "Reuse the first request ID with different values and compare the results.",
  invalid: "Leave the title out of the payload to see a rejected write.",
};

export function CommandDemo({ close }: { close: () => void }) {
  const { model, modelError, files } = useWorkspace();
  const [initial] = useState(files);
  // Background updates can re-parse an identical model. Keep the request IDs
  // stable until the visitor changes the command or leaves the dialog.
  const [fields] = useState(model.fields);
  const [board] = useState(() => sample().board);
  const [action, setAction] = useState<Action>("update");
  const [scenario, setScenario] = useState<Scenario>("once");
  const [row, setRow] = useState(() => startingRow(fields, board, board.tasks[0].id));
  const [values, setValues] = useState(() => startEditing(row));
  const [result, setResult] = useState<Trial>();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const plan = useMemo(
    () => prepare(board, fields, row, values, action, scenario),
    [board, fields, row, values, action, scenario],
  );
  function clear() {
    setFailed(false);
    setResult(undefined);
  }
  function select(id: number) {
    clear();
    const next = startingRow(fields, board, id);
    setRow(next);
    setValues(startEditing(next));
  }
  function change(next: Action) {
    setAction(next);
    if ((next === "create" && scenario === "stale") || (next === "delete" && scenario === "invalid"))
      setScenario("once");
    select(next === "create" ? 0 : row.id || board.tasks[0].id);
  }
  async function run() {
    if (working || !plan || modelError || files !== initial) return;
    setWorking(true);
    const start = performance.now();
    try {
      const trial = await runSample(fields, plan);
      setResult(trial);
      setFailed(false);
      note("sampleCommand", "pass", "none", performance.now() - start);
    } catch {
      setResult(undefined);
      setFailed(true);
      note("sampleCommand", "fail", "runtime", performance.now() - start);
    } finally {
      setWorking(false);
    }
  }
  return (
    <Modal title="Try a write" close={close} wide>
      {modelError || files !== initial ? (
        <p className="warning" role="alert">
          Check the current model and reopen the sample.
        </p>
      ) : (
        <form
          className="stack command-demo"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <div className="line">
            <span className="badge">Sample data</span>
            <code>POST /api/task-commands</code>
          </div>
          <p>
            Each run starts fresh in this dialog. Use sample values only. Your board, project files and
            database stay unchanged.
          </p>
          <div className="command-grid">
            <fieldset className="stack small" disabled={working}>
              <label>
                Action
                <select value={action} onChange={(e) => change(e.target.value as Action)}>
                  <option value="update">Update task</option>
                  <option value="create">Create task</option>
                  <option value="delete">Delete task</option>
                </select>
              </label>
              {row.id > 0 && (
                <div>
                  <label>
                    Sample task
                    <select value={row.id} onChange={(e) => select(Number(e.target.value))}>
                      {board.tasks.map((t) => (
                        <option key={t.id} value={t.id}>
                          #{t.id} · {t.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="caption">
                    Current status · {stages[row.status]} · Version {row.version}
                  </p>
                </div>
              )}
              {action === "delete" ? (
                <p className="caption">Delete sends only the task ID and expected version in the payload.</p>
              ) : (
                <CommandFields
                  fields={fields}
                  board={board}
                  values={values}
                  omitTitle={scenario === "invalid"}
                  set={(id, value) => {
                    clear();
                    setValues({ ...values, [id]: value });
                  }}
                />
              )}
            </fieldset>
            <div className="stack small command-try">
              <label>
                Scenario
                <select
                  value={scenario}
                  disabled={working}
                  onChange={(e) => {
                    clear();
                    setScenario(e.target.value as Scenario);
                  }}
                >
                  {(Object.keys(scenarios) as Scenario[])
                    .filter(
                      (key) =>
                        (action !== "create" || key !== "stale") &&
                        (action !== "delete" || key !== "invalid"),
                    )
                    .map((key) => (
                      <option key={key} value={key}>
                        {scenarios[key]}
                      </option>
                    ))}
                </select>
              </label>
              <p className="caption">{descriptions[scenario]}</p>
              {plan ? (
                <details className="command-requests">
                  <summary>Request headers and body</summary>
                  <pre>{"Content-Type: application/json\nX-Board-Command: 1"}</pre>
                  {plan.steps.map(({ label, input }, i) => (
                    <div key={i}>
                      <h4>
                        {i + 1}. {label}
                      </h4>
                      <pre aria-label={"Request " + (i + 1)}>{JSON.stringify(input, null, 2)}</pre>
                    </div>
                  ))}
                </details>
              ) : (
                <p className="error" role="status">
                  Check the title, dates and field values before running.
                </p>
              )}
              <div className="line">
                <button type="submit" className="primary" disabled={!plan || working}>
                  {working ? "Running…" : "Run sample"}
                </button>
                <button type="button" disabled={working} onClick={() => select(row.id)}>
                  Reset values
                </button>
              </div>
              {failed && (
                <p role="alert" className="error">
                  The in-memory sample could not finish. Reopen the dialog and try again.
                </p>
              )}
              {result && <CommandResult result={result} />}
            </div>
          </div>
          <div className="actions">
            <button type="button" onClick={close}>
              Done
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
