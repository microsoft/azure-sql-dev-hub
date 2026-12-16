import { useMemo } from "react";
import { type Files } from "../../packages/contracts/index.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { editable, fieldKinds, getModel, modelPath } from "../../packages/compiler/model.ts";
import type { Candidate } from "../../packages/agent-handoff/proposal.ts";
import type { Revision } from "../../packages/github/repository.ts";
import { compare } from "../../packages/github/compare.ts";
import { FileDiff } from "./code.tsx";
import { ModelChanges } from "./model-review.tsx";
import { useWorkspace } from "./workspace.tsx";
import { taskTitle } from "./task-title.ts";

export function addedField(candidate: Candidate, source: Files) {
  return candidate.changed.includes(modelPath) ? getModel(source).fields.at(-1) : undefined;
}

// Show both sources against the same saved commit. A local edit never
// enters the candidate, its file regeneration, or the isolated trial.
export function ProposalDiff({
  saved,
  candidate,
  source,
  local,
  showLocal,
}: {
  saved: Revision;
  candidate: Candidate;
  source: Files;
  local: boolean;
  showLocal: (local: boolean) => void;
}) {
  const { base, files, download } = useWorkspace();
  const { ancestor, latest, overlaps, model } = useMemo(
    () => compare(base, saved.files, files, source),
    [base, saved, files, source],
  );
  const field = addedField(candidate, source);
  const tests = candidate.changed.filter((p) => p.startsWith("tests/")).length;
  const target = local ? files : latest;
  const paths = changedPaths(ancestor, target);
  const title = taskTitle(saved);
  return (
    <section className="stack small">
      <div className="line">
        <h3>Changes to inspect</h3>
        <span>
          {candidate.changed.length} proposed · {candidate.generated.length} pending regeneration
        </span>
      </div>
      {title && (
        <p>
          <strong>Requested</strong> · <bdi>{title}</bdi>
        </p>
      )}
      <p>
        {field ? (
          <>
            One nullable field · <bdi>{field.label}</bdi> · <code>dbo.Tasks.{field.id}</code> ·{" "}
            <code>{fieldKinds[field.kind].sql}</code>. Existing rows start empty. Review the migration and
            updated commands.
          </>
        ) : (
          "No database changes."
        )}{" "}
        {tests === 0
          ? "No new tests were included."
          : tests === 1
            ? "One new test file."
            : tests + " new test files."}{" "}
        The preview uses sample data. Run the checks again after merge.
      </p>
      <div role="group" aria-label="Compare with the saved version" className="line pills">
        <button aria-pressed={!local} onClick={() => showLocal(false)}>
          Agent proposal
        </button>
        <button aria-pressed={local} onClick={() => showLocal(true)}>
          My changes
        </button>
      </div>
      <p role="status">
        {local ? "Browser draft" : "Pull request #" + candidate.proposal.number} · {paths.length}{" "}
        {paths.length === 1 ? "file differs" : "files differ"} from <code>{saved.head.slice(0, 12)}</code>.
      </p>
      {!!overlaps.length && (
        <div className="panel stack small">
          <strong>
            {overlaps.length === 1
              ? "One file differs on both sides"
              : overlaps.length + " files differ on both sides"}
          </strong>
          <p>
            {overlaps.map((path) => (
              <code key={path}>{path} </code>
            ))}
          </p>
          {model && <ModelChanges review={model} latest={latest} proposed />}
          <p>After a verified merge, choose which edits to keep. You can download your draft first.</p>
        </div>
      )}
      {paths.map((path) => (
        <details key={(local ? "draft" : "pr") + path} className="review-file">
          <summary>
            {overlaps.includes(path) ? "Both sides · " : ""}
            {!editable(path)
              ? !local && candidate.generated.includes(path)
                ? "Regenerate · "
                : "Generated · "
              : ""}
            {path}
          </summary>
          <FileDiff base={ancestor} files={target} path={path} />
        </details>
      ))}
      {local && (
        <div className="line">
          <button onClick={download}>Download browser draft</button>
          <p className="caption">Select Agent proposal to try the proposed changes or record your review.</p>
        </div>
      )}
    </section>
  );
}
