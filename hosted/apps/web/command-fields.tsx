import {
  decimalHint,
  priorities,
  stages,
  type Board,
  type Field,
} from "../../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import { fieldValue, type Input } from "../../packages/preview-data/commands.ts";

type Change = (id: string, value: string) => void;
const hints = {
  shortText: "Use up to 80 characters.",
  date: "Enter a date as YYYY-MM-DD.",
  integer: "Use a whole number from −2147483648 to 2147483647.",
  boolean: "Select Yes or No.",
};
function Column({
  id,
  label,
  kind,
  text,
  set,
}: {
  id: string;
  label: string;
  kind: Field["kind"];
  text: string;
  set: Change;
}) {
  const invalid = fieldValue(kind, text) === undefined;
  const help = "command-input-" + id;
  return (
    <div>
      <label>
        {label}
        {kind === "boolean" ? (
          <select value={text} onChange={(e) => set(id, e.target.value)}>
            <option value="">Empty</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </select>
        ) : (
          <input
            value={text}
            aria-invalid={invalid}
            aria-describedby={invalid ? help : undefined}
            inputMode={kind === "decimal" ? "decimal" : undefined}
            placeholder={
              kind === "decimal"
                ? "12.50"
                : kind === "date"
                  ? "YYYY-MM-DD"
                  : kind === "integer"
                    ? "Whole number"
                    : "Optional text"
            }
            maxLength={
              kind === "decimal" ? undefined : kind === "shortText" ? 80 : kind === "integer" ? 12 : 10
            }
            onChange={(e) => set(id, e.target.value)}
          />
        )}
      </label>
      {invalid && (
        <p id={help} className="caption error">
          {kind === "decimal" ? decimalHint(text) : hints[kind]}
        </p>
      )}
    </div>
  );
}

export function CommandFields({
  fields,
  board,
  values,
  set,
  omitTitle,
}: {
  fields: readonly Field[];
  board: Board;
  values: Input;
  set: Change;
  omitTitle: boolean;
}) {
  return (
    <>
      {!omitTitle && (
        <div>
          <label>
            Task title
            <input
              value={values.title}
              required
              aria-invalid={!values.title.trim()}
              aria-describedby={!values.title.trim() ? "command-title-help" : undefined}
              maxLength={120}
              onChange={(e) => set("title", e.target.value)}
            />
          </label>
          {!values.title.trim() && (
            <p id="command-title-help" className="caption error">
              Enter a title.
            </p>
          )}
        </div>
      )}
      <div className="sample-pairs">
        <label>
          Status
          <select value={values.status} onChange={(e) => set("status", e.target.value)}>
            {Object.entries(stages).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Priority
          <select value={values.priority} onChange={(e) => set("priority", e.target.value)}>
            {Object.entries(priorities).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {fields.length > 0 && (
        <div className="stack small" role="group" aria-label="Custom fields">
          <p className="caption">Custom fields are optional. Empty sends null.</p>
          <div className="sample-pairs">
            {fields.map((f) => (
              <Column key={f.id} id={f.id} label={f.label} kind={f.kind} text={values[f.id]} set={set} />
            ))}
          </div>
        </div>
      )}
      <details>
        <summary>Project, member and due date</summary>
        <div className="stack small">
          <label>
            Project
            <select value={values.projectId} onChange={(e) => set("projectId", e.target.value)}>
              {board.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="sample-pairs">
            <label>
              Assigned to
              <select value={values.memberId} onChange={(e) => set("memberId", e.target.value)}>
                <option value="">Unassigned</option>
                {board.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <Column id="dueDate" label="Due date" kind="date" text={values.dueDate} set={set} />
          </div>
        </div>
      </details>
    </>
  );
}
