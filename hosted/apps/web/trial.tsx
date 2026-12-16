import { useEffect } from "react";
import type { Files } from "../../packages/contracts/index.ts";
import { usePreview } from "./usePreview.tsx";

export function Trial({ files, ready }: { files: Files; ready: (ok: boolean) => void }) {
  const preview = usePreview(files, "Proposed app");
  useEffect(() => {
    ready(preview.healthy);
  }, [preview.healthy, ready]);
  return (
    <div className="stack small">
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
      <div className="trial">{preview.frame}</div>
      <p>
        Try the behavior and the edge cases. This separate preview uses sample rows and a sample date of March
        15, 2027. It cannot prove a production build or a database change.
      </p>
    </div>
  );
}
