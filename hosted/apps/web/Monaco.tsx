import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor";
import { editable } from "../../packages/compiler/model.ts";
import { useWorkspace } from "./workspace.tsx";

self.MonacoEnvironment = {
  getWorker(_id, label) {
    const worker =
      label === "typescript" || label === "javascript"
        ? "typescript"
        : label === "json" || label === "css"
          ? label
          : "editor";
    return new Worker("/workers/" + worker + ".js");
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

export default function Monaco({ cursor }: { cursor: { current: (() => number | undefined) | undefined } }) {
  const { path, files, edit, jump } = useWorkspace();
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const updating = useRef(false);
  const handle = useRef(edit);
  handle.current = edit;
  useEffect(() => {
    const model = monaco.editor.createModel(
      files[path],
      path.endsWith(".tsx") ? "typescript" : undefined,
      monaco.Uri.file("/project/" + path),
    );
    const instance = monaco.editor.create(host.current!, {
      model,
      readOnly: !editable(path),
      automaticLayout: true,
      theme: "vs-dark",
      fontSize: 14,
      lineHeight: 22,
      ariaLabel: "Source for " + path,
      wordWrap: "on",
      minimap: { enabled: false },
      links: false,
      scrollBeyondLastLine: false,
      padding: { top: 12 },
      tabSize: 2,
      contextmenu: true,
    });
    editor.current = instance;
    cursor.current = () => {
      const position = instance.getSelection()?.getStartPosition();
      return position ? model.getOffsetAt(position) : undefined;
    };
    const subscription = model.onDidChangeContent(() => {
      if (!updating.current) handle.current(path, model.getValue());
    });
    return () => {
      subscription.dispose();
      instance.dispose();
      model.dispose();
      cursor.current = undefined;
      editor.current = null;
    };
  }, [path]);
  useEffect(() => {
    const instance = editor.current;
    if (!instance || instance.getValue() === files[path]) return;
    updating.current = true;
    const position = instance.getPosition();
    instance.setValue(files[path]);
    if (position) instance.setPosition(position);
    updating.current = false;
  }, [files, path]);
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
