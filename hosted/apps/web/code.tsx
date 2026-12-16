import { useState, useEffect, useRef } from "react";
import { diffLines } from "diff";
import { LockKeyhole } from "lucide-react";
import { useWorkspace, Modal } from "./workspace.tsx";
import { components } from "./agent-context.ts";
import { TypeCheckButton } from "./types.tsx";
import { BindingNote } from "./binding-note.tsx";
import { useRemote } from "./remote.tsx";
import { modelOutput } from "./find.ts";
import { SourceTools } from "./source-tools.tsx";
import { FileTools } from "./find-controls.tsx";
import { editable, modelPath, uiRoot } from "../../packages/compiler/model.ts";
import type { Files } from "../../packages/contracts/index.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { guardInsertions, type ReadSelection } from "./source-input.ts";
import { FullEditor } from "./full-editor.tsx";

const short = (path: string) => (path.startsWith(uiRoot) ? path.slice(uiRoot.length) : path);

export function FilesPane() {
  const { files, path, modified, code } = useWorkspace();
  const [focused, setFocused] = useState<string>();
  const paths = Object.keys(files).sort();
  const groups = {
    Editable: paths.filter(editable),
    "Model outputs": paths.filter(modelOutput),
    "Project files": paths.filter((f) => !editable(f) && !modelOutput(f)),
  };
  return (
    <aside
      className="rail files"
      aria-label="File explorer"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(undefined);
      }}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
        const items = Array.from(e.currentTarget.querySelectorAll("button"));
        const index = items.findIndex((item) => item === e.target);
        const next =
          e.key === "ArrowDown"
            ? index + 1
            : e.key === "ArrowUp"
              ? index - 1
              : e.key === "Home"
                ? 0
                : e.key === "End"
                  ? items.length - 1
                  : undefined;
        if (index < 0 || next === undefined) return;
        e.preventDefault();
        items[next]?.focus();
      }}
    >
      {Object.entries(groups).map(([name, items]) => (
        <div key={name}>
          <h2 className="overline">{name}</h2>
          {items.map((file) => (
            <button
              key={file}
              title={file}
              className="nav-option"
              tabIndex={(focused ?? path) === file ? 0 : -1}
              onFocus={() => setFocused(file)}
              aria-pressed={path === file}
              onClick={() => code(file)}
            >
              <span>{short(file)}</span>
              {modified.includes(file) && <b aria-label="Modified">M</b>}
            </button>
          ))}
        </div>
      ))}
    </aside>
  );
}
export function Editor() {
  const {
    base,
    files,
    preview,
    path,
    navigate,
    edit,
    code,
    show,
    recovery,
    modified,
    bindings,
    jump,
    editorUnavailable,
    setEditorUnavailable,
    toast,
    types,
  } = useWorkspace();
  const { project } = useRemote();
  const original = base[path] ?? project.saved?.files[path];
  const errors =
    types.state.status === "done" ? types.state.findings.problems.filter((p) => p.file === path) : [];
  const detached = bindings.issues.some((b) => components[b.slot].path === path && !bindings.kept(b.slot));
  const problems = preview.problem ? 1 : errors.length + Number(detached);
  const [simple, setPlain] = useState(() => innerWidth < 760);
  const plain = simple || editorUnavailable;
  const [reset, setReset] = useState(false);
  const locked = !editable(path);
  const surface = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const cursor = useRef<ReadSelection>();
  useEffect(
    () => (locked ? undefined : guardInsertions(surface.current!, toast, () => cursor.current?.())),
    [locked, toast],
  );
  useEffect(() => {
    const field = input.current;
    if (!plain || !field || jump?.path !== path) return;
    const lines = field.value.split("\n");
    const row = Math.min(lines.length, jump.line) - 1;
    const column = Math.min(jump.column - 1, lines[row].length);
    const start = lines.slice(0, row).reduce((n, s) => n + s.length + 1, 0) + column;
    field.focus({ preventScroll: true });
    field.setSelectionRange(start, start + (jump.length ?? 0));
    const css = getComputedStyle(field);
    field.scrollTop = Math.max(0, row * parseFloat(css.lineHeight) - field.clientHeight / 2);
    field.scrollLeft = Math.max(0, column * parseFloat(css.fontSize) * 0.6 - field.clientWidth / 2);
  }, [path, plain, jump]);
  return (
    <section className="source" ref={surface}>
      <div className="editor-bar line">
        <select aria-label="Project file" value={path} onChange={(e) => code(e.target.value)}>
          {Object.keys(files)
            .sort()
            .map((f) => (
              <option value={f} key={f}>
                {short(f)}
              </option>
            ))}
        </select>
        <FileTools plain={plain} />
        {locked ? (
          <span>
            <LockKeyhole /> Read-only
          </span>
        ) : original === undefined ? (
          <span
            className="caption"
            title="This file was added to the draft. There is no original version to restore."
          >
            New file
          </span>
        ) : (
          <button className="ghost" disabled={files[path] === original} onClick={() => setReset(true)}>
            Reset file
          </button>
        )}
        <button
          className="ghost"
          onClick={() => {
            setEditorUnavailable(false);
            setPlain(!plain);
          }}
        >
          {plain ? "Full editor" : "Text editor"}
        </button>
        <SourceTools
          cursor={() => (plain ? input.current?.selectionStart : cursor.current?.()?.start)}
          review={(value) => <FileDiff path={path} base={files} files={{ [path]: value }} />}
        />
      </div>
      {plain ? (
        <textarea
          ref={input}
          className="text-editor"
          aria-label={"Source for " + path}
          value={files[path]}
          spellCheck={false}
          readOnly={locked}
          onChange={(e) => edit(path, e.target.value)}
        />
      ) : (
        <FullEditor cursor={cursor} fallback={setEditorUnavailable} />
      )}
      <div className="problems">
        <div className="line">
          <h3>Problems {problems}</h3>
          <TypeCheckButton />
          {preview.problem && (recovery || modified.length > 0) && (
            <button className="link repair-phone" onClick={() => show("repair")}>
              Recover source
            </button>
          )}
          {!locked && path.startsWith(uiRoot) && !preview.problem && (
            <button className="link" onClick={() => show("agent", { kind: "file", path })}>
              Ask about this file
            </button>
          )}
          <button className="link" onClick={() => navigate("changes")}>
            View changes
          </button>
        </div>
        {editorUnavailable && (
          <p role="status" className="warning">
            The full editor is unavailable. Continue in the text editor or choose Full editor to retry. Save
            or download your work before reloading.
          </p>
        )}
        {!preview.problem && <BindingNote path={path} />}
        {preview.problem ? (
          <p role="alert" className="error">
            {short(preview.problem.file)} {preview.problem.line || ""} {preview.problem.message}
          </p>
        ) : errors.length ? (
          <p className="error">
            Line {errors[0].line} · TS{errors[0].code} · <bdi>{errors[0].message}</bdi>
          </p>
        ) : (
          <p>
            {modelOutput(path) ? (
              <>
                Generated from{" "}
                <button className="link" onClick={() => code(modelPath)}>
                  model/app.json
                </button>
                .{" "}
                <button className="link" onClick={() => navigate("data")}>
                  Review fields in Data
                </button>
              </>
            ) : locked ? (
              "Read-only in this workspace. Download to edit all files."
            ) : (
              "Preview checks syntax. Check types to review the whole app source."
            )}
          </p>
        )}
      </div>
      {reset && original !== undefined && (
        <Modal title="Reset this file?" close={() => setReset(false)} wide>
          <div className="repair stack">
            <p>
              Replace this draft file with the{" "}
              {base[path] === undefined ? "last saved GitHub" : "current template"} version. You can undo this
              change.
            </p>
            <p className="caption">Lines marked − will be removed. Lines marked + will be added.</p>
            <FileDiff path={path} base={files} files={{ [path]: original }} />
          </div>
          <div className="actions">
            <button onClick={() => setReset(false)}>Cancel</button>
            <button
              className="primary"
              onClick={() => {
                edit(path, original);
                setReset(false);
              }}
            >
              Reset file
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

export function FileDiff({
  base,
  files,
  path,
  anchor,
}: {
  base: Files;
  files: Files;
  path: string;
  anchor?: boolean;
}) {
  const parts = diffLines(base[path] || "", files[path] || "", { maxEditLength: 1600, timeout: 120 });
  return (
    <article className="diff" id={anchor ? "diff-" + path : undefined}>
      <h3>
        <code>
          {path.split("/").map((part, index) => (
            <span key={index}>
              {index > 0 && (
                <>
                  /<wbr />
                </>
              )}
              {part}
            </span>
          ))}
        </code>
      </h3>
      <pre tabIndex={0}>
        {parts
          ? parts.map((part, i) => {
              const lines = part.value.replace(/\n$/, "").split("\n");
              const visible =
                !part.added && !part.removed && lines.length > 10
                  ? [...lines.slice(0, 3), "⋯ " + (lines.length - 6) + " unchanged lines", ...lines.slice(-3)]
                  : lines;
              return (
                <span key={i} className={part.added ? "added" : part.removed ? "removed" : ""}>
                  {visible
                    .map((line) => (part.added ? "+ " : part.removed ? "- " : "  ") + line + "\n")
                    .join("")}
                </span>
              );
            })
          : "Large change. Open the source or download it to compare."}
      </pre>
    </article>
  );
}

export function Changes() {
  const { files, base, preview, download, show, modified, navigate } = useWorkspace();
  return (
    <div className="three changes">
      <aside className="rail">
        <button onClick={() => show("agent")}>Agent proposal</button>
        {["You edited", "Generated files"].map((name, i) => (
          <div key={name}>
            <h2 className="overline">{name}</h2>
            {modified
              .filter((f) => editable(f) === (i === 0))
              .map((f) => (
                <button
                  key={f}
                  className="nav-option"
                  onClick={() => document.getElementById("diff-" + f)?.scrollIntoView({ block: "start" })}
                >
                  {short(f)}
                </button>
              ))}
          </div>
        ))}
        <div className="inset">
          <h3>Excluded from the project</h3>
          <p>
            {preview.sampleEdits} changes to sample rows stay here. The synthetic seed ships with the starter.
          </p>
        </div>
      </aside>
      <section className="content pad stack">
        <div className="line">
          <h1>Changes since the template</h1>
          <span>{modified.length} files</span>
        </div>
        {!modified.length && (
          <div className="panel stack">
            <h2>No source changes yet</h2>
            <p>Change the business name or add a field. Your edits will appear here.</p>
            <button onClick={() => navigate("data")}>Add a field</button>
          </div>
        )}
        {modified.map((path) => (
          <FileDiff key={path} path={path} base={base} files={files} anchor />
        ))}
      </section>
      <aside className="rail inspector">
        <h2>Before you publish</h2>
        <p>{preview.healthy ? "App rendered with sample data." : "Check the preview before publishing."}</p>
        <div className="inset">
          <h3>Still to check</h3>
          <p>
            Run the project tests for TypeScript and SQL. After deployment, confirm that you can save and
            reload a task.
          </p>
        </div>
        <button className="primary" onClick={() => show("publish")}>
          Publish
        </button>
        <button onClick={download}>Download project</button>
        <button className="ghost danger-text" disabled={!modified.length} onClick={() => show("discard")}>
          Discard all changes
        </button>
      </aside>
    </div>
  );
}
