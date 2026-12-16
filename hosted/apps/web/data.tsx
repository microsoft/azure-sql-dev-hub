import { useState, useEffect } from "react";
import { Plus, Table2 } from "lucide-react";
import { apply, compile, fieldKinds, suggestId, type Field } from "../../packages/compiler/model.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { note } from "./diagnostics.ts";
import { FileDiff } from "./code.tsx";
import { FieldDetails } from "./field-details.tsx";
import { Modal, useWorkspace } from "./workspace.tsx";
import { tables, tableColumns, type Table } from "./tables.ts";

export type Sample = {
  projects: { id: number; name: string }[];
  members: { id: number; name: string }[];
  tasks: Record<string, string | number | null>[];
};
export function Data({ initial, inspect }: { initial: Table; inspect?: string }) {
  const { files, model, modelError, operation, navigate, code, toast, show } = useWorkspace();
  const [table, setTable] = useState<Table>(initial);
  const [focus, setFocus] = useState(inspect ?? "");
  const [details, setDetails] = useState(inspect);
  const [review, setReview] = useState<typeof files>();
  useEffect(() => setReview(undefined), [files]);
  const [label, setLabel] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [kind, setKind] = useState<Field["kind"]>("shortText");
  const [card, setCard] = useState(true);
  const [diagram, setDiagram] = useState(false);
  const id = name ?? suggestId(label);
  const field = { id, label, kind, card };
  const preview = () => {
    if (modelError) return { error: "Repair the model in Code first." };
    if (!label.trim()) return {};
    if (!/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(id))
      return { error: "Start with a letter and use only A-Z, 0-9 and underscores." };
    if (model.fields.length >= 12) return { error: "This starter supports up to 12 extra fields." };
    try {
      const next = apply(model, { op: "addField", field });
      const output = compile(files, next);
      return { output, changes: changedPaths(files, output) };
    } catch {
      return { error: "Choose an unused label and column name. Reserved names are unavailable." };
    }
  };
  const { changes, error, output } = preview();
  const sample: Sample = JSON.parse(files["dab/ui/src/data/seed.json"]);
  const columns = tableColumns(table, model);
  const selected = columns.some(([id]) => focus === id) ? focus : "";
  const keys = columns.map(([key]) => key);
  function add() {
    if (!changes || (review && review !== files)) return;
    operation({ op: "addField", field });
    setReview(undefined);
    setLabel("");
    setName(null);
    setFocus(field.id);
    toast(label.trim() + " added to Tasks.");
  }
  function inspectField(from: HTMLButtonElement, key: string) {
    from.focus({ preventScroll: true });
    setFocus(key);
    setDetails(key);
  }
  return (
    <div className="three data-page">
      <aside className="rail">
        <div>
          <h2 className="overline">Tables</h2>
          <div className="vertical">
            {(Object.keys(tables) as Array<keyof typeof tables>).map((t) => (
              <button
                key={t}
                className="nav-option"
                aria-pressed={table === t}
                onClick={() => {
                  setTable(t);
                  setFocus("");
                }}
              >
                <Table2 />
                {tables[t]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h2 className="overline">API surface</h2>
          <button className="link" onClick={() => navigate("api", table)}>
            app.v_{table}
          </button>
          {table === "tasks" && (
            <button className="link" onClick={() => code("db/generated/task-command.sql")}>
              app.task_command
            </button>
          )}
        </div>
        <div>
          <h2 className="overline">Relationships</h2>
          <p>Each task has one project and an optional member.</p>
          <button className="link" onClick={() => setDiagram(!diagram)}>
            {diagram ? "Hide diagram" : "Open diagram"}
          </button>
        </div>
      </aside>
      <section className="pad stack content">
        <div className="line">
          <h1>{tables[table]}</h1>
          <code>dbo.{tables[table]}</code>
          <button
            className="link push"
            onClick={() => code(table === "tasks" ? "db/generated/views.sql" : "db/migrations/0001_init.sql")}
          >
            SQL preview
          </button>
        </div>
        {diagram && (
          <div className="relation" role="group" aria-label="Table relationships">
            <button
              aria-label="Projects · inspect task project"
              onClick={(e) => {
                setTable("tasks");
                inspectField(e.currentTarget, "projectId");
              }}
            >
              Projects
            </button>
            <span>1 → many</span>
            <b>Tasks</b>
            <span>many ← 0 or 1</span>
            <button
              aria-label="Members · inspect task member"
              onClick={(e) => {
                setTable("tasks");
                inspectField(e.currentTarget, "memberId");
              }}
            >
              Members
            </button>
          </div>
        )}
        {modelError ? (
          <p className="warning">
            Showing the last valid model. Repair model/app.json in Code to add fields.
          </p>
        ) : null}
        <p className="caption">Choose a field to trace its app, API and SQL sources.</p>
        <div className="table-wrap" role="region" aria-label="Table fields" tabIndex={0}>
          <table className="field-table" aria-label={tables[table] + " fields"}>
            <thead>
              <tr>
                <th>Field</th>
                <th>Type</th>
                <th>Empty allowed</th>
                <th>Shown on</th>
              </tr>
            </thead>
            <tbody>
              {columns.map(([key, ...values]) => (
                <tr key={key} className={model.fields.some((f) => f.id === key) ? "new-field" : ""}>
                  <th scope="row">
                    <button
                      className="link"
                      type="button"
                      onClick={(e) => inspectField(e.currentTarget, key)}
                    >
                      {model.fields.find((f) => f.id === key)?.label || key}
                    </button>
                    {model.fields.some((f) => f.id === key && f.label !== key) && (
                      <code className="caption">{key}</code>
                    )}
                  </th>
                  {values.map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h2>Sample rows</h2>
          <p>Original synthetic data. Interactions in the preview stay in this browser.</p>
        </div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Sample records">
          <table className="sample-table" aria-label={tables[table] + " sample rows"}>
            <thead>
              <tr>
                {keys.map((k) => (
                  <th className={k === "title" ? "col-title" : undefined} key={k}>
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sample[table].slice(0, 6).map((row: Record<string, unknown>) => (
                <tr key={String(row.id)}>
                  {keys.map((k) => (
                    <td key={k}>{String(row[k] ?? "Empty")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="caption">
          No live database is connected here. The project includes SQL scripts and real database tests you can
          run after saving.
        </p>
      </section>
      <aside className="rail inspector">
        {table === "tasks" ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <h2>Add field to Tasks</h2>
            <label>
              Label
              <input
                maxLength={60}
                placeholder="Customer reference"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <div className="stack small">
              <label>
                Column name
                <input
                  maxLength={60}
                  value={id}
                  aria-describedby="column-help"
                  placeholder="customerReference"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <span id="column-help" className="hint">
                Keep this name after publishing. Labels can change.
              </span>
            </div>
            <label>
              Type
              <select
                value={kind}
                aria-describedby={kind === "decimal" ? "decimal-help" : undefined}
                onChange={(e) => setKind(e.target.value as Field["kind"])}
              >
                {Object.entries(fieldKinds).map(([key, type]) => (
                  <option key={key} value={key}>
                    {type.label}
                  </option>
                ))}
              </select>
            </label>
            {kind === "decimal" && (
              <p id="decimal-help" className="hint">
                SQL stores <code>decimal(18,2)</code>. Enter up to 16 digits before the point and 2 after it.
                The API sends a string like <code>"12.50"</code> to preserve every digit.
              </p>
            )}
            <label className="check">
              <input type="checkbox" checked disabled readOnly />
              Allow empty values
            </label>
            <div className="stack small">
              <h3>Show on</h3>
              <label className="check">
                <input type="checkbox" checked={card} onChange={(e) => setCard(e.target.checked)} />
                Task card
              </label>
              <label className="check">
                <input type="checkbox" checked disabled readOnly />
                Edit form
              </label>
            </div>
            <div className="inset" aria-live="polite">
              {error ? (
                <p className="error">{error}</p>
              ) : changes ? (
                <>
                  <h3>Updates {changes.length} files</h3>
                  <ul>
                    {changes.map((path) => (
                      <li key={path}>
                        <code>{path}</code>
                      </li>
                    ))}
                  </ul>
                  <p>Adds one nullable column. Existing rows stay in place.</p>
                  <button
                    type="button"
                    className="link"
                    onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      setReview(files);
                      note("fieldImpact", "pass");
                    }}
                  >
                    Review SQL changes
                  </button>
                </>
              ) : (
                <p>Enter a label to see which files will change.</p>
              )}
            </div>
            <button className="primary" disabled={!changes}>
              <Plus />
              Apply field
            </button>
            <button className="ghost" type="button" onClick={() => navigate("design")}>
              Back to design
            </button>
          </form>
        ) : (
          <>
            <h2>Reference table</h2>
            <p>
              This version can add fields to Tasks. Project and member records supply the filters and names.
            </p>
            <button
              onClick={() => {
                setTable("tasks");
                setFocus("");
              }}
            >
              Add a task field
            </button>
          </>
        )}
        <div className="stack small">
          {selected && (
            <button className="link" onClick={(e) => inspectField(e.currentTarget, selected)}>
              Inspect {selected}
            </button>
          )}
          <label>
            Ask about {tables[table]}
            <select
              aria-label="Field for the agent"
              value={selected}
              onChange={(e) => setFocus(e.target.value)}
            >
              <option value="">All fields</option>
              {columns.map(([key]) => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="link"
            onClick={() => show("agent", { kind: "model", table, field: selected || undefined })}
          >
            {selected
              ? "Ask an agent about this field"
              : table === "tasks"
                ? "Ask about the task model"
                : "Ask an agent about this table"}
          </button>
        </div>
      </aside>
      {details && keys.includes(details) && (
        <FieldDetails field={details} table={table} close={() => setDetails(undefined)} />
      )}
      {review === files && output && changes && (
        <Modal title="Review SQL changes" close={() => setReview(undefined)} wide>
          <div className="stack impact-preview">
            <p>
              Adding <strong>{label}</strong> creates one nullable column in <code>dbo.Tasks</code>. Existing
              rows start empty. Applying this change updates your draft only.
            </p>
            {changes
              .filter((path) => path.startsWith("db/migrations/"))
              .map((path) => (
                <FileDiff key={path} path={path} files={output} base={files} />
              ))}
            {["db/generated/views.sql", "db/generated/task-command.sql"]
              .filter((path) => changes.includes(path))
              .map((path) => (
                <details key={path}>
                  <summary>
                    {path.endsWith("views.sql")
                      ? "Read changes in app.v_tasks"
                      : "Write changes in app.task_command"}
                  </summary>
                  <FileDiff path={path} files={output} base={files} />
                </details>
              ))}
            <p className="caption">
              The model and TypeScript definitions change too. The DAB configuration already points at the
              updated view and procedure.
            </p>
            <div className="actions">
              <button onClick={() => setReview(undefined)}>Back to field</button>
              <button className="primary" onClick={add}>
                Apply field
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
