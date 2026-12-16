import { useState } from "react";
import { Plus, Table2 } from "lucide-react";
import { apply, compile, fieldKinds, suggestId, type Field } from "../../packages/compiler/model.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { useWorkspace } from "./workspace.tsx";

import { tables, tableColumns } from "./tables.ts";

export type Sample = {
  projects: { id: number; name: string }[];
  members: { id: number; name: string }[];
  tasks: Record<string, string | number | null>[];
};
export function Data() {
  const { files, model, modelError, operation, navigate, code, toast, show } = useWorkspace();
  const [table, setTable] = useState<keyof typeof tables>("tasks");
  const [focus, setFocus] = useState("");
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
      return { changes: changedPaths(files, compile(files, next)) };
    } catch {
      return { error: "Choose an unused label and column name. Reserved names are unavailable." };
    }
  };
  const { changes, error } = preview();
  const sample: Sample = JSON.parse(files["dab/ui/src/data/seed.json"]);
  const columns = tableColumns(table, model);
  const selected = columns.some(([id]) => focus === id) ? focus : "";
  const keys =
    table === "tasks"
      ? ["id", "title", "status", "dueDate", ...model.fields.map((f) => f.id)]
      : ["id", "name"];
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
          <p>Projects 1 to many Tasks</p>
          <p>Members 1 to many Tasks</p>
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
          <div className="relation" role="img" aria-label="Each project and each member can have many tasks">
            <b>Projects</b>
            <span>1 → n</span>
            <b>Tasks</b>
            <span>n ← 1</span>
            <b>Members</b>
          </div>
        )}
        <div className="table-wrap" tabIndex={0}>
          <table>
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
                  <th scope="row">{model.fields.find((f) => f.id === key)?.label || key}</th>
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
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {keys.map((k) => (
                  <th key={k}>{k}</th>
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
              if (!changes) return;
              operation({ op: "addField", field });
              setLabel("");
              setName(null);
              toast(label.trim() + " added to Tasks.");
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
              <select value={kind} onChange={(e) => setKind(e.target.value as Field["kind"])}>
                {Object.entries(fieldKinds).map(([key, type]) => (
                  <option key={key} value={key}>
                    {type.label}
                  </option>
                ))}
              </select>
            </label>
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
    </div>
  );
}
