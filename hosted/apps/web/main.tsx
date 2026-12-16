import { createRoot } from "react-dom/client";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  CircleAlert,
  Download,
  Maximize2,
  Menu,
  Minimize2,
  Pause,
  Redo2,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { SimulationLabel } from "./provider-mode.tsx";
import { projectName } from "./project-name.ts";
import { config, githubEnabled } from "../config.ts";
import { apply, cardPath, compile, editable, getModel, modelPath } from "../../packages/compiler/model.ts";
import { archive, changedPaths } from "../../packages/contracts/integrity.ts";
import type { Files, ModelOp } from "../../packages/contracts/index.ts";
import { available, ControlError } from "../../packages/checks/controls.ts";
import { edits } from "../../packages/compiler/draft.ts";
import { clearRecovery, draftWriter, loadDraft, validDraftId, type Draft } from "./storage.ts";
import { useTypes } from "./useTypes.ts";
import { useBindings } from "./useBindings.ts";
import { usePreview } from "./usePreview.tsx";
import { recentPaths, type Location } from "./find.ts";
import { update } from "./history.ts";
import { tabs, Workspace, type Tab, type DialogName } from "./workspace.tsx";
import { acceptsSource } from "./source-input.ts";
import { download, monitorFailures, note } from "./diagnostics.ts";
import { loadStarter, StarterError } from "./starter-loader.ts";
import { LaunchHelp } from "./launch-help.tsx";
import { Screens, Inspector } from "./design.tsx";
import type { Endpoint } from "../../packages/preview-data/index.ts";
import { Api } from "./api.tsx";
import { Data } from "./data.tsx";
import { Changes, Editor, FilesPane } from "./code.tsx";
import { Project } from "./project.tsx";
import { MissingDraft } from "./drafts.tsx";
import { Dialogs } from "./dialogs.tsx";
import type { AgentTarget } from "./agent-context.ts";
import { captureGitHub } from "../../packages/github/auth.ts";
import { RemoteProvider } from "./remote.tsx";
import "./style.css";
import "./panels.css";

declare const __STARTER_BYTES__: number;

