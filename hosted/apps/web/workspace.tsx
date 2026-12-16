import { createContext, useContext, useLayoutEffect, useId, useRef, useState, type ReactNode } from "react";
import { describeColumn } from "./field-source.ts";
import { note } from "./diagnostics.ts";
import { tableColumns } from "./tables.ts";
import { X } from "lucide-react";
import type { AppModel, Files, ModelOp } from "../../packages/contracts/index.ts";
import type { Endpoint } from "../../packages/preview-data/index.ts";
import type { Draft } from "./storage.ts";
import type { useTypes } from "./useTypes.ts";
import type { useBindings } from "./useBindings.ts";
import type { Location } from "./find.ts";
import type { Preview } from "./usePreview.tsx";
import type { AgentTarget } from "./agent-context.ts";

export const tabs = {
  design: "Design",
  data: "Data",
  api: "API",
  code: "Code",
  changes: "Changes",
  project: "Project",
};
export type Tab = keyof typeof tabs;
export type DialogName =
  | "publish"
  | "agent"
  | "examples"
  | "restore"
  | "repair"
  | "binding"
  | "types"
  | "discard"
  | "reset"
  | "recorded"
  | "desktop"
  | "codespaces"
  | "diagnostics"
  | "new"
  | "copy"
  | "drafts"
  | "manage"
  | "tools";
export interface Work {
  base: Files;
  files: Files;
  model: AppModel;
  modelError: boolean;
  modified: string[];
  preview: Preview;
  bindings: ReturnType<typeof useBindings>;
  types: ReturnType<typeof useTypes>;
  tab: Tab;
  path: string;
  jump?: Location;
  editorUnavailable: boolean;
  setEditorUnavailable: (value: boolean) => void;
  recent: string[];
  draft: Draft;
  recovery?: Files;
  navigate: (tab: Tab, api?: Endpoint, field?: string) => void;
  code: (path: string, line?: number, column?: number, length?: number) => void;
  edit: (path: string, text: string, separateUndo?: boolean) => boolean;
  operation: (op: ModelOp, key?: string) => void;
  replace: (value: Files, key?: string) => void;
  applyExample: (files: Files) => void;
  agentTarget?: AgentTarget;
  show: (name: DialogName | null, target?: AgentTarget) => void;
  download: () => void;
  flush: () => Promise<Draft>;
  toast: (message: string) => void;
}
export const Workspace = createContext<Work | null>(null);
export function useWorkspace() {
  const context = useContext(Workspace);
  if (!context) throw new Error("Open a workspace");
  return context;
}

export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      // Restore focus while the dialog still belongs to the document.
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "modal wide" : "modal"}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="modal-head">
        <h2 id={heading}>{title}</h2>
        <button aria-label="Close" className="ghost icon" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Trace({ field, inspect }: { field: string; inspect?: (key: string) => void }) {
  const { code, navigate, model, files } = useWorkspace();
  const [choice, choose] = useState("");
  const columns = tableColumns("tasks", model);
  const selected =
    columns.find(([key]) => key === choice) ?? columns.find(([key]) => key === field) ?? columns[0];
  return (
    <div className="trace">
      <h3>Trace a task field</h3>
      <select
        aria-label="Task field to trace"
        value={selected[0]}
        onChange={(event) => choose(event.target.value)}
      >
        {columns.map(([key]) => (
          <option key={key} value={key}>
            {model.fields.find((f) => f.id === key)?.label ?? key}
          </option>
        ))}
      </select>
      <ol>
        <li>
          {selected[3]} · <code>{selected[0]}</code>
        </li>
        <li>
          <button
            className="link"
            onClick={() => {
              if (inspect) inspect(selected[0]);
              else navigate("api", "tasks", selected[0]);
              note("fieldQuery", "pass");
            }}
          >
            GET /api/tasks
          </button>
        </li>
        <li>
          <button
            className="link"
            onClick={() => {
              const source = describeColumn(files, model, "tasks", selected[0])?.projection;
              if (!source) return;
              const target = source.location;
              code(source.path, target?.line, target?.column, target?.length);
              note("fieldSource", "pass");
            }}
          >
            app.v_tasks
          </button>
        </li>
        <li>
          <button className="link" onClick={() => navigate("data", "tasks", selected[0])}>
            dbo.Tasks.{selected[0]}
          </button>
        </li>
      </ol>
    </div>
  );
}
