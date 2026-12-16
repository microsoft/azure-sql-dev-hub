import { useEffect, useRef, useState } from "react";
import * as monaco from "monaco-editor";
import { editable } from "../../packages/compiler/model.ts";
import { useWorkspace } from "./workspace.tsx";
import type { Cursor } from "./full-editor.tsx";

// Language workers can be shared between models. Notify only a mounted editor.
const failures = new Set<() => void>();
let restart = false;
function reportFailure(event?: Event) {
  restart = true;
  // The fallback handles this worker failure. Prevent a second unhandled
  // exception from the editor's generic error listener.
  event?.preventDefault();
  event?.stopImmediatePropagation();
  for (const notify of failures) notify();
}
self.MonacoEnvironment = {
  getWorker(_id, label) {
    const worker =
      label === "typescript" || label === "javascript"
        ? "typescript"
        : label === "json" || label === "css"
          ? label
          : "editor";
    try {
      const engine = new Worker("/workers/" + worker + ".js");
      engine.addEventListener("error", reportFailure);
      engine.addEventListener("messageerror", reportFailure);
      return engine;
    } catch (error) {
      reportFailure();
      throw error;
    }
  },
};
const ts = monaco.typescript;
ts.typescriptDefaults.setCompilerOptions({
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  jsx: ts.JsxEmit.ReactJSX,
  allowNonTsExtensions: true,
  allowImportingTsExtensions: true,
  noEmit: true,
});
// Local syntax diagnostics run in the worker. The exported project performs
// the authoritative semantic check with tsc and its locked dependency tree.
ts.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
monaco.json.jsonDefaults.setDiagnosticsOptions({ validate: true, enableSchemaRequest: false });

export default function Monaco({
  cursor,
  onReady,
  onWorkerFailure,
}: {
  cursor: Cursor;
  onReady: () => void;
  onWorkerFailure: () => void;
}) {
  const { path, files, edit, jump } = useWorkspace();
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const updating = useRef(false);
  const handle = useRef(edit);
  handle.current = edit;
  const [rejected, restore] = useState(0);
  const previous = useRef<monaco.Selection | null>();
  useEffect(() => {
    failures.add(onWorkerFailure);
    return () => {
      failures.delete(onWorkerFailure);
    };
  }, [onWorkerFailure]);
  useEffect(() => {
    previous.current = undefined;
    if (restart) {
      // Monaco caches language workers across model changes. Reapply the
      // existing options after the old model closes to start fresh services.
      restart = false;
      ts.typescriptDefaults.setDiagnosticsOptions(ts.typescriptDefaults.getDiagnosticsOptions());
      ts.javascriptDefaults.setDiagnosticsOptions(ts.javascriptDefaults.getDiagnosticsOptions());
      monaco.css.cssDefaults.setOptions(monaco.css.cssDefaults.options);
      monaco.json.jsonDefaults.setDiagnosticsOptions(monaco.json.jsonDefaults.diagnosticsOptions);
    }
    const model = monaco.editor.createModel(
      files[path],
      path.endsWith(".tsx") ? "typescript" : undefined,
      monaco.Uri.file("/project/" + path),
    );
    let instance: monaco.editor.IStandaloneCodeEditor;
    try {
      instance = monaco.editor.create(host.current!, {
        model,
        readOnly: !editable(path),
        automaticLayout: true,
        theme: "vs-dark",
        fontSize: 14,
        lineHeight: 22,
        ariaLabel: "Source for " + path,
        wordWrap: "on",
        // This Monaco version rejects a pending word highlight when the
        // editor closes within 50 ms of a cursor move. Keep selection
        // highlighting and avoid reporting a canceled highlight as a fault.
        occurrencesHighlight: "off",
        minimap: { enabled: false },
        links: false,
        scrollBeyondLastLine: false,
        padding: { top: 12 },
        tabSize: 2,
        contextmenu: true,
      });
    } catch (error) {
      model.dispose();
      throw error;
    }
    editor.current = instance;
    cursor.current = () => {
      const selection = instance.getSelection();
      return selection
        ? {
            start: model.getOffsetAt(selection.getStartPosition()),
            end: model.getOffsetAt(selection.getEndPosition()),
            value: model.getValue(),
            multiple: (instance.getSelections()?.length ?? 0) > 1,
          }
        : undefined;
    };
    let selection = instance.getSelection();
    const moved = instance.onDidChangeCursorSelection((event) => {
      if (!previous.current) selection = event.selection;
    });
    const subscription = model.onDidChangeContent(() => {
      // Some input methods produce several notifications for one edit.
      // Ignore the rest until the rejected document has been restored.
      if (updating.current || previous.current !== undefined) return;
      if (!handle.current(path, model.getValue())) {
        previous.current = selection;
        restore((n) => n + 1);
      }
    });
    onReady();
    return () => {
      moved.dispose();
      subscription.dispose();
      instance.dispose();
      model.dispose();
      cursor.current = undefined;
      editor.current = null;
    };
  }, [path]);
  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    if (instance.getValue() === files[path] && previous.current === undefined) return;
    updating.current = true;
    const position = instance.getPosition();
    const selection = previous.current;
    previous.current = undefined;
    try {
      instance.setValue(files[path]);
      if (selection) {
        instance.setSelection(selection);
        instance.revealRangeInCenterIfOutsideViewport(selection);
      } else if (position) instance.setPosition(position);
    } finally {
      updating.current = false;
    }
  }, [files, path, rejected]);
  useEffect(() => {
    if (jump?.path === path && editor.current) {
      const range = new monaco.Range(jump.line, jump.column, jump.line, jump.column + (jump.length ?? 0));
      editor.current.setSelection(range);
      editor.current.revealRangeInCenter(range);
      editor.current.focus();
    }
  }, [path, jump]);
  return <div className="monaco-host" ref={host} />;
}
