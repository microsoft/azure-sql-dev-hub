import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { config } from "../config.ts";
import { useRemote } from "./remote.tsx";
import type { AgentOperation, Proposal } from "../../packages/contracts/index.ts";
import type { Revision } from "../../packages/github/repository.ts";
import { pullLink, PullStateError } from "../../packages/agent-handoff/proposal.ts";
import {
  findPulls,
  recentLimit,
  checkActivity,
  type Activity,
  type Match,
} from "../../packages/agent-handoff/activity.ts";

type Context = { saved: Revision; op: AgentOperation };
const labels: Record<Match["status"], string> = {
  open: "Open",
  draft: "Draft",
  closed: "Closed without a merge",
  merged: "Merged on GitHub",
  "different-base": "Different base commit",
};

export function FindPulls({
  saved,
  op,
  inspect,
  found,
}: { inspect: (number: number) => void; found: (matches: Match[]) => void } & Context) {
  const { connection, busy, run } = useRemote();
  const [result, setResult] = useState<Awaited<ReturnType<typeof findPulls>>>();
  function find() {
    if (!connection) return;
    setResult(undefined);
    void run("prSearch", async () => {
      const page = await findPulls(connection, saved, op);
      setResult(page);
      found(page.matches);
    });
  }
  return (
    <div className="stack small">
      <div className="line">
        <button disabled={!!busy || !connection?.installation.pullRequests} onClick={find}>
          Find pull requests
        </button>
        <p className="caption">
          Check the {recentLimit} most recently updated pull requests targeting this branch for the saved
          request ID.
        </p>
      </div>
      {result && (
        <section className="panel stack small">
          <p role="status">
            {result.matches.length
              ? "Matching pull requests · " + result.matches.length
              : "No matching pull request found. Check the session result or paste the number from GitHub."}
          </p>
          {result.limited && <p>Older matches may be outside this list.</p>}
          {result.matches.map((m) => (
            <div key={m.number} className="line">
              <strong>
                #{m.number} · {labels[m.status]}
              </strong>
              <code>{m.head.slice(0, 12)}</code>
              {["open", "draft"].includes(m.status) && (
                <button
                  disabled={!!busy}
                  onClick={() => {
                    setResult(undefined);
                    inspect(m.number);
                  }}
                >
                  Inspect #{m.number}
                </button>
              )}
              {!config.simulation && (
                <a href={pullLink(saved.repo, m.number)} target="_blank" rel="noreferrer">
                  View #{m.number} on GitHub <ExternalLink />
                </a>
              )}
            </div>
          ))}
          <p className="caption">
            Checked {new Date(result.checked).toLocaleString()}. A match is a suggestion. Inspect it to check
            the files. No merge or deployment is confirmed here.
          </p>
        </section>
      )}
    </div>
  );
}

function Report({ info }: { info: Activity }) {
  const { reviews, workflows } = info;
  return (
    <div className="stack small" role="status">
      <p>
        PR #{info.number} · <code>{info.head.slice(0, 12)}</code> · Checked{" "}
        {new Date(info.checked).toLocaleString()}
      </p>
      <p>
        <strong>GitHub reviews</strong> ·{" "}
        {reviews === "limited"
          ? "Too many entries to summarize here."
          : reviews === "unavailable"
            ? "Review details unavailable."
            : reviews.approved + reviews.changes === 0
              ? "No submitted decision from a user account found for this commit."
              : reviews.approved + " approved · " + reviews.changes + " requested changes"}
      </p>
      <p>
        <strong>Pull request workflows</strong> ·{" "}
        {workflows === "limited"
          ? "Only part of the run history is available."
          : workflows === "unavailable"
            ? "Run details unavailable. Check Actions on GitHub."
            : workflows.success + workflows.pending + workflows.attention + workflows.other === 0
              ? "No linked runs found for this commit."
              : workflows.success +
                " successful · " +
                workflows.pending +
                " pending · " +
                workflows.attention +
                " need attention · " +
                workflows.other +
                " other results"}
      </p>
      {typeof workflows === "object" && workflows.attention > 0 && (
        <p className="warning">
          Check the run on GitHub. It may need approval. Inspect the proposed code and test scripts before
          allowing a run.
        </p>
      )}
    </div>
  );
}

export function PullActivity({
  saved,
  op,
  proposal,
  stale,
}: Context & { proposal: Proposal; stale: (reason: PullStateError["reason"]) => void }) {
  const { connection, busy, run } = useRemote();
  const [info, setInfo] = useState<Activity>();
  async function refresh() {
    if (!connection) return;
    setInfo(undefined);
    await run("prActivity", async () => {
      try {
        setInfo(await checkActivity(connection, saved, op, proposal));
      } catch (e) {
        if (e instanceof PullStateError) stale(e.reason);
        throw e;
      }
    });
  }
  return (
    <div className="panel stack small">
      <h3>Review and workflow permissions</h3>
      <p>
        Allowing tests to run is separate from approving code. GitHub decides whose review counts. If you work
        alone and need a reviewer, ask a maintainer or keep working on your draft.
      </p>
      <div className="line">
        <button onClick={() => void refresh()} disabled={!!busy || !connection?.installation.pullRequests}>
          Check reviews and workflows
        </button>
        {!config.simulation && (
          <a target="_blank" rel="noreferrer" href={pullLink(saved.repo, proposal.number) + "/checks"}>
            See checks on GitHub <ExternalLink />
          </a>
        )}
      </div>
      {connection && info?.head === proposal.headSha && info.number === proposal.number && (
        <>
          <Report info={info} />
          <p className="caption">
            This summary excludes other commits, bot reviews and external checks. Confirm all requirements on
            GitHub.
          </p>
        </>
      )}
    </div>
  );
}
