import { reviewTime } from "./review-time.ts";
import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { available } from "../../packages/checks/controls.ts";
import { config } from "../config.ts";
import { milestone } from "./diagnostics.ts";
import { useWorkspace } from "./workspace.tsx";
import { useRemote } from "./remote.tsx";
import { CompareRevision } from "./github.tsx";
import { addedField, ProposalDiff } from "./proposal-diff.tsx";
import { FindPulls, PullActivity } from "./pull-activity.tsx";
import { ProposalTypes } from "./proposal-types.tsx";
import { Trial } from "./trial.tsx";
import { examples, simulatedExample } from "../../packages/agent-handoff/examples.ts";
import { type AgentOperation, type AgentRequest } from "../../packages/contracts/index.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { requireThat } from "../../packages/github/api.ts";
import { type Revision } from "../../packages/github/repository.ts";
import { withTaskDocuments } from "../../packages/github/source.ts";
import {
  PullStateError,
  pullNumber,
  pullLink,
  resolveProposal,
  recordReview,
  mergedRevision,
  commitGenerated,
  type Candidate,
} from "../../packages/agent-handoff/proposal.ts";

export function ProposalView({
  saved,
  op,
  request,
  onInspect,
}: {
  saved: Revision;
  op: AgentOperation;
  request: AgentRequest;
  onInspect: (active: boolean) => void;
}) {
  const { base, show, files } = useWorkspace();
  const { project, connection, run, busy } = useRemote();
  const current = project.proposal;
  const [number, setNumber] = useState(current ? String(current.number) : "");
  const [changed, setChanged] = useState<PullStateError["reason"]>();
  const selected = current && String(current.number) === number;
  const [candidate, setCandidate] = useState<Candidate>();
  const [merged, setMerged] = useState<Revision>();
  const [showDraft, setShowDraft] = useState(false);
  const [trial, tryIt] = useState(false);
  const [works, setWorks] = useState(false);
  const [reviewed, check] = useState(false);
  const [simulate, setSimulate] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const canRead = !!connection?.installation.pullRequests;
  const local = changedPaths(saved.files, withTaskDocuments(files, saved.files));
  const ready =
    selected &&
    !changed &&
    canRead &&
    candidate &&
    current &&
    candidate.proposal.number === current.number &&
    candidate.proposal.headSha === current.headSha &&
    !current.protectedFiles.length &&
    candidate.files;
  const inspecting = !!ready;
  useEffect(() => {
    if (!inspecting) return;
    onInspect(true);
    return () => onInspect(false);
  }, [inspecting, onInspect]);
  const watch = useRef<ReturnType<typeof reviewTime>>();
  const reviewable = ready && !current.reviewedSha && !candidate.generated.length ? candidate : undefined;
  useEffect(() => {
    if (!reviewable) return;
    const visible = () => document.visibilityState === "visible";
    const timer = reviewTime(visible());
    watch.current = timer;
    const update = () => timer.setVisible(visible());
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      watch.current = undefined;
    };
  }, [reviewable]);
  function clear() {
    setCandidate(undefined);
    setMerged(undefined);
    setShowDraft(false);
    tryIt(false);
    setWorks(false);
    check(false);
    setSimulate(false);
  }
  function invalidate(reason: PullStateError["reason"]) {
    clear();
    setChanged(reason);
  }
  async function observe<T>(n: number, work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      if (e instanceof PullStateError && n === current?.number) invalidate(e.reason);
      throw e;
    }
  }
  async function inspect(example = false, input = number) {
    if (!connection) return;
    clear();
    const success = await run("proposal", async (book) => {
      const n =
        example && config.simulation
          ? await (
              await import("../../packages/rehearsal/requests.ts")
            ).examplePull(connection.api, saved, request)
          : pullNumber(saved.repo, input);
      setNumber(String(n));
      const next = await observe(n, () => resolveProposal(connection, base, saved, op, n));
      const old = book.current().proposal;
      const prior = old?.number === n && old?.headSha === next.proposal.headSha;
      await book.commit({
        proposal:
          prior && old?.reviewedSha ? { ...next.proposal, reviewedSha: old.reviewedSha } : next.proposal,
      });
      setChanged(undefined);
      setCandidate(next);
    });
    if (success) panel.current?.scrollIntoView({ block: "nearest" });
  }
  function regenerate() {
    if (!candidate || !connection) return;
    void run("proposal", async (book) =>
      observe(candidate.proposal.number, async () => {
        clear();
        await available(config, "save");
        const newSha = await commitGenerated(connection, base, saved, op, candidate);
        const updated = await resolveProposal(connection, base, saved, op, candidate.proposal.number);
        requireThat(updated.proposal.headSha === newSha, "stale");
        await book.commit({ proposal: updated.proposal });
        setCandidate(updated);
      }),
    );
  }
  async function mark() {
    if (!candidate || !connection || !reviewed || !works || !reviewable) return;
    const duration = watch.current?.read() ?? 0;
    const success = await run("proposal", async (book) => {
      const next = await observe(candidate.proposal.number, () =>
        recordReview(connection, base, saved, op, candidate, candidate.proposal.headSha),
      );
      await book.commit({ proposal: next });
      if (current?.reviewedSha !== next.reviewedSha) milestone("prReviewed", duration);
    });
    if (!success) clear();
  }
  async function confirmMerge(rehearse: boolean) {
    if (!connection || !selected || !current?.reviewedSha || (changed && changed !== "merged")) return;
    await run("proposal", async () => {
      if (config.simulation && rehearse) {
        const { exampleMerge } = await import("../../packages/rehearsal/requests.ts");
        await exampleMerge(connection.api, saved, current);
      }
      const result = await observe(current.number, () =>
        mergedRevision(connection, base, saved, op, current),
      );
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
        {canRead && (
          <FindPulls
            key={current?.headSha || "new"}
            op={op}
            saved={saved}
            inspect={(n) => void inspect(false, String(n))}
            found={(matches) => {
              const linked = matches.find((m) => m.number === current?.number);
              if (!current || !linked) return;
              if (linked.status === "closed") invalidate("closed");
              else if (linked.head !== current.headSha) invalidate("head");
              else if (linked.status === "different-base") invalidate("base");
              else if (linked.status === "merged") invalidate("merged");
            }}
          />
        )}
        <div className="line pr-entry">
          <label>
            GitHub pull request URL or number
            <input
              disabled={!!busy}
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
              This simulation uses the fixed {examples[simulatedExample(saved.files, request)].title} example.
              Custom instructions cannot change it. No AI provider is running.
            </p>
            <button className="primary" disabled={!!busy || !canRead} onClick={() => void inspect(true)}>
              Simulate pull request
            </button>
          </>
        )}
      </div>
      {current && selected && (
        <div className="panel stack small">
          <h3>
            Last inspected · Base <code>{current.baseSha.slice(0, 12)}</code> → Proposal{" "}
            <code>{current.headSha.slice(0, 12)}</code>
          </h3>
          <p>
            {changed && changed !== "merged"
              ? changed === "closed"
                ? "This pull request closed without a merge. Link a replacement to continue."
                : "This inspection is out of date. Compare the latest changes before continuing."
              : changed === "merged" && !current.reviewedSha
                ? "This pull request merged before a workspace review. Compare the default branch with your saved project."
                : current.reviewedSha
                  ? "Reviewed in this workspace. Verify the merge on GitHub."
                  : "Check the latest commit before recording a review."}{" "}
            GitHub review and deployment are separate decisions.
          </p>
          {candidate?.draft && <p>This is a draft. Mark it ready for review on GitHub when appropriate.</p>}
          {candidate?.mergeWarning && (
            <p className="warning">
              {candidate.mergeWarning === "conflict"
                ? "GitHub reports a merge conflict. Resolve it on the proposal branch, then inspect the new commit."
                : "GitHub reports a blocked merge. Open the pull request for the repository rules and required checks."}
            </p>
          )}
          {candidate && canRead && (
            <PullActivity
              key={current.number + "-" + current.headSha}
              op={op}
              saved={saved}
              proposal={current}
              stale={invalidate}
            />
          )}
          <p>
            {local.length
              ? local.length +
                (local.length === 1 ? " file also changed" : " files also changed") +
                " in your open draft. Compare before loading the result."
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
          {!changed && !!current.protectedFiles.length && (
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
          <ProposalDiff
            saved={saved}
            candidate={candidate}
            source={ready}
            local={showDraft}
            showLocal={setShowDraft}
          />
          <div className="stack" hidden={showDraft}>
            {candidate.generated.length > 0 ? (
              <div className="stack small panel">
                <p>
                  The reviewed model requires generated outputs. Commit only the files marked Regenerate to{" "}
                  <code>{candidate.branch}</code> and review the new head. This leaves the default branch
                  unchanged.
                </p>
                <button disabled={!!busy || !canRead} className="primary" onClick={regenerate}>
                  Commit generated files to PR
                </button>
              </div>
            ) : (
              <>
                <ProposalTypes
                  key={current.number + "-" + current.headSha}
                  proposal={ready}
                  base={saved.files}
                  headSha={current.headSha}
                  baseSha={current.baseSha}
                />
                <button
                  className="primary"
                  disabled={trial || !!busy || !canRead}
                  onClick={() => tryIt(true)}
                >
                  Try proposed app
                </button>
                {trial && (
                  <Trial
                    key={current.headSha}
                    focusOnOpen
                    files={ready}
                    ready={setWorks}
                    field={addedField(candidate, ready)}
                  />
                )}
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
        </div>
      )}
      {!showDraft && selected && current?.reviewedSha && (!changed || changed === "merged") && (
        <section className="stack small panel">
          <h3>Check the human merge</h3>
          <p>
            GitHub controls who can approve and merge. Only the exact reviewed files on the default branch can
            continue. A new push needs a new review.
          </p>
          {config.simulation && !changed && !simulate && (
            <button
              disabled={!!busy || !canRead || !!candidate?.mergeWarning}
              onClick={() => setSimulate(true)}
            >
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
