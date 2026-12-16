import { createContext, useContext, useLayoutEffect, useId, useRef, type ReactNode } from "react";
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
  navigate: (tab: Tab, api?: Endpoint) => void;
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
export function Trace({ field, inspect }: { field: string; inspect?: () => void }) {
  const { code, navigate } = useWorkspace();
  return (
    <div className="trace">
      <h3>Trace this field</h3>
      <ol>
        <li>
          Task card <code>{field}</code>
        </li>
        <li>
          <button className="link" onClick={inspect ?? (() => navigate("api"))}>
            GET /api/tasks
          </button>
        </li>
        <li>
          <button className="link" onClick={() => code("db/generated/views.sql")}>
            app.v_tasks
          </button>
        </li>
        <li>
          <button className="link" onClick={() => navigate("data")}>
            dbo.Tasks.{field}
          </button>
        </li>
      </ol>
    </div>
  );
}
