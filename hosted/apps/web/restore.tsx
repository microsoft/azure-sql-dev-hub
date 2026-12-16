import { useEffect, useRef, useState } from "react";
import { projectName } from "./project-name.ts";
import { ExternalLink, FolderArchive } from "lucide-react";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { editable, getModel, modelPath } from "../../packages/compiler/model.ts";
import type { ImportProblem, ImportResult, ImportReview } from "../../packages/github/restore.ts";
import { addDraft } from "./storage.ts";
import { note } from "./diagnostics.ts";
import { FileDiff } from "./code.tsx";
import { Modal, useWorkspace } from "./workspace.tsx";

const messages = {
  invalid:
    "Choose the original project ZIP, up to 6 MiB. Extracted, repacked or damaged files cannot be opened here.",
  unsupported:
    "This browser cannot read this ZIP format. Try a browser with raw DEFLATE support or inspect the files in VS Code.",
  validation:
    "The task board model is missing or invalid. Check model/app.json in the original project before exporting again.",
  policy:
    "The project may contain credentials. Review the original files, remove sensitive text and replace exposed credentials before continuing.",
  integrity:
    "The starter, protected files or receipt could not be verified. Use a matching workspace download or inspect the source in VS Code.",
  unavailable: "The local ZIP reader could not start or finish. Check access to the file and try again.",
  timeout: "Reading the ZIP took too long. Try a fresh download.",
  quota:
    "Couldn’t store a new draft. Check browser storage and available space. Keep your ZIP and try again.",
} satisfies Record<ImportProblem | "timeout" | "quota", string>;

function SourceReview({ review }: { review: ImportReview }) {
  const { base } = useWorkspace();
  const { files, updated, hasReceipt, hasRequest } = review;
  const model = getModel(files);
  const changes = changedPaths(base, files);
  const [selected, setSelected] = useState(
    changes.includes(modelPath) ? modelPath : changes.find(editable) || changes[0],
  );
  const [expanded, setExpanded] = useState(false);
  const custom = changes.filter((name) => name.startsWith("dab/ui/src/") && editable(name));
  return (
    <>
      <section className="panel stack small">
        <div className="line" role="status">
          <FolderArchive />
          <h3>
            <bdi>{projectName(model.businessName)}</bdi>
          </h3>
        </div>
        <p>
          Team task board · {changes.length} changed {changes.length === 1 ? "file" : "files"} compared with
          the current starter
        </p>
        {model.fields.length > 0 && (
          <p>Custom fields · {model.fields.map((field) => field.label).join(", ")}</p>
        )}
        {!!custom.length && (
          <p>
            Preview changes · {custom.length} edited UI {custom.length === 1 ? "file" : "files"}
          </p>
        )}
        {hasReceipt && (
          <p>
            The source digest matches a local receipt. This cannot verify a deployment. The receipt stays in
            the ZIP.
          </p>
        )}
        {hasRequest && <p>The saved brief and agent requests stay in the ZIP.</p>}
        {!!updated.length && (
          <details>
            <summary>Use {updated.length} current starter files in place of older versions</summary>
            <ul>
              {updated.map((name) => (
                <li key={name}>
                  <code>{name}</code>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      {selected && (
        <details className="review-file" onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary>Compare files with the starter</summary>
          <div className="stack small">
            <label className="stack small">
              Changed file
              <select value={selected} onChange={(event) => setSelected(event.target.value)}>
                {changes.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {expanded && <FileDiff base={base} files={files} path={selected} />}
          </div>
        </details>
      )}
      <p>
        Only continue with source you trust. Opening the draft runs its UI in the isolated preview with sample
        data. Creating the draft does not run SQL or install packages.
      </p>
    </>
  );
}

export function RestoreProject() {
  const { base, show } = useWorkspace();
  const [review, setReview] = useState<ImportReview>();
  const [problem, setProblem] = useState<keyof typeof messages>();
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [id, setId] = useState<string>();
  const pending = useRef<{ worker: Worker; timer: number }>();
  function stop() {
    if (!pending.current) return;
    window.clearTimeout(pending.current.timer);
    pending.current.worker.terminate();
    pending.current = undefined;
  }
  useEffect(() => stop, []);
  function inspect(file: File) {
    stop();
    setReview(undefined);
    setProblem(undefined);
    setReading(true);
    const started = performance.now();
    function finish(result: ImportResult | { problem: "timeout" }) {
      stop();
      setReading(false);
      if ("problem" in result) {
        setProblem(result.problem);
        note("zipReview", "fail", result.problem, performance.now() - started);
      } else {
        setReview(result.review);
        note("zipReview", "pass", "none", performance.now() - started);
      }
    }
    try {
      const worker = new Worker("/workers/restore.js");
      pending.current = { worker, timer: window.setTimeout(() => finish({ problem: "timeout" }), 15000) };
      worker.onmessage = ({ data }: MessageEvent<ImportResult>) => {
        if (worker === pending.current?.worker) finish(data);
      };
      worker.onerror = worker.onmessageerror = () => {
        if (worker === pending.current?.worker) finish({ problem: "unavailable" });
      };
      worker.postMessage({ file, base });
    } catch {
      finish({ problem: "unavailable" });
    }
  }
  async function save() {
    if (!review || saving || reading) return;
    setSaving(true);
    setProblem(undefined);
    try {
      const created = await addDraft(review.files);
      setId(created);
      note("draftRestored", "pass");
    } catch {
      setProblem("quota");
      note("draftRestored", "fail", "quota");
    } finally {
      setSaving(false);
    }
  }
  const close = () => {
    if (!saving) show(null);
  };
  return (
    <Modal title="Open a project ZIP" wide={!!review && !id} close={close}>
      {id ? (
        <div className="stack">
          <p role="status">Saved a separate draft in this browser. Your current draft is unchanged.</p>
          <p>Open the new draft in another tab. Bookmark its address to return later.</p>
          <div className="line">
            <a
              className="primary restored-link"
              href={"/?draft=" + id}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open restored draft <ExternalLink />
            </a>
            <button onClick={close}>Done</button>
          </div>
        </div>
      ) : (
        <div className="stack restore-project">
          <p>
            Choose a ZIP from <strong>Download project</strong> or <strong>Download saved revision</strong>.
            The ZIP stays on this device.
          </p>
          <label className="stack small">
            Project ZIP
            <input
              type="file"
              accept=".zip,application/zip"
              disabled={saving}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) inspect(file);
              }}
            />
          </label>
          {reading && <p role="status">Checking files and starter version…</p>}
          {problem && problem !== "quota" && (
            <p role="alert" className="warning">
              {messages[problem]}
            </p>
          )}
          {review && <SourceReview review={review} />}
          <p className="caption">
            Sample rows reset. Account connections, GitHub history and Azure resources stay separate.
          </p>
          {problem === "quota" && (
            <p role="alert" className="warning">
              {messages.quota}
            </p>
          )}
          <div className="line">
            {review && (
              <button className="primary" disabled={saving} onClick={save}>
                {saving ? "Saving…" : "Create separate draft"}
              </button>
            )}
            <button disabled={saving} onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
