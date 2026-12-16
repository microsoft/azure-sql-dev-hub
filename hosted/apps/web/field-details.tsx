import { useEffect, useRef, useState } from "react";
import { DisplayEditor } from "./display-editor.tsx";
import { describeColumn, type FieldLink } from "./field-source.ts";
import { Modal, useWorkspace } from "./workspace.tsx";
import type { Table } from "./tables.ts";
import { note } from "./diagnostics.ts";
import "./field-details.css";

export function FieldDetails({ table, field, close }: { table: Table; field: string; close: () => void }) {
  const { model, files, modelError, code, navigate, show } = useWorkspace();
  const details = describeColumn(files, model, table, field);
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (!editing && returning.current) {
      returning.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  useEffect(() => {
    note("fieldTrace", "pass");
  }, [table, field]);
  if (!details) return null;
  const { label, key, view, type, shown, info, storage, client, reads, writes, query } = details;
  if (editing && details.extra && !modelError)
    return (
      <Modal title="Edit field display" close={close}>
        <DisplayEditor
          field={details.extra}
          done={close}
          back={() => {
            returning.current = true;
            setEditing(false);
          }}
        />
      </Modal>
    );
  function link({ label, path, location }: FieldLink) {
    return (
      <div key={label}>
        {Object.hasOwn(files, path) ? (
          <button
            type="button"
            className="link"
            onClick={() => {
              close();
              code(path, location?.line, location?.column, location?.length);
              note("fieldSource", "pass");
            }}
          >
            {label}
          </button>
        ) : (
          <span>{label} unavailable</span>
        )}
        <span className="caption">
          <code>{path.split("/").at(-1)}</code>
          {location ? " · line " + location.line : " · no matching line"}
        </span>
      </div>
    );
  }
  return (
    <Modal title={"Field details · " + label} close={close} wide>
      <div className="stack field-details">
        <div className="line">
          <code>
            dbo.{details.entity}.{key}
          </code>
          <span className="badge">{type}</span>
          <span className="caption">
            {details.nullable ? "Empty allowed" : "Required"} · {shown}
          </span>
          {details.extra && (
            <button
              ref={editButton}
              className="link push"
              disabled={modelError}
              onClick={() => setEditing(true)}
            >
              Edit display
            </button>
          )}
        </div>
        <p>{info}</p>
        {modelError && (
          <p role="alert" className="warning">
            Showing the last valid model. Repair model/app.json in Code before relying on field details.
          </p>
        )}
        <section aria-label="Field sources" className="field-sources">
          <div>
            <h3>App source</h3>
            <p className="caption">Starter references in this draft. Check custom code in the editor.</p>
            {client.map(link)}
          </div>
          <div>
            <h3>Read through {view}</h3>
            <p className="caption">The deployed view checks the signed-in owner through app.caller.</p>
            {reads.map(link)}
          </div>
          <div>
            <h3>{writes.length ? "Write through app.task_command" : "Read-only API"}</h3>
            <p className="caption">
              {writes.length
                ? "POST /api/task-commands checks the owner and request ID. Updates and deletes also check the version."
                : "The app offers no write endpoint for these reference rows."}
            </p>
            {writes.map(link)}
          </div>
          <div>
            <h3>SQL migration</h3>
            <p className="caption">This is the draft script. These statements have not run here.</p>
            {storage ? link(storage) : <p className="warning">No matching migration in this draft.</p>}
            {storage?.location && (
              <pre tabIndex={0}>
                {files[storage.path].split(/\r\n?|\n/)[storage.location.line - 1].trim()}
              </pre>
            )}
          </div>
        </section>
        <div className="stack small">
          <h3>Try a read with sample data</h3>
          <code className="caption">GET {query}</code>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                close();
                show("agent", { kind: "model", table, field: key });
              }}
            >
              Ask about this field
            </button>
            <button
              type="button"
              className="primary"
              disabled={modelError}
              onClick={() => {
                close();
                navigate("api", table, key);
                note("fieldQuery", "pass");
              }}
            >
              Try sample query
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
