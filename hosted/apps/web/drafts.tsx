import { useEffect, useRef, useState } from "react";
import { projectName } from "./project-name.ts";
import { ExternalLink } from "lucide-react";
import { Modal, useWorkspace } from "./workspace.tsx";
import { useRemote } from "./remote.tsx";
import { note } from "./diagnostics.ts";
import { addDraft } from "./storage.ts";
import { draftPath, localDrafts, type LocalPage } from "./draft-list.ts";

function localLabel(id: string) {
  return id === "task-board" ? "Default draft" : "Draft " + id.slice(0, 8);
}
function OpenDraft({ id, label, context }: { id: string; label: string; context?: string }) {
  return (
    <a
      aria-label={context ? label + " · " + context + " · " + localLabel(id) : undefined}
      href={draftPath(id)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => note("draftOpen", "start")}
    >
      {label} <ExternalLink aria-hidden="true" />
    </a>
  );
}

export function MissingDraft() {
  const { draft, files, base, show } = useWorkspace();
  const { ready, project } = useRemote();
  const [dismissed, dismiss] = useState(false);
  if (
    dismissed ||
    !ready ||
    Object.keys(project).length ||
    draft.id === "task-board" ||
    draft.revision !== 0 ||
    files !== base
  )
    return null;
  return (
    <div className="storage-alert" role="status">
      This browser has no copy of the linked draft. You’re viewing the starter.
      <button className="link" onClick={() => show("restore")}>
        Open a project ZIP
      </button>
      <button className="link" onClick={() => dismiss(true)}>
        Dismiss
      </button>
    </div>
  );
}

export function Drafts() {
  const { show, draft, model, modelError, download } = useWorkspace();
  const [pages, setPages] = useState([""]);
  const [result, setResult] = useState<LocalPage | "error">();
  useEffect(() => {
    let active = true;
    const start = performance.now();
    setResult(undefined);
    localDrafts(draft.id, pages[pages.length - 1]).then(
      (data) => {
        if (!active) return;
        setResult(data);
        note(
          "draftList",
          data.partial ? "fail" : "pass",
          data.partial ? "unavailable" : "none",
          performance.now() - start,
        );
      },
      () => {
        if (!active) return;
        setResult("error");
        note("draftList", "fail", "unavailable", performance.now() - start);
      },
    );
    return () => {
      active = false;
    };
  }, [draft.id, pages]);
  const next = result && result !== "error" ? result.next : undefined;
  return (
    <Modal title="Drafts in this browser" wide close={() => show(null)}>
      <div className="stack draft-picker">
        <p>
          Drafts stay in this browser profile. Open a draft in a new tab to keep this one in place. To move
          your work to another device, download a project ZIP.
        </p>
        <section className="panel stack small">
          <p className="caption">Open now · {localLabel(draft.id)}</p>
          <h3>
            <bdi>{modelError ? "Model needs repair" : projectName(model.businessName)}</bdi>
          </h3>
          {draft.status === "memory" && (
            <p className="warning">This draft has unsaved changes. Keep this tab open and download a copy.</p>
          )}
          <div className="line">
            <button onClick={() => show("copy")}>Duplicate draft</button>
            <button onClick={() => show("new")}>New local draft</button>
            <button className="link" onClick={download}>
              Download project
            </button>
          </div>
        </section>
        <div className="line">
          <h3>Other drafts</h3>
          <button className="link push" onClick={() => setPages([""])}>
            Refresh drafts
          </button>
        </div>
        {result && result !== "error" && result.partial && (
          <p role="alert" className="warning">
            Some records couldn’t be read. Check browser storage, then refresh drafts.
          </p>
        )}
        <div role="status">
          {!result
            ? "Checking this browser…"
            : result === "error"
              ? "Storage unavailable. Keep this tab open and download your current work."
              : result.items.length
                ? "Page " +
                  pages.length +
                  " · " +
                  result.items.length +
                  (result.items.length === 1 ? " draft" : " drafts")
                : result.partial
                  ? "No readable drafts on this page."
                  : pages.length > 1 || next
                    ? "No other drafts on this page."
                    : "No other drafts saved in this browser."}
        </div>
        {result && result !== "error" && result.items.length > 0 && (
          <ul aria-label="Saved drafts" className="stack small draft-items">
            {result.items.map((item) => {
              const title =
                item.name ||
                (item.kind === "unavailable"
                  ? "Different workspace version"
                  : item.kind === "project"
                    ? "Project with no local edits"
                    : "Model needs repair");
              return (
                <li key={item.id} className="line panel">
                  <div>
                    <strong>
                      <bdi>{title}</bdi>
                    </strong>
                    <p className="caption">
                      {localLabel(item.id)}
                      {item.savedAt && (
                        <>
                          {" "}
                          · Saved{" "}
                          <time dateTime={new Date(item.savedAt).toISOString()}>
                            {new Date(item.savedAt).toLocaleString(undefined, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })}
                          </time>
                        </>
                      )}
                    </p>
                  </div>
                  {item.kind === "unavailable" ? (
                    <span className="caption">Unavailable here</span>
                  ) : (
                    <span className="push">
                      <OpenDraft id={item.id} label="Open draft" context={title} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="line">
          {pages.length > 1 && <button onClick={() => setPages(pages.slice(0, -1))}>Previous page</button>}
          {next && <button onClick={() => setPages([...pages, next])}>Next page</button>}
          <button className="push primary" onClick={() => show(null)}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function NewDraft({ copy }: { copy: boolean }) {
  const { base, files, show, download, flush } = useWorkspace();
  const { busy } = useRemote();
  const [state, setState] = useState<"ready" | "saving" | "failed">("ready");
  const [created, setCreated] = useState("");
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const close = () => show(null);
  async function create() {
    if (state === "saving" || created) return;
    setState("saving");
    const action = copy ? "draftCopy" : "draftNew";
    const start = performance.now();
    try {
      const source = await flush();
      if (!live.current) return;
      const id = await addDraft(copy ? files : base);
      note(action, "pass", "none", performance.now() - start);
      if (!live.current) return;
      // Never navigate away from an unsaved or busy tab.
      if (!busy && source.status !== "memory" && source.files === files) {
        location.assign(draftPath(id));
        return;
      }
      setCreated(id);
      setState("ready");
    } catch {
      note(action, "fail", "unavailable", performance.now() - start);
      if (live.current) setState("failed");
    }
  }
  return (
    <Modal title={copy ? "Duplicate this draft?" : "Start a separate draft?"} close={close}>
      <div className="stack">
        <p>
          {copy
            ? "Copy the current model, editable app files and tests to a separate draft. The copy uses the current starter."
            : "Start with the original template. Return to this draft from Drafts in this browser."}
        </p>
        <p>
          Opening the new draft in this tab resets sample edits and undo history. GitHub links, agent tasks
          and deployment records stay with the original project.
        </p>
        {state === "failed" && (
          <div role="alert" className="warning">
            Couldn’t save a separate draft. Check browser storage and download your work before leaving.
          </div>
        )}
        {created && (
          <p role="status">
            Saved a separate draft. Keep this tab open for your current work.{" "}
            <OpenDraft id={created} label="Open new draft" />
          </p>
        )}
        <div className="actions">
          {state === "failed" && <button onClick={download}>Download project</button>}
          <button onClick={close}>{created ? "Done" : state === "saving" ? "Close" : "Cancel"}</button>
          {!created && (
            <button className="primary" disabled={state === "saving"} onClick={create}>
              {state === "saving" ? "Saving…" : copy ? "Create copy" : "Start draft"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
