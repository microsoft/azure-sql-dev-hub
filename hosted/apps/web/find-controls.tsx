import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as KeyEvent } from "react";
import { createPortal } from "react-dom";
import { Copy, Search } from "lucide-react";
import { editable } from "../../packages/compiler/model.ts";
import { Modal, useWorkspace } from "./workspace.tsx";
import { findPaths, findText, maxQuery, type Finding } from "./find.ts";
import { note } from "./diagnostics.ts";
import "./find.css";

type Mode = "files" | "text" | "current";
export function FileTools({ plain }: { plain: boolean }) {
  const { path, toast } = useWorkspace();
  const [open, set] = useState<Mode | "copy">();
  const close = () => set(undefined);
  const fallback = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open === "copy") fallback.current?.select();
  }, [open]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        !(e.metaKey || e.ctrlKey) ||
        document.querySelector("dialog[open]")
      )
        return;
      const key = e.key.toLowerCase();
      const action =
        key === "p" && !e.shiftKey
          ? "files"
          : key === "f" && e.shiftKey
            ? "text"
            : key === "f" && plain && e.target instanceof HTMLTextAreaElement
              ? "current"
              : undefined;
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      set(action);
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [plain]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      note("copyPath", "pass");
      toast("File path copied");
    } catch {
      note("copyPath", "manual", "unavailable");
      set("copy");
    }
  }
  return (
    <>
      <button
        className="ghost find-button"
        title="Quick open (Ctrl or Command + P) or find text (Ctrl or Command + Shift + F)"
        aria-label="Find in project"
        aria-keyshortcuts="Control+p Meta+p Control+Shift+f Meta+Shift+f"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          set("files");
        }}
      >
        <Search aria-hidden="true" />
        <span>Find</span>
      </button>
      <button
        className="ghost copy-path"
        aria-label="Copy file path"
        title="Copy file path"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          void copy();
        }}
      >
        <Copy aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          open === "copy" ? (
            <Modal title="Copy file path" close={close}>
              <label className="stack small">
                Copy this project path with your keyboard or device menu.
                <input
                  ref={fallback}
                  readOnly
                  value={path}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.currentTarget.select()}
                />
              </label>
            </Modal>
          ) : (
            <ProjectSearch start={open} close={close} />
          ),
          document.body,
        )}
    </>
  );
}

function ProjectSearch({ start, close }: { start: Mode; close: () => void }) {
  const { files, path, recent, modified, code } = useWorkspace();
  const [mode, change] = useState<Mode>(start);
  const [query, update] = useState("");
  const [exact, setExact] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const instructions = useId();
  const names = mode === "files";
  const { hits, more } = useMemo(
    () =>
      names
        ? { hits: findPaths(files, path, recent, query), more: false }
        : findText(files, recent, query, exact, mode === "current" ? path : undefined),
    [files, path, recent, query, mode, names, exact],
  );

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [mode]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [hits]);

  function choose(item: Finding) {
    note(names ? "quickOpen" : "findText", "pass");
    close();
    code(item.path, item.line, item.column, item.length);
  }
  function move(e: KeyEvent, index: number) {
    const fromBox = index === -1;
    if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (fromBox && e.key === "Enter" && hits[0]) {
      e.preventDefault();
      choose(hits[0]);
      return;
    }
    const to =
      e.key === "ArrowDown"
        ? index + 1
        : e.key === "ArrowUp"
          ? fromBox
            ? hits.length - 1
            : index - 1
          : !fromBox && e.key === "Home"
            ? 0
            : !fromBox && e.key === "End"
              ? hits.length - 1
              : undefined;
    if (to === undefined) return;
    e.preventDefault();
    if (to < 0 || to >= hits.length) field.current?.focus();
    else list.current?.querySelectorAll("button")[to]?.focus();
  }

  const count =
    !names && !query
      ? "Enter text to find"
      : more
        ? "First " + hits.length + " matches · Refine your search"
        : !hits.length
          ? "No matches"
          : hits.length +
            (names ? (hits.length === 1 ? " file" : " files") : hits.length === 1 ? " match" : " matches");
  return (
    <Modal title="Search project" close={close}>
      <div className="find-panel stack small">
        <div role="group" aria-label="Search in" className="segmented">
          {(["files", "text", "current"] as const).map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => change(m)}>
              {m === "files" ? "File names" : m === "text" ? "All text" : "This file"}
            </button>
          ))}
        </div>
        <label className="stack small">
          {names ? "Open a file" : "Find text"}
          <input
            ref={field}
            aria-describedby={instructions}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={maxQuery}
            placeholder={names ? "TaskCard, views.sql:8 or :15" : "Literal text"}
            value={query}
            onChange={(e) => update(e.target.value)}
            onKeyDown={(e) => move(e, -1)}
          />
        </label>
        {mode === "current" && <code className="caption">{path}</code>}
        {!names && (
          <label className="check">
            <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} />
            Match case
          </label>
        )}
        <p className="caption" id={instructions}>
          {names ? "Add :line or :line:column to jump. " : "Search stays in this tab. "}
          Use ↑ and ↓ to browse, Enter to open.
        </p>
        <div role="status" className="line caption">
          {count}
          {!query && names && <span className="push">Recent files first</span>}
        </div>
        {!!hits.length && (
          <ol ref={list} aria-label="Search results">
            {hits.map((h, i) => (
              <li key={h.path + ":" + h.line + ":" + h.column}>
                <button
                  className="ghost"
                  tabIndex={i === 0 ? 0 : -1}
                  onKeyDown={(e) => move(e, i)}
                  onClick={() => choose(h)}
                >
                  <span className="result-path">
                    <bdi>{h.path}</bdi>
                    {(h.fragment || h.line !== 1 || h.column !== 1) && (
                      <span className="caption result-position">{" Ln " + h.line + ", Col " + h.column}</span>
                    )}
                  </span>
                  {h.fragment ? (
                    <code>
                      <bdi>
                        {h.fragment.before.trimStart()}
                        <mark>{h.fragment.match}</mark>
                        {h.fragment.after}
                      </bdi>
                    </code>
                  ) : (
                    <span className="caption">
                      {h.path === path ? "Current · " : recent.includes(h.path) ? "Recent · " : ""}
                      {modified.includes(h.path) ? "Modified · " : ""}
                      {editable(h.path) ? "Editable" : "Read-only"}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Modal>
  );
}
