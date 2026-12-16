import type { Files } from "../../packages/contracts/index.ts";
import { useTypes } from "./useTypes.ts";
import { TypeResults } from "./types.tsx";
import "./proposal-types.css";

// Each observation is tied to the inspected pair. This panel is unmounted
// when a different PR or head is selected. It cannot read the open draft,
// mark a trial successful, record a review or update a GitHub check.
export function ProposalTypes({
  proposal,
  base,
  headSha,
  baseSha,
}: {
  proposal: Files;
  base: Files;
  headSha: string;
  baseSha: string;
}) {
  const next = useTypes(proposal, false, "proposalTypeCheck");
  const saved = useTypes(base, false, "baseTypeCheck");
  const started = next.state.status !== "ready";
  const checking = next.state.status === "running" || saved.state.status === "running";
  return (
    <section className="panel stack small proposal-types" aria-label="Compare app types">
      <div className="line">
        <h3>App types</h3>
        <button className="push" disabled={checking} onClick={next.run}>
          {started ? "Recheck proposal types" : "Check proposal types"}
        </button>
      </div>
      <p className="caption">
        Optional browser check of React and TypeScript. Your draft stays separate. Run verification after
        merge for the build, tests and SQL.
      </p>
      {started && (
        <>
          <section className="stack small" aria-label="Proposal types">
            <strong>
              Proposal · <code>{headSha.slice(0, 12)}</code>
            </strong>
            <TypeResults state={next.state} target={{ files: proposal }} />
            {next.state.status === "running" && <button onClick={next.stop}>Cancel proposal check</button>}
          </section>
          <section className="stack small" aria-label="Saved base types">
            <div className="line">
              <strong>
                Saved base · <code>{baseSha.slice(0, 12)}</code>
              </strong>
              <button className="link push" disabled={checking} onClick={saved.run}>
                {saved.state.status === "ready" ? "Check base types" : "Recheck base types"}
              </button>
            </div>
            {saved.state.status === "ready" ? (
              <p className="caption">
                Compare with the starting commit to see if an issue was already present.
              </p>
            ) : (
              <TypeResults state={saved.state} target={{ files: base }} />
            )}
            {saved.state.status === "running" && <button onClick={saved.stop}>Cancel base check</button>}
          </section>
        </>
      )}
    </section>
  );
}
