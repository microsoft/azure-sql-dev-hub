import { useLayoutEffect, useRef, useState } from "react";
import { modelPath, type Field } from "../../packages/compiler/model.ts";
import { displayChange } from "./field-display.ts";
import { useWorkspace } from "./workspace.tsx";
import { FileDiff } from "./code.tsx";
import { note } from "./diagnostics.ts";

export function DisplayEditor({ field, back, done }: { field: Field; back: () => void; done: () => void }) {
  const { files, edit, toast } = useWorkspace();
  const [initial] = useState(files);
  const [label, setLabel] = useState(field.label);
  const [card, setCard] = useState(field.card);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const plan = initial === files ? displayChange(files, field.id, label, card) : { state: "stale" as const };
  function apply() {
    if (plan.state !== "changed" || files !== initial) return;
    if (!edit(modelPath, plan.output[modelPath], true)) return;
    note("fieldDisplay", "pass");
    toast("Updated the field display in this draft.");
    done();
  }
  return (
    <form
      className="stack field-details"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <p>
        Keep <code>dbo.Tasks.{field.id}</code> and its stored values. Change how this field appears in the
        app.
      </p>
      <label>
        Display label
        <input
          ref={input}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={60}
          aria-invalid={plan.state === "invalid"}
          aria-describedby="field-label-help"
        />
      </label>
      <p id="field-label-help" className="caption">
        Use a unique label of up to 60 characters. The field stays on the task form.
      </p>
      <label className="check">
        <input type="checkbox" checked={card} onChange={(e) => setCard(e.target.checked)} />
        Show on the task card
      </label>
      <div className="inset" role="status">
        {plan.state === "invalid" ? (
          <p className="error">Choose a unique, visible label. Reserved field labels are unavailable.</p>
        ) : plan.state === "stale" ? (
          <p className="warning">
            Check the current model and its generated files. Reopen the field before trying again.
          </p>
        ) : plan.state === "unchanged" ? (
          <p>No display changes yet.</p>
        ) : (
          <>
            <h3>{plan.label}</h3>
            <p>
              {card ? "Task card and form" : "Task form only"}. No SQL changes. Check any customized
              components in the preview.
            </p>
          </>
        )}
      </div>
      {plan.state === "changed" && (
        <details className="impact-preview">
          <summary>Review file changes</summary>
          {plan.changes.map((path) => (
            <FileDiff key={path} base={files} path={path} files={plan.output} />
          ))}
        </details>
      )}
      <div className="actions">
        <button type="button" onClick={back}>
          Back to field
        </button>
        <button type="submit" className="primary" disabled={plan.state !== "changed"}>
          Apply display changes
        </button>
      </div>
    </form>
  );
}
