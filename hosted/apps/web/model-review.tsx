import type { Files } from "../../packages/contracts/index.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import type { ModelReview } from "../../packages/github/model-merge.ts";
import { FileDiff } from "./code.tsx";

const conflict = {
  invalid: "The draft model is invalid or changes a saved column. Repair it in Code to keep your changes.",
  setting:
    "Both versions changed the same setting differently. Choose a version or cancel and reconcile your draft.",
  columns:
    "The fields would conflict or exceed the limit of 12 extra fields. Check the names, types and labels in your draft.",
};

export function ModelChanges({
  review,
  latest,
  proposed = false,
}: {
  review: ModelReview;
  latest: Files;
  proposed?: boolean;
}) {
  const merged = review.combined;
  const paths = merged ? changedPaths(latest, merged) : [];
  return (
    <div className="stack small">
      {review.issue && <p className="warning">{conflict[review.issue]}</p>}
      {!review.allowLocal && !review.issue && (
        <p>
          {proposed
            ? "Keeping this proposal would also keep its new SQL column."
            : "The local model alone would remove or reorder a saved SQL column."}
        </p>
      )}
      {merged && (
        <>
          <p>
            {proposed
              ? "These model changes can be combined after merge. The proposal preview uses the proposed files only."
              : "Choose Both to keep compatible settings and fields. New local fields follow the saved columns. Review the result before saving it."}
          </p>
          {paths.length === 0 ? (
            <p>The {proposed ? "proposed" : "GitHub"} model already includes the same settings and fields.</p>
          ) : (
            <details className="model-review">
              <summary>
                Combined model · {paths.length} {paths.length === 1 ? "file differs" : "files differ"} from{" "}
                {proposed ? "the proposal" : "GitHub"}
              </summary>
              <p>Only model changes and their generated files are shown here.</p>
              {paths.map((path) => (
                <FileDiff key={path} path={path} base={latest} files={merged} />
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}
