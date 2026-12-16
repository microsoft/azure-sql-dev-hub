import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { editable, uiRoot } from "../../packages/compiler/model.ts";
import { uiFiles } from "../../packages/compiler/typecheck.ts";
import type { FormatResult } from "../../packages/compiler/format.ts";
import type { Target } from "../../packages/compiler/definition.ts";
import { Modal, useWorkspace } from "./workspace.tsx";
import { note } from "./diagnostics.ts";

type Action = "definition" | "format";
type Failure = "validation" | "unsupported" | "capacity" | "unavailable" | "timeout";
type State =
  | { stage: "menu" | "missing" | "same" }
  | { stage: "running"; action: Action }
  | { stage: "failed"; reason: Failure }
  | { stage: "review"; text: string };

const hint: Record<Failure, string> = {
  validation: "The formatter could not read this file. Check the syntax in Code and try again.",
  unsupported: "Open an editable app file to format it.",
  capacity: "The result would exceed 512 KiB. Shorten the file before formatting.",
  unavailable: "The source tool could not load. Check your connection and browser policy, then try again.",
  timeout: "This file took too long to process. Try a smaller change or continue with a downloaded copy.",
};

export function SourceTools({
  cursor,
  review,
}: {
  cursor: () => number | undefined;
  review: (value: string) => ReactNode;
}) {
  const { files, path, code, edit } = useWorkspace();
  const [state, set] = useState<State>();
  const canFormat = editable(path);
  const canFind = path.startsWith(uiRoot) && /\.tsx?$/.test(path);
  const [back, remember] = useState<Target>();
  const current = useRef({ files, path });
  current.current = { files, path };
  const job = useRef<{ cancel: () => void }>();
  useEffect(() => {
    set(undefined);
    return () => job.current?.cancel();
  }, [path, files]);
  useEffect(() => remember(undefined), [files]);

  function close() {
    job.current?.cancel();
    set(undefined);
  }
  function go(t: Target) {
    close();
    code(t.path, t.line, t.column, t.length);
  }
  function run(action: Action) {
    if (job.current) return;
    const offset = cursor();
    if (action === "definition" && (!canFind || offset === undefined)) {
      set({ stage: "missing" });
      return;
    }
    if (action === "format" && !canFormat) return;
    set({ stage: "running", action });
    const started = performance.now();
    let worker: Worker | undefined;
    let timer = 0;
    let active = true;
    function finish(result?: FormatResult | { target?: Target } | { failure: Failure }) {
      if (!active) return;
      active = false;
      worker?.terminate();
      window.clearTimeout(timer);
      job.current = undefined;
      const duration = performance.now() - started;
      if (!result || files !== current.current.files || path !== current.current.path) {
        note(action, "cancel", "none", duration);
        return;
      }
      if ("failure" in result) {
        set({ stage: "failed", reason: result.failure });
        note(action, "fail", result.failure, duration);
        return;
      }
      if ("text" in result) {
        set(result.text === files[path] ? { stage: "same" } : { stage: "review", text: result.text });
        note("format", "pass", "none", duration);
        return;
      }
      if (!result.target || !Object.hasOwn(files, result.target.path)) {
        set({ stage: "missing" });
        note("definition", "blocked", "unsupported", duration);
        return;
      }
      const lines = files[path].slice(0, offset).split(/\r\n?|\n/);
      remember({ path, line: lines.length, column: lines.at(-1)!.length + 1, length: 0 });
      note("definition", "pass", "none", duration);
      go(result.target);
    }
    const unavailable = () => finish({ failure: "unavailable" });
    job.current = { cancel: () => finish() };
    try {
      worker =
        action === "definition"
          ? new Worker("/workers/typescript.js", { name: "board-definition" })
          : new Worker("/workers/format.js", { name: "board-format" });
      worker.onmessage = (event) => finish(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        unavailable();
      };
      worker.onmessageerror = unavailable;
      timer = window.setTimeout(() => finish({ failure: "timeout" }), 20000);
      worker.postMessage(
        action === "definition" ? { path, offset, files: uiFiles(files) } : { path, source: files[path] },
      );
    } catch {
      unavailable();
    }
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        document.querySelector("dialog[open]") ||
        !(e.target instanceof Element) ||
        !e.target.closest(".monaco-host, .text-editor")
      )
        return;
      const action =
        e.key === "F12" && !e.shiftKey && !e.altKey && canFind
          ? "definition"
          : e.shiftKey && e.altKey && e.code === "KeyF" && canFormat
            ? "format"
            : undefined;
      if (!action) return;
      e.stopPropagation();
      e.preventDefault();
      run(action);
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  });

  if (!canFind && !canFormat && !back) return null;
  const busy = state?.stage === "running";
  return (
    <>
      <button
        className="ghost"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          set({ stage: "menu" });
        }}
      >
        Source tools
      </button>
      {state &&
        createPortal(
          <Modal
            title={state.stage === "review" ? "Review formatting" : "Source tools"}
            close={close}
            wide={state.stage === "review"}
          >
            <div className="stack small">
              <code className="caption">{path}</code>
              {state.stage === "review" ? (
                <>
                  <p>Check the proposed edits to this file. Apply them as a single change you can undo.</p>
                  {review(state.text)}
                  <details>
                    <summary>Full formatted file</summary>
                    <textarea
                      aria-label="Formatted source"
                      spellCheck={false}
                      rows={10}
                      readOnly
                      value={state.text}
                    />
                  </details>
                  <div className="actions">
                    <button onClick={close}>Keep original</button>
                    <button
                      className="primary"
                      onClick={() => {
                        if (files !== current.current.files || path !== current.current.path) return;
                        edit(path, state.text, true);
                        note("formatApplied", "pass");
                        close();
                      }}
                    >
                      Apply formatting
                    </button>
                  </div>
                </>
              ) : busy ? (
                <>
                  <p role="status">
                    {state.action === "definition"
                      ? "Finding the local definition…"
                      : "Formatting this file…"}
                  </p>
                  <div>
                    <button onClick={close}>Cancel</button>
                  </div>
                </>
              ) : (
                <>
                  {state.stage === "same" && <p role="status">This file is already formatted.</p>}
                  {state.stage === "failed" && (
                    <p role="alert" className="warning">
                      {hint[state.reason]} Your source is unchanged.
                    </p>
                  )}
                  {state.stage === "missing" && (
                    <p role="status" className="panel">
                      No local definition found. Choose a name in the app source or use Find in project to
                      search for text.
                    </p>
                  )}
                  {back && (
                    <button
                      className="link"
                      onClick={() => {
                        remember(undefined);
                        go(back);
                      }}
                    >
                      Back to {back.path.split("/").at(-1)}, line {back.line}
                    </button>
                  )}
                  {canFind && (
                    <>
                      <button onClick={() => run("definition")}>Go to definition</button>
                      <p className="caption">
                        Place the cursor on a TypeScript name in the app, then use this button or F12. Only
                        files in this draft are searched.
                      </p>
                    </>
                  )}
                  {canFormat && (
                    <>
                      <button onClick={() => run("format")}>Format file</button>
                      <p className="caption">
                        Preview the result before applying. You can also use Shift+Alt+F in the editor. The
                        formatter runs locally.{" "}
                        <a href="/formatter-license.txt" target="_blank" rel="noreferrer">
                          Prettier license
                        </a>{" "}
                        ·{" "}
                        <a href="/formatter-notices.txt" target="_blank" rel="noreferrer">
                          Notices
                        </a>
                      </p>
                    </>
                  )}
                </>
              )}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}
