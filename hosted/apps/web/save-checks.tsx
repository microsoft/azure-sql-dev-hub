import { modelPath } from "../../packages/compiler/model.ts";
import { config, githubEnabled } from "../config.ts";
import { useWorkspace } from "./workspace.tsx";

// Only render for the current editable draft. A previous pending save has its
// own immutable file list and may differ from every result shown here.
export function SaveChecks({ busy, changed }: { busy: boolean; changed: boolean }) {
  const { files, modelError, types, preview, code, show, recovery, modified } = useWorkspace();
  const { state } = types;
  const errors = state.status === "done" && state.findings.total > 0;
  const fields = state.status === "done" && state.findings.fields.length > 0;
  const p = preview.problem;
  const problem = modelError || !!p || errors;
  function open(file: string, line?: number, column?: number) {
    show(null);
    code(file, line, column);
  }
  if (!changed && !problem && !fields) return null;
  const jump = p?.file && Object.hasOwn(files, p.file);
  return (
    <section
      aria-label={
        !githubEnabled
          ? "Local checks before export"
          : changed
            ? "Local checks before saving"
            : "Local checks on saved files"
      }
      className={problem ? "stack small warning" : "stack small"}
    >
      <div role="status" className="save-source-status">
        {modelError ? (
          <p>
            Fix the model before {githubEnabled ? "saving" : "running the app"}. You can still download the
            current files.
          </p>
        ) : (
          <>
            {p && (
              <p>
                {preview.hasPreview
                  ? "The preview shows an earlier version."
                  : "The preview could not run this draft."}
              </p>
            )}
            {preview.paused && <p>The preview is paused. Changes may be untested.</p>}
            {/* Keep the status line in place while someone clicks the controls below it. */}
            {(preview.loading || preview.healthy) && (
              <p>{preview.loading ? "The preview is updating." : "Sample preview ready."}</p>
            )}
            {errors && <p>The browser found type errors in this draft.</p>}
            {problem && !changed && (
              <p>
                The saved revision matches these files. Review the source before running GitHub checks or
                deploying.
              </p>
            )}
            {changed && problem && !githubEnabled && (
              <p>
                The ZIP includes the current files, including errors. Review them before running the project.
              </p>
            )}
            {changed && problem && githubEnabled && (
              <p>
                <strong>
                  {config.simulation ? "A real save would commit" : "Saving commits"} the current files
                  {errors || jump ? ", including errors," : ""} to the default branch.
                </strong>{" "}
                Review the draft here or download a copy first.
              </p>
            )}
            {state.status === "running" && <p>Checking types in this browser…</p>}
            {state.status === "failed" && (
              <p>The local type check couldn’t finish. You can retry or check a downloaded copy.</p>
            )}
            {state.status === "stopped" && <p>Local type check stopped.</p>}
            {state.status === "done" && !errors && (
              <p>
                {fields
                  ? "No type errors. Check the suggested field names."
                  : "Local types passed. The complete build and SQL checks run separately."}
              </p>
            )}
          </>
        )}
      </div>
      <div className="line">
        {modelError ? (
          <button disabled={busy} onClick={() => open(modelPath)}>
            Open model
          </button>
        ) : (
          <>
            {p &&
              (jump ? (
                <button disabled={busy} onClick={() => open(p.file, p.line, p.column)}>
                  Jump to error
                </button>
              ) : (
                <button disabled={busy} onClick={preview.restart}>
                  Restart preview
                </button>
              ))}
            {p && (recovery || modified.length > 0) && (
              <button disabled={busy} onClick={() => show("repair")}>
                Recover source
              </button>
            )}
            {preview.paused && (
              <button disabled={busy} onClick={preview.pause}>
                Resume preview
              </button>
            )}
            {state.status === "running" ? (
              <button onClick={types.stop}>Cancel local check</button>
            ) : state.status === "done" ? (
              <button className="link" disabled={busy} onClick={() => show("types")}>
                {errors ? "Review type errors" : fields ? "Review field names" : "Review local check"}
              </button>
            ) : (
              <button className="link" disabled={busy} onClick={types.beforeSave}>
                {state.status === "failed" ? "Retry local type check" : "Check types locally"}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