function App({ base, initial }: { base: Files; initial: Draft }) {
  const [history, dispatch] = useReducer(update, { past: [], present: initial.files, future: [] });
  const files = history.present;
  const [draft, setDraft] = useState(initial);
  const writer = useMemo(() => draftWriter(initial, setDraft), [initial]);
  const [tab, setTab] = useState<Tab>("design");
  const [path, setPath] = useState(cardPath);
  const [editorUnavailable, setEditorUnavailable] = useState(false);
  const [jump, setJump] = useState<Location>();
  const [recent, setRecent] = useState([cardPath]);
  const [full, setFull] = useState(false);
  const [properties, setProperties] = useState(false);
  const [agentTarget, setTarget] = useState<AgentTarget | undefined>(
    launchLoans ? { kind: "loans" } : undefined,
  );
  function show(name: DialogName | null, target?: AgentTarget) {
    setTarget(name === "agent" ? target : undefined);
    setDialog(name);
  }
  const [dialog, setDialog] = useState<DialogName | null>(() =>
    callback?.mode === "redirect" && callback.intent !== "brief"
      ? callback.intent
      : new URL(location.href).searchParams.get("intent") === "agent"
        ? "agent"
        : launchLoans
          ? "examples"
          : null,
  );
  const [notice, toast] = useState("");
  const [problemText, setProblemText] = useState("");
  const lastModel = useRef(getModel(base));
  let modelError = false;
  try {
    lastModel.current = getModel(files);
  } catch {
    modelError = true;
  }
  const model = lastModel.current;
  const [name, setName] = useState(model.businessName);
  const preview = usePreview(files);
  const bindings = useBindings(base, files);
  const types = useTypes(files, modelError);
  useEffect(() => setJump(undefined), [files]);
  const firstPreview = useRef(true);
  const firstEdit = useRef<"waiting" | "started" | "ready">("waiting");
  function edited(next: Files, when = performance.now()) {
    preview.trackEdit(next, when);
    if (firstEdit.current !== "waiting") return;
    firstEdit.current = "started";
    note("firstEdit", "start", "none", when);
  }
  useEffect(() => {
    if (!preview.healthy) return;
    if (firstPreview.current) {
      firstPreview.current = false;
      note("previewReady", "pass", "none", performance.now());
    }
    if (firstEdit.current === "started" && !modelError && files !== initial.files) {
      firstEdit.current = "ready";
      note("firstEditReady", "pass", "none", performance.now());
    }
  }, [preview.healthy, files, initial, modelError]);
  const modified = useMemo(() => changedPaths(base, files), [files, base]);
  const storage =
    draft.status === "memory"
      ? "Unsaved · Download a copy"
      : draft.files !== files
        ? "Saving…"
        : draft.status === "conflict"
          ? "Saved as a separate copy"
          : !draft.revision && draft.id !== "task-board"
            ? "No local edits"
            : "Saved in this browser";

  useEffect(() => {
    setName(model.businessName);
    document.title = projectName(model.businessName) + " task board | SQL Developer Hub";
  }, [model.businessName]);
  const lastPreview = preview.lastRendered ?? initial.recovery;
  const recovery = lastPreview && lastPreview !== files ? lastPreview : undefined;
  useEffect(() => {
    if (files !== writer.read().files) void writer.save(files, recovery);
  }, [files, writer, recovery]);
  useEffect(() => {
    if (preview.healthy && draft.files === files && draft.recovery) void clearRecovery(draft);
  }, [draft, files, preview.healthy]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => toast(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (
        files !== writer.read().files ||
        draft.files !== files ||
        (draft.status === "memory" && modified.length)
      ) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [files, writer, draft, modified]);
  useEffect(() => {
    if (!Object.hasOwn(files, path)) setPath(cardPath);
  }, [files, path]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !dialog) setFull(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [dialog]);

  const [entry, setEntry] = useState<{ endpoint: Endpoint; field?: string }>({ endpoint: "tasks" });
  function navigate(next: Tab, endpoint: Endpoint = "tasks", field?: string) {
    if (next === "api" || next === "data") setEntry({ endpoint, field });
    toast("");
    setTab(next);
    setProperties(false);
    setFull(false);
    note(next, "pass");
  }
  function code(next: string, line = 0, column = 1, length?: number) {
    if (Object.hasOwn(files, next)) {
      setPath(next);
      setRecent((previous) => recentPaths(previous, next));
      setJump(line > 0 ? { path: next, line, column, length } : undefined);
      navigate("code");
    }
  }
  function replace(next: Files, key?: string) {
    dispatch({ type: "apply", next, key, at: performance.now() });
  }
  function operation(op: ModelOp, key?: string) {
    if (modelError) return;
    try {
      const when = performance.now();
      const next = compile(files, apply(model, op));
      edited(next, when);
      replace(next, key);
      note(op.op === "addField" ? "field" : "edit", "pass");
      setProblemText("");
    } catch (error) {
      setProblemText(error instanceof Error ? error.message : "Check the field and try again.");
      note("edit", "fail", "validation");
    }
  }
  function edit(path: string, text: string, separateUndo = false) {
    if (!editable(path)) return false;
    const when = performance.now();
    if (!acceptsSource(text, toast)) return false;
    let next: Files = { ...files, [path]: text };
    if (path === modelPath) {
      try {
        next = { ...compile(next, getModel(next)), [modelPath]: text };
      } catch {
        /* Preserve a repairable invalid draft in Code. */
      }
    }
    if (files[path] !== text) edited(next, when);
    replace(next, separateUndo ? undefined : path);
    return true;
  }
  function downloadZip() {
    try {
      download(
        new Blob([new Uint8Array(archive(files))], { type: "application/zip" }),
        "team-task-board.zip",
      );
      note("export", "pass");
    } catch {
      toast("Check file names and sizes before downloading.");
      note("export", "fail", "validation");
    }
  }
  function timeTravel(type: "undo" | "redo") {
    dispatch({ type });
    note(type, "pass");
    setProblemText("");
  }
  function commitName() {
    if (!name.trim()) {
      setName(model.businessName);
      return;
    }
    if (name.trim() !== model.businessName) operation({ op: "rename", value: name });
    else setName(model.businessName);
  }
  const content = {
    base,
    files,
    model,
    modelError,
    preview,
    bindings,
    types,
    modified,
    tab,
    path: Object.hasOwn(files, path) ? path : cardPath,
    jump,
    editorUnavailable,
    setEditorUnavailable,
    recent,
    draft,
    recovery,
    navigate,
    code,
    operation,
    replace,
    applyExample(next: Files) {
      edited(next);
      replace(next);
      note("exampleApplied", "pass");
    },
    edit,
    download: downloadZip,
    agentTarget,
    show,
    async flush() {
      await writer.flush();
      return writer.read();
    },
    toast,
  };
  const p = preview.problem;
  const group = tab === "design" || tab === "code";
  const top = (
    <>
      <button
        className="ghost"
        title="Undo"
        aria-label="Undo"
        disabled={!history.past.length}
        onClick={() => timeTravel("undo")}
      >
        <Undo2 />
        <span>Undo</span>
      </button>
      <button
        className="ghost"
        title="Redo"
        aria-label="Redo"
        disabled={!history.future.length}
        onClick={() => timeTravel("redo")}
      >
        <Redo2 />
        <span>Redo</span>
      </button>
    </>
  );
  return (
    <Workspace.Provider value={content}>
      <RemoteProvider callback={callback?.mode === "redirect" ? callback : undefined}>
        <div
          className={"workspace " + (full ? "full " : "") + "tab-" + tab + (properties ? " properties" : "")}
        >
          <header className="topbar">
            <a className="brand" href={config.hub}>
              <span>SQL</span>
              <b>Developer Hub</b>
            </a>
            <ChevronRight className="crumb" />
            <a className="crumb" href={config.hub + "templates/task-board/"}>
              Team task board
            </a>
            <ChevronRight className="crumb" />
            <div className="name-wrap">
              <input
                className="business"
                id="business"
                aria-label="Business name"
                maxLength={72}
                value={name}
                disabled={modelError}
                onChange={(e) => setName(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
              <span role="status" className={"save-status " + draft.status}>
                {storage}
              </span>
            </div>
            <div className="toolbar">
              <SimulationLabel />
              {top}
            </div>
            <button
              className="ghost phone-tools"
              aria-label="Workspace tools"
              aria-haspopup="dialog"
              onClick={() => show("tools")}
            >
              <Menu />
            </button>
            <button className="primary publish" onClick={() => show("publish")}>
              {githubEnabled ? "Publish" : "Export"}
            </button>
          </header>
          <nav className="phone" aria-label="Mobile workspace">
            <button
              aria-current={tab === "design" && !properties ? "page" : undefined}
              onClick={() => navigate("design")}
            >
              Preview
            </button>
            <button
              aria-current={properties ? "page" : undefined}
              onClick={() => {
                navigate("design");
                setProperties(true);
              }}
            >
              Properties
            </button>
            <button aria-current={tab === "data" ? "page" : undefined} onClick={() => navigate("data")}>
              Data
            </button>
            <button onClick={() => show("publish")}>{githubEnabled ? "Publish" : "Export"}</button>
          </nav>
          <nav className="tabs" aria-label="Workspace">
            {Object.entries(tabs).map(([id, label]) => (
              <button
                key={id}
                aria-current={tab === id ? "page" : undefined}
                onClick={() => navigate(id as Tab)}
              >
                {label}
                {id === "changes" && modified.length > 0 && <span className="count">{modified.length}</span>}
              </button>
            ))}
            <div className="tools push">
              <span className="badge">Preview data</span>
              {tab === "design" && (
                <>
                  <button className="link" onClick={preview.reset}>
                    <RotateCcw />
                    Reset sample data
                  </button>
                  <button onClick={() => setFull(true)}>
                    <Maximize2 />
                    Full preview
                  </button>
                </>
              )}
            </div>
          </nav>
          {(draft.status !== "saved" || problemText) && (
            <div className="storage-alert" role="alert">
              {problemText ||
                (draft.status === "conflict"
                  ? "Another tab changed this draft. Your changes are in a separate copy. Bookmark this URL."
                  : "Browser storage is unavailable. Download your work before leaving.")}
              {problemText ? (
                <button className="link" onClick={() => setProblemText("")}>
                  Dismiss
                </button>
              ) : (
                <button className="link" onClick={downloadZip}>
                  Download
                </button>
              )}
            </div>
          )}
          {draft.status === "saved" && !problemText && <MissingDraft />}
          <main className="workarea">
            <div className={"preview-grid " + tab} hidden={!group}>
              {tab === "code" ? <FilesPane /> : <Screens />}
              {tab === "code" && <Editor />}
              <section className="canvas" key="canvas">
                {full && (
                  <button className="exit-full" onClick={() => setFull(false)}>
                    <Minimize2 />
                    Exit full preview
                  </button>
                )}
                {p && (
                  <div role="alert" className="warning">
                    <b>
                      {preview.hasPreview
                        ? "Showing the last version that compiled"
                        : "Cannot show this preview"}
                    </b>
                    <p>{p.message}</p>
                    <div className="line">
                      {p.file ? (
                        <button className="link" onClick={() => code(p.file, p.line)}>
                          Jump to error
                        </button>
                      ) : (
                        <button onClick={preview.restart}>Restart preview</button>
                      )}
                      {(recovery || modified.length > 0) && (
                        <button className="link" onClick={() => show("repair")}>
                          Recover source
                        </button>
                      )}
                      <button
                        className="link"
                        onClick={() => show("agent", { kind: "repair", path: p.file, line: p.line })}
                      >
                        Ask agent to fix
                      </button>
                    </div>
                  </div>
                )}
                <div className="preview-box">
                  {preview.frame}
                  {preview.loading && (
                    <span role="status" className="building">
                      {preview.hasPreview ? "Updating…" : "Starting preview…"}
                    </span>
                  )}
                </div>
                <div className="canvas-note">
                  <span>
                    {githubEnabled
                      ? "Your design and code will publish."
                      : "The ZIP includes your design and code."}{" "}
                    Changes to sample rows stay here.{" "}
                    <button className="link" onClick={() => navigate("changes")}>
                      See included files
                    </button>
                  </span>
                  <button className="ghost" onClick={preview.pause}>
                    {!preview.paused && <Pause />}
                    {preview.paused ? "Resume" : "Pause"} preview
                  </button>
                </div>
              </section>
              {tab !== "code" && <Inspector />}
            </div>
            {tab === "data" && (
              <Data
                initial={entry.endpoint === "task-commands" ? "tasks" : entry.endpoint}
                inspect={entry.field}
              />
            )}
            {tab === "api" && <Api initial={entry.endpoint} column={entry.field} />}
            {tab === "changes" && <Changes />}
            {tab === "project" && <Project />}
          </main>
          <footer>
            <span>Clearing site data will remove this draft.</span>
            <button className="link" onClick={downloadZip}>
              <Download />
              Download project
            </button>
            <button className="link" onClick={() => show("drafts")}>
              Drafts
            </button>
            <button className="link" onClick={() => show("restore")}>
              Open ZIP
            </button>
            <button className="link push" onClick={() => show("diagnostics")}>
              Diagnostics
            </button>
            <span className="line">
              {preview.healthy ? <Check /> : p ? <CircleAlert /> : null}
              {preview.healthy
                ? "Running on sample data"
                : preview.paused
                  ? "Preview paused"
                  : p
                    ? "Check preview"
                    : "Building…"}
            </span>
          </footer>
          {dialog && <Dialogs name={dialog} />}
          {notice && (
            <div className="toast" role="status">
              {notice}
            </div>
          )}
        </div>
      </RemoteProvider>
    </Workspace.Provider>
  );
}

const callback = location.origin === config.workspace ? captureGitHub() : undefined;
// Only an explicit, public example link can suggest a preset. Consume it once.
// Never read free-form text from a launch URL or overwrite a pending task.
const launch = new URL(location.href);
const launchLoans =
  !callback &&
  launch.origin === config.workspace &&
  launch.hash === "#equipment-loans" &&
  launch.searchParams.get("template") === "task-board" &&
  launch.searchParams.get("variant") === "react-dab" &&
  (!launch.searchParams.has("intent") || launch.searchParams.get("intent") === "agent");
if (launchLoans) history.replaceState(null, "", launch.pathname + launch.search);
monitorFailures();
const root = createRoot(document.getElementById("root")!);
function controlsCause(error: unknown) {
  if (error instanceof ControlError) {
    if (error.issue === "outdated") return "stale";
    if (error.issue === "paused") return "policy";
  }
  return "unavailable";
}
async function start() {
  const started = performance.now();
  if (callback?.mode === "popup" || callback?.mode === "problem") {
    root.render(
      <main className="center">
        <h1>
          {callback.mode === "problem"
            ? "This sign-in request is no longer valid"
            : "Return to the workspace"}
        </h1>
        <p>
          {callback.mode === "problem"
            ? "Start a new GitHub sign-in from your project."
            : "You can close this window. If the workspace is waiting, try signing in in that tab."}
        </p>
        <a href="/">Open workspace</a>
      </main>,
    );
    return;
  }
  const query = new URL(location.href).searchParams;
  if (location.origin === config.workspace && query.get("intent") === "brief") {
    try {
      document.title = "Build on GitHub | Azure SQL Developer Hub";
      const { openBrief, BriefWorkspace } = await import("./ideas/workspace.tsx");
      const start = await openBrief(query);
      root.render(
        <BriefWorkspace
          start={start}
          callback={callback?.mode === "redirect" && callback.intent === "brief" ? callback : undefined}
        />,
      );
      note("ideaOpen", "pass", "none", performance.now() - started);
    } catch (error) {
      const blocked = error instanceof ControlError;
      const cause = controlsCause(error);
      note("ideaOpen", "blocked", cause, performance.now() - started);
      root.render(
        <main className="center">
          <h1>
            {blocked ? "Brief workspace temporarily unavailable" : "This project brief couldn’t be opened"}
          </h1>
          <p>
            {blocked
              ? cause === "stale"
                ? "Refresh this page to check the latest version. Your saved work is unchanged."
                : "Try again later. Your saved work is unchanged."
              : "This link might belong to another browser or an earlier version. Use the original browser profile or open a new brief."}
          </p>
          <a href={config.hub + "templates/"}>Browse templates</a>
          <LaunchHelp brief />
        </main>,
      );
    }
    return;
  }
  if (
    location.origin !== config.workspace ||
    (query.has("draft") && (query.getAll("draft").length !== 1 || !validDraftId(query.get("draft")!))) ||
    (query.has("template") && query.get("template") !== "task-board") ||
    (query.has("variant") && query.get("variant") !== "react-dab")
  ) {
    root.render(
      <main className="center">
        <h1>This workspace link is unavailable</h1>
        <a href={config.hub + "templates/"}>Browse templates</a>
      </main>,
    );
    return;
  }
  try {
    root.render(
      <main className="center">
        <p>Checking the task board package…</p>
      </main>,
    );
    const files = await loadStarter(config.starterHash, __STARTER_BYTES__);
    note("package", "pass", "none", performance.now() - started);
    const draft = await loadDraft(files);
    try {
      await available(config, "launch");
    } catch (error) {
      const cause = controlsCause(error);
      note("open", "blocked", cause, performance.now() - started);
      root.render(
        <main className="center">
          <h1>Workspace temporarily unavailable</h1>
          <p>
            {cause === "stale"
              ? "The starter and workspace are from different versions. Reload to check for updates."
              : cause === "policy"
                ? "New sessions are on hold. Try again later."
                : "We couldn’t check whether this starter is available. Check your connection and try again."}
          </p>
          <p>The preview has not run. Your browser draft is unchanged.</p>
          {draft.revision > 0 && draft.files !== files && (
            <button
              onClick={() =>
                download(
                  new Blob([new Uint8Array(archive(edits(draft.files)))], { type: "application/zip" }),
                  "task-board-editable-files.zip",
                )
              }
            >
              Download editable files only
            </button>
          )}
          <button className="primary" onClick={() => location.reload()}>
            Reload workspace
          </button>
          <a href={config.hub + "templates/"}>Browse templates</a>
          <LaunchHelp />
        </main>,
      );
      return;
    }
    root.render(<App initial={draft} base={files} />);
    note("open", "pass", "none", performance.now() - started);
  } catch (error) {
    const cause = error instanceof StarterError ? error.cause : "unknown";
    note(cause === "unknown" ? "open" : "package", "fail", cause, performance.now() - started);
    const [title, action] = {
      network: ["Couldn’t reach the starter", "Check your connection and try again."],
      timeout: [
        "The starter took too long",
        "The download stopped after 30 seconds. Check your connection and try again.",
      ],
      unavailable: [
        "Starter download unavailable",
        "The workspace could not get the package. Try again shortly.",
      ],
      integrity: [
        "Couldn’t verify the starter",
        "The package did not match this workspace. Reload the page for the latest version.",
      ],
      unknown: ["Couldn’t open the workspace", "Reload the page and try again."],
    }[cause];
    const reload = cause === "integrity" || cause === "unknown";
    root.render(
      <main className="center">
        <h1>{title}</h1>
        <p>{action}</p>
        <p>Your browser draft is unchanged.</p>
        <button className="primary" onClick={reload ? () => location.reload() : start}>
          {reload ? "Reload workspace" : "Try again"}
        </button>
        {!reload && (
          <a href="/starter.html" referrerPolicy="no-referrer">
            Get the original task board
          </a>
        )}
        <LaunchHelp />
      </main>,
    );
  }
}
void start();
