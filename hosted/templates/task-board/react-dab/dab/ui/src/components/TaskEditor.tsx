import { useLayoutEffect, useRef, useState } from "react";
import {
  decimalHint,
  fields,
  priorities,
  stages,
  validField,
  validTask,
  type Board,
  type Task,
  type Value,
} from "../data/board.ts";

interface Props {
  initial: Task;
  board: Board;
  close: () => void;
  save: (row: Task, remove: boolean) => Promise<void>;
  busy: boolean;
  error: string;
  retry: (() => void) | null;
}

export function TaskEditor({ initial, board, close, save, busy, error, retry }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [task, setTask] = useState(initial);
  const [removing, setRemoving] = useState(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    if (removing) cancel.current?.focus();
    else title.current?.focus();
  }, [removing]);
  const set = (key: string, value: Value) => setTask((t) => ({ ...t, [key]: value }));
  return (
    <dialog
      aria-labelledby="editor-title"
      data-slot="editor"
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !retry && (removing || validTask(task, board))) void save(task, removing);
        }}
      >
        <div className="row">
          <h2 id="editor-title">{removing ? "Delete task?" : task.id ? "Edit task" : "New task"}</h2>
          <button className="plain" type="button" disabled={busy} aria-label="Close" onClick={close}>
            ×
          </button>
        </div>
        {removing ? (
          <p>Delete “{task.title}” from this board? This cannot be undone.</p>
        ) : (
          <fieldset disabled={busy || !!retry}>
            <label className="wide">
              Title
              <input
                value={task.title}
                onChange={(e) => set("title", e.target.value)}
                required
                maxLength={120}
                ref={title}
              />
            </label>
            <label>
              Project
              <select value={task.projectId} onChange={(e) => set("projectId", Number(e.target.value))}>
                {board.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Assigned to
              <select
                value={task.memberId || ""}
                onChange={(e) => set("memberId", Number(e.target.value) || null)}
              >
                <option value="">Unassigned</option>
                {board.members.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Stage
              <select value={task.status} onChange={(e) => set("status", e.target.value)}>
                {Object.entries(stages).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Priority
              <select value={task.priority} onChange={(e) => set("priority", e.target.value)}>
                {Object.entries(priorities).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Due date
              <input
                type="date"
                value={task.dueDate || ""}
                onChange={(e) => set("dueDate", e.target.value || null)}
              />
            </label>
            {fields.map((f) =>
              f.kind === "decimal" ? (
                <div key={f.id}>
                  <label>
                    {f.label}
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="12.50"
                      value={String(task[f.id] ?? "")}
                      aria-invalid={!validField(f.kind, task[f.id])}
                      aria-describedby={"amount-" + f.id}
                      onChange={(e) => set(f.id, e.target.value || null)}
                    />
                  </label>
                  <small className="decimal-hint" id={"amount-" + f.id} aria-live="polite">
                    {validField(f.kind, task[f.id]) ? "Up to 2 decimal places." : decimalHint(task[f.id])}
                  </small>
                </div>
              ) : (
                <label key={f.id}>
                  {f.label}
                  {f.kind === "boolean" ? (
                    <select
                      value={String(task[f.id] ?? "")}
                      onChange={(e) => set(f.id, e.target.value === "" ? null : e.target.value === "true")}
                    >
                      <option value="">Not set</option>
                      <option value="true">Yes</option>
                      <option value="false">No</option>
                    </select>
                  ) : (
                    <input
                      type={f.kind === "date" ? "date" : f.kind === "integer" ? "number" : "text"}
                      maxLength={80}
                      min={f.kind === "integer" ? -2147483648 : undefined}
                      max={f.kind === "integer" ? 2147483647 : undefined}
                      value={String(task[f.id] ?? "")}
                      onChange={(e) =>
                        set(
                          f.id,
                          e.target.value === ""
                            ? null
                            : f.kind === "integer"
                              ? Number(e.target.value)
                              : e.target.value,
                        )
                      }
                    />
                  )}
                </label>
              ),
            )}
          </fieldset>
        )}
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
        <div className="row actions">
          {task.id > 0 && !removing && !retry && (
            <button disabled={busy} type="button" className="delete" onClick={() => setRemoving(true)}>
              Delete
            </button>
          )}
          <button
            ref={cancel}
            type="button"
            disabled={busy}
            onClick={() => (removing ? setRemoving(false) : close())}
          >
            Cancel
          </button>
          {retry ? (
            <button type="button" disabled={busy} onClick={retry} className="primary">
              Retry same request
            </button>
          ) : (
            <button
              type="submit"
              disabled={busy || (!removing && !validTask(task, board))}
              className={removing ? "danger" : "primary"}
            >
              {busy ? "Saving…" : removing ? "Confirm delete" : "Save task"}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
