import { useState } from "react";
import { insertBinding } from "../../packages/compiler/bindings.ts";
import { checkFiles, changedPaths } from "../../packages/contracts/integrity.ts";
import { components } from "./agent-context.ts";
import { repairChoices, repairFile } from "../../packages/compiler/repair.ts";
import { modelPath } from "../../packages/compiler/model.ts";
import { Modal, useWorkspace } from "./workspace.tsx";
import { FileDiff } from "./code.tsx";
import { note } from "./diagnostics.ts";

export function Repair() {
  const { files, base, preview, recovery, draft, show, replace, download, toast } = useWorkspace();
  const [original] = useState(files);
  const [previous] = useState(recovery);
  const source = previous || base;
  const working = !!previous;
  const choices = repairChoices(original, source);
  const failed = preview.problem?.file;
  const [only, choose] = useState(
    failed && choices.includes(failed) ? failed : choices.length === 1 ? choices[0] : "",
  );
  const [compare, select] = useState("");
  const cancel = () => show(null);
  let next = source;
  let allowed = original === files && !!preview.problem;
  try {
    if (only) next = repairFile(original, source, only);
  } catch {
    allowed = false;
  }
  const changed = changedPaths(original, next);
  const selected = changed.includes(compare) ? compare : changed.includes(only) ? only : changed[0];
  const temporary =
    working && (draft.status === "memory" || draft.files !== original || draft.recovery !== source);
  function apply() {
    if (!allowed || !changed.length) return;
    replace(next);
    note("previewRepair", "pass");
    cancel();
    toast("Restored the selected source. You can undo this change.");
  }
  return (
    <Modal title="Recover source" wide close={cancel}>
      <div className="stack repair">
        <p>
          {working
            ? "Review the source that last opened with sample data. Check your changes after restoring it."
            : "No earlier preview is available for this draft. Review the original starter files."}
        </p>
        {temporary && (
          <p className="warning">
            The recovery copy is available in this tab. Keep this tab open while you repair the draft.
          </p>
        )}
        <label className="stack small">
          Restore from {working ? "last preview" : "the starter"}
          <select
            value={only}
            onChange={(e) => {
              choose(e.target.value);
              select("");
            }}
          >
            {choices.map((name) => (
              <option value={name} key={name}>
                {name}
              </option>
            ))}
            <option value="">Entire draft</option>
          </select>
        </label>
        {only === modelPath ? (
          <p>
            Restoring the model also regenerates the SQL and client files it controls. Other editable files
            stay as they are.
          </p>
        ) : only ? (
          <p>Keep all other edits. This file may depend on other changes.</p>
        ) : (
          <p>
            This replaces all draft source, including any edits made after the preview. Files added since then
            will be removed.
          </p>
        )}
        {!allowed || !selected ? (
          <p role="alert">
            The draft has changed or this choice is unavailable. Close this review and check the current
            files.
          </p>
        ) : (
          <>
            {changed.length > 1 && (
              <label className="stack small">
                Inspect {changed.length} changed files
                <select value={selected} onChange={(e) => select(e.target.value)}>
                  {changed.map((name) => (
                    <option value={name} key={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <FileDiff base={original} files={next} path={selected} />
          </>
        )}
        <p>
          Only this browser draft changes. You can undo the repair. Keep a copy of the current source if you
          need it later.
        </p>
        <div className="line">
          <button className="primary" onClick={apply} disabled={!allowed || !changed.length}>
            {only ? "Restore file" : "Restore entire draft"}
          </button>
          <button onClick={download}>Download current draft</button>
          <button onClick={cancel}>Keep editing</button>
        </div>
      </div>
    </Modal>
  );
}

export function ReviewBinding() {
  const { bindings, files, preview, code, show, replace, toast } = useWorkspace();
  const [slot] = useState(preview.slot);
  const [original] = useState(files);
  const finding = bindings.issues.find((b) => b.slot === slot);
  const { title, path } = components[slot];
  const close = () => show(null);
  const changed = !finding || files !== original;
  const patch = finding && insertBinding(files[path], finding);
  let next: typeof files | undefined;
  if (!changed && patch) {
    try {
      const proposed = { ...original, [path]: patch };
      checkFiles(proposed);
      next = proposed;
    } catch {
      // An edit near the size limit still belongs to the user.
    }
  }
  function restore() {
    if (!next) return;
    replace(next);
    note("bindingRestore", "pass");
    close();
    toast("Restored the selection marker. You can undo this change.");
  }
  function custom() {
    if (changed) return;
    bindings.accept(slot);
    note("bindingCustom", "pass");
    close();
    toast("Kept your component in this tab.");
  }
  return (
    <Modal title={"Review binding · " + title} wide close={close}>
      <div className="stack repair">
        <p>
          Design uses <code>data-slot="{slot}"</code> to select this part of the app on the canvas. You can
          always choose it in Properties. Visual edits keep your component source.
        </p>
        {changed ? (
          <p role="alert">This source has changed. Close and review it again.</p>
        ) : next ? (
          <>
            <p>Add only the selection marker. Check the change below, then use Select on the canvas.</p>
            <FileDiff base={original} files={next} path={path} />
          </>
        ) : (
          <p className="warning">
            {patch
              ? "Adding a marker would exceed the project size limit."
              : "The component has custom markup. Check the main element and any existing selection markers in Code."}
          </p>
        )}
        <p>
          Choose <b>Keep custom component</b> to leave the file unchanged and hide the warning for this
          version until you reload.
        </p>
        <div className="line">
          {next && (
            <button className="primary" onClick={restore}>
              Restore binding
            </button>
          )}
          <button onClick={custom} disabled={changed}>
            Keep custom component
          </button>
          <button
            onClick={() => {
              close();
              code(path, finding?.line);
            }}
          >
            Open in Code
          </button>
          <button onClick={close}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}
