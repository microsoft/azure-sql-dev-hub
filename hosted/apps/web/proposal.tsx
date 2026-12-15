import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { available } from "../../packages/checks/controls.ts";
import { config } from "../config.ts";
import { milestone } from "./diagnostics.ts";
import { useWorkspace } from "./workspace.tsx";
import { useRemote } from "./remote.tsx";
import { CompareRevision } from "./github.tsx";
import { FileDiff } from "./code.tsx";
import { usePreview } from "./usePreview.tsx";
import { type Files, type AgentOperation, type AgentRequest } from "../../packages/contracts/index.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { requireThat } from "../../packages/github/api.ts";
import { type Revision } from "../../packages/github/repository.ts";
import { withTaskDocuments } from "../../packages/github/source.ts";
import {
  pullNumber,
  pullLink,
  resolveProposal,
  recordReview,
  mergedRevision,
  commitGenerated,
  type Candidate,
} from "../../packages/agent-handoff/proposal.ts";

function Trial({ files, ready }: { files: Files; ready: (ok: boolean) => void }) {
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

export function ProposalView({
  saved,
  op,
  request,
}: {
  saved: Revision;
  op: AgentOperation;
  request: AgentRequest;
}) {
  const { base, show, files } = useWorkspace();
  const { project, connection, run, busy } = useRemote();
  const current = project.proposal;
  const [number, setNumber] = useState(current ? String(current.number) : "");
  const [candidate, setCandidate] = useState<Candidate>();
  const [merged, setMerged] = useState<Revision>();
  const [trial, tryIt] = useState(false);
  const [works, setWorks] = useState(false);
  const [reviewed, check] = useState(false);
  const [simulate, setSimulate] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const canRead = !!connection?.installation.pullRequests;
  const local = changedPaths(saved.files, withTaskDocuments(files, saved.files));
  const ready =
    candidate &&
    current &&
    candidate.proposal.headSha === current.headSha &&
    !current.protectedFiles.length &&
    candidate.files;
  function clear() {
    setCandidate(undefined);
    setMerged(undefined);
    tryIt(false);
    setWorks(false);
    check(false);
    setSimulate(false);
  }
  async function inspect(example = false) {
    if (!connection) return;
    clear();
    await run("proposal", async (book) => {
      const n =
        example && config.simulation
          ? await (
              await import("../../packages/rehearsal/requests.ts")
            ).examplePull(connection.api, saved, request)
          : pullNumber(saved.repo, number);
      setNumber(String(n));
      const next = await resolveProposal(connection, base, saved, op, n);
      const old = book.current().proposal;
      const prior = old?.number === n && old?.headSha === next.proposal.headSha;
      await book.commit({
        proposal:
          prior && old?.reviewedSha ? { ...next.proposal, reviewedSha: old.reviewedSha } : next.proposal,
      });
      setCandidate(next);
    });
    panel.current?.scrollIntoView({ block: "nearest" });
  }
  function regenerate() {
    if (!candidate || !connection) return;
    void run("proposal", async (book) => {
      clear();
      await available(config, "save");
      const newSha = await commitGenerated(connection, base, saved, op, candidate);
      const updated = await resolveProposal(connection, base, saved, op, candidate.proposal.number);
      requireThat(updated.proposal.headSha === newSha, "stale");
      await book.commit({ proposal: updated.proposal });
      setCandidate(updated);
    });
  }
  async function mark() {
    if (!candidate || !connection || !reviewed || !works) return;
    const success = await run("proposal", async (book) => {
      const next = await recordReview(connection, base, saved, op, candidate, candidate.proposal.headSha);
      await book.commit({ proposal: next });
      if (current?.reviewedSha !== next.reviewedSha) milestone("prReviewed");
    });
    if (!success) clear();
  }
  async function confirmMerge(rehearse: boolean) {
    if (!connection || !current?.reviewedSha) return;
    await run("proposal", async () => {
      if (config.simulation && rehearse) {
        const { exampleMerge } = await import("../../packages/rehearsal/requests.ts");
        await exampleMerge(connection.api, saved, current);
      }
      const result = await mergedRevision(connection, base, saved, op, current);
      setMerged(result);
    });
  }
  if (merged)
    return (
      <div className="stack">
        <h3>Reviewed files found in the merged commit</h3>
        <p>
          Check the comparison before updating this draft. No checks or permissions from the agent branch
          carry over.
        </p>
        <CompareRevision
          remote={merged}
          close={() => setMerged(undefined)}
          accepted={() => show("publish")}
        />
      </div>
    );
  return (
    <section className="stack" ref={panel}>
      <div className="stack small">
        <h3>{current ? "Pull request #" + current.number : "Link a pull request"}</h3>
        <p>
          Only a pull request in this private repository with the request ID and matching base can be
          previewed.
        </p>
        {!canRead && (
          <p className="warning">
            Reconnect with pull request read access. You can also review the code on GitHub.
          </p>
        )}
        <div className="line pr-entry">
          <label>
            GitHub pull request URL or number
            <input
              value={number}
              maxLength={250}
              onChange={(e) => {
                setNumber(e.target.value);
                clear();
              }}
              placeholder="Example: 12"
            />
          </label>
          <button disabled={!!busy || !canRead || !number} onClick={() => void inspect()}>
            Inspect pull request
          </button>
        </div>
        {config.simulation && !current && (
          <>
            <p className="caption">
              Try a fixed {request.scope === "ui" ? "Due soon" : "Reference field"} example regardless of the
              task text. No AI provider is running.
            </p>
            <button className="primary" disabled={!!busy || !canRead} onClick={() => void inspect(true)}>
              Simulate pull request
            </button>
          </>
        )}
      </div>
      {current && (
        <div className="panel stack small">
          <h3>
            Base <code>{current.baseSha.slice(0, 12)}</code> → Proposal{" "}
            <code>{current.headSha.slice(0, 12)}</code>
          </h3>
          <p>
            {current.reviewedSha
              ? "Reviewed in this workspace. Verify the merge on GitHub."
              : "Check the latest commit before recording a review."}{" "}
            GitHub review and deployment are separate decisions.
          </p>
          {candidate?.draft && <p>This is a draft. Mark it ready for review on GitHub when appropriate.</p>}
          {candidate?.requiresReview && (
            <p className="warning">
              GitHub has blocked merging. Repository rules may require another reviewer.
            </p>
          )}
          <p>
            {local.length
              ? local.length + " files also changed in your open draft. Compare before loading the result."
              : "Your open draft still matches the saved base."}
          </p>
          {!config.simulation && (
            <div className="line">
              <a target="_blank" rel="noreferrer" href={pullLink(saved.repo, current.number)}>
                Review on GitHub <ExternalLink />
              </a>
              <a target="_blank" rel="noreferrer" href={pullLink(saved.repo, current.number) + "/files"}>
                Request changes on GitHub <ExternalLink />
              </a>
            </div>
          )}
          {!!current.protectedFiles.length && (
            <div className="warning">
              <strong>Blocked files</strong>
              <ul>
                {current.protectedFiles.map((path) => (
                  <li key={path}>
                    <code>{path}</code>
                  </li>
                ))}
              </ul>
              <p>Ask the author to remove these changes. The workspace will not run this version.</p>
            </div>
          )}
        </div>
      )}
      {ready && (
        <div className="stack">
          <div className="line">
            <h3>Changes to inspect</h3>
            <span>
              {candidate.changed.length} proposed · {candidate.generated.length} pending regeneration
            </span>
          </div>
          <p>
            {candidate.changed.includes("model/app.json")
              ? "One nullable field. Check the model, migration and updated commands."
              : "No database changes."}{" "}
            {candidate.changed.filter((p) => p.startsWith("tests/")).length} new tests. This preview has no CI
            result. Run the checks again after merge.
          </p>
          <div className="stack small">
            {changedPaths(saved.files, ready).map((path) => (
              <details key={path} className="review-file">
                <summary>
                  {candidate.generated.includes(path) ? "Generated · " : ""}
                  {path}
                </summary>
                <FileDiff base={saved.files} files={ready} path={path} />
              </details>
            ))}
          </div>
          {candidate.generated.length > 0 ? (
            <div className="stack small panel">
              <p>
                The reviewed model requires generated outputs. Commit only the files marked Generated to{" "}
                <code>{candidate.branch}</code> and review the new head. This leaves the default branch
                unchanged.
              </p>
              <button disabled={!!busy || !canRead} className="primary" onClick={regenerate}>
                Commit generated files to PR
              </button>
            </div>
          ) : (
            <>
              <button className="primary" disabled={trial || !!busy || !canRead} onClick={() => tryIt(true)}>
                Try proposed app
              </button>
              {trial && <Trial key={current.headSha} files={ready} ready={setWorks} />}
              {!current.reviewedSha && (
                <>
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={!works}
                      checked={reviewed && works}
                      onChange={(e) => check(e.target.checked)}
                    />
                    I tried this version and reviewed the full change, including any new tests.
                  </label>
                  <div className="line">
                    <button
                      className="primary"
                      disabled={!works || !reviewed || !!busy || !canRead}
                      onClick={() => void mark()}
                    >
                      Record my review
                    </button>
                    <p className="caption">This affects only your workspace.</p>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
      {current?.reviewedSha && (
        <section className="stack small panel">
          <h3>Check the human merge</h3>
          <p>
            GitHub controls who can approve and merge. Only the exact reviewed files on the default branch can
            continue. A new push needs a new review.
          </p>
          {config.simulation && !simulate && (
            <button disabled={!!busy || !canRead} onClick={() => setSimulate(true)}>
              Simulate owner merge
            </button>
          )}
          {simulate && (
            <button className="primary" disabled={!!busy || !canRead} onClick={() => void confirmMerge(true)}>
              Confirm simulated squash merge
            </button>
          )}
          <button disabled={!!busy || !canRead} onClick={() => void confirmMerge(false)}>
            Check merged version
          </button>
        </section>
      )}
    </section>
  );
}
