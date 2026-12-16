import { useEffect, useLayoutEffect, useRef } from "react";
import { fieldKinds, type Field } from "../../packages/compiler/model.ts";
import type { Files } from "../../packages/contracts/index.ts";
import { usePreview } from "./usePreview.tsx";

export function Trial({
  files,
  ready,
  field,
  focusOnOpen = false,
}: {
  files: Files;
  ready: (ok: boolean) => void;
  field?: Field;
  focusOnOpen?: boolean;
}) {
  const section = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  // The PR review can be much taller than the dialog. Move to the new
  // preview once on request. Never pull focus back on a sample reset.
  useLayoutEffect(() => {
    if (!focusOnOpen) return;
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView({ block: "start" });
  }, [focusOnOpen]);
  const preview = usePreview(files, "Proposed app");
  useEffect(() => {
    ready(preview.healthy);
  }, [preview.healthy, ready]);
  return (
    <div className="stack small" role="region" aria-label="Proposed app preview" ref={section} tabIndex={-1}>
      <div className="line">
        <strong>Proposed app · Sample data</strong>
        <span className="badge" role="status">
          {preview.healthy ? "Running on samples" : preview.problem ? "Preview failed" : "Building…"}
        </span>
        <button className="push" onClick={preview.reset}>
          Reset proposal data
        </button>
      </div>
      {preview.problem && (
        <p className="warning">
          {preview.problem.file} {preview.problem.message}
        </p>
      )}
      {field && (
        <div className="line panel">
          <p>
            Open a task, set{" "}
            <strong>
              <bdi>{field.label}</bdi>
            </strong>{" "}
            ({fieldKinds[field.kind].label}), save and reopen it. Try clearing it again.
          </p>
          <button
            disabled={!preview.healthy}
            onClick={() => {
              preview.navigate("list");
              frame.current?.scrollIntoView({ block: "nearest" });
            }}
          >
            Show sample tasks
          </button>
        </div>
      )}
      <div className="trial" ref={frame}>
        {preview.frame}
      </div>
      <p>
        Try the behavior and the edge cases. This separate preview uses sample rows and a sample date of March
        15, 2027. It cannot prove a production build or a database change.
      </p>
    </div>
  );
}
