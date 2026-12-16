import { useState } from "react";
import { Modal, tabs, useWorkspace, type DialogName } from "./workspace.tsx";
import { config } from "../config.ts";
import { diagnostics, shareMetrics, sharingMetrics, supportFile } from "./diagnostics.ts";
import { Drafts, NewDraft } from "./drafts.tsx";
import { Examples } from "./examples.tsx";
import { RestoreProject } from "./restore.tsx";
import { TypeReview } from "./types.tsx";
import { Repair, ReviewBinding } from "./repair.tsx";
import { Agent } from "./agent.tsx";
import { ContinueProject } from "./desktop.tsx";
import { Manage } from "./manage.tsx";
import { Publish } from "./publish.tsx";

export function Dialogs({ name }: { name: DialogName }) {
  const { show, navigate, base, replace, download, preview } = useWorkspace();
  const [consent, setConsent] = useState(sharingMetrics);
  const close = () => show(null);
  if (name === "drafts") return <Drafts />;
  if (name === "new" || name === "copy") return <NewDraft copy={name === "copy"} />;
  if (name === "examples") return <Examples />;
  if (name === "restore") return <RestoreProject />;
  if (name === "repair") return <Repair />;
  if (name === "binding") return <ReviewBinding />;
  if (name === "types") return <TypeReview />;
  if (name === "tools")
    return (
      <Modal title="Workspace tools" close={close}>
        <div className="stack small">
          <div className="line">
            {(["code", "api", "changes", "project"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => {
                  close();
                  navigate(tab);
                }}
              >
                {tabs[tab]}
              </button>
            ))}
          </div>
          <button className="primary" onClick={() => show("agent")}>
            Build with an agent
          </button>
          <button
            onClick={() => {
              preview.reset();
              close();
            }}
          >
            Reset sample data
          </button>
          <button onClick={download}>Download project</button>
          <button onClick={() => show("drafts")}>Browse local drafts</button>
          <button onClick={() => show("restore")}>Open ZIP</button>
          <button onClick={() => show("diagnostics")}>Diagnostics and privacy</button>
          <p>Clearing site data removes the draft on this device.</p>
        </div>
      </Modal>
    );
  if (name === "manage") return <Manage />;
  if (name === "publish") return <Publish />;
  if (name === "discard")
    return (
      <Modal title="Discard your source changes?" close={close}>
        <p>Restore the original template. You can undo this action. Sample edits are separate.</p>
        <div className="actions">
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            onClick={() => {
              replace(base);
              close();
            }}
          >
            Restore template
          </button>
        </div>
      </Modal>
    );
  if (name === "desktop" || name === "codespaces") return <ContinueProject hosted={name === "codespaces"} />;
  if (name === "diagnostics")
    return (
      <Modal title="Diagnostics and privacy" close={close}>
        <div className="stack">
          <p>
            This browser holds up to 100 recent events in memory. The report includes step names, outcomes,
            timing and build version. It excludes project text, rows, account names and tokens.
          </p>
          {config.diagnostics ? (
            <label className="check">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => {
                  shareMetrics(e.target.checked);
                  setConsent(e.target.checked);
                }}
              />
              Share these measurements for this page session. This includes first preview and edit timings
              plus future events. Times are rounded. Uncheck to stop sending new events.
            </label>
          ) : (
            <p>Usage reporting is off in this build.</p>
          )}
          <pre className="response" tabIndex={0}>
            {diagnostics
              .records()
              .slice(-12)
              .map((e) => e.action + " · " + e.result + " · " + e.cause + " · " + e.durationMs + " ms")
              .join("\n")}
          </pre>
          <button className="primary" onClick={() => supportFile()}>
            Download diagnostics
          </button>
        </div>
      </Modal>
    );
  return <Agent />;
}
