import { useEffect, useState } from "react";
import { examples, type Example } from "../../packages/agent-handoff/examples.ts";
import type { Files } from "../../packages/contracts/index.ts";
import { getModel } from "../../packages/compiler/model.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { validateSource } from "../../packages/github/source.ts";
import { FileDiff } from "./code.tsx";
import { note } from "./diagnostics.ts";
import { Trial } from "./trial.tsx";
import { Modal, useWorkspace } from "./workspace.tsx";

type Review = { original: Files; proposed?: Files };
function ReviewExample({ kind, cancel }: { kind: Example; cancel: () => void }) {
  const { base, files, modelError, applyExample, show, navigate, toast } = useWorkspace();
  const [review, setReview] = useState<Review>();
  const [works, setWorks] = useState(false);
  const entry = examples[kind];
  useEffect(() => {
    let current = true;
    setWorks(false);
    const start = performance.now();
    void import("../../packages/compiler/examples.ts")
      .then(async ({ localExample }) => {
        if (!current) return;
        const proposed = localExample(base, files, kind);
        await validateSource(base, proposed, files);
        if (current) {
          setReview({ original: files, proposed });
          note("exampleReview", "pass", "none", performance.now() - start);
        }
      })
      .catch(() => {
        if (!current) return;
        setReview({ original: files });
        note("exampleReview", "blocked", "validation");
      });
    return () => {
      current = false;
    };
  }, [base, files, kind]);
  if (!review || review.original !== files) return <p role="status">Preparing changes…</p>;
  const proposed = review.proposed;
  if (!proposed) {
    return (
      <div className="stack">
        <p role="alert" className="warning">
          {modelError
            ? "Repair the model in Code first."
            : "Check for an existing example, a name conflict, changes to Board.tsx or a field limit. You can try a separate draft. Your files are unchanged."}
        </p>
        <button onClick={cancel}>Go back</button>
      </div>
    );
  }
  const changes = changedPaths(files, proposed);
  function apply() {
    if (!proposed || !works || !review || files !== review.original) return;
    applyExample(proposed);
    show(null);
    navigate("design");
    toast(entry.title + " added. " + entry.tryIt);
  }
  return (
    <div className="stack">
      <p>{entry.impact}</p>
      <p className="panel">{entry.tryIt}</p>
      <Trial
        files={proposed}
        ready={setWorks}
        field={kind === "reference" ? getModel(proposed).fields.at(-1) : undefined}
      />
      <section className="stack small">
        <h3>Review {changes.length} changed files</h3>
        <p>
          {entry.brief.scope === "ui"
            ? "No database changes."
            : "Check the nullable column, generated views, command and client types. SQL does not run in this preview."}
        </p>
        {changes.map((path) => (
          <details key={path} className="review-file">
            <summary>{path}</summary>
            <FileDiff base={files} files={proposed} path={path} />
          </details>
        ))}
      </section>
      <p>
        Apply the files to this browser draft. Sample rows stay in the preview. You can undo the changes
        before reloading.
      </p>
      <div className="line">
        <button className="primary" disabled={!works} onClick={apply}>
          Apply to draft
        </button>
        <button onClick={cancel}>Go back</button>
      </div>
    </div>
  );
}

export function Examples({ initial, back }: { initial?: Example; back?: () => void }) {
  const { show } = useWorkspace();
  const [kind, setKind] = useState<Example>(initial || "loans");
  const cancel = () => show(null);
  return (
    <Modal wide title={initial ? "Try " + examples[initial].title : "Try a change"} close={cancel}>
      <div className="stack publish-flow agent-flow">
        <p>Built-in example · Runs in this browser without GitHub, AI or cloud charges.</p>
        {back ? (
          <div>
            <button className="link" onClick={back}>
              Back to task
            </button>
          </div>
        ) : (
          <label>
            Example
            <select value={kind} onChange={(e) => setKind(e.target.value as Example)}>
              {(["loans", "soon", "problem", "reference"] as const).map((id) => (
                <option key={id} value={id}>
                  {examples[id].title}
                </option>
              ))}
            </select>
          </label>
        )}
        <ReviewExample key={kind} kind={kind} cancel={back || cancel} />
      </div>
    </Modal>
  );
}
