import { useState } from "react";
import { Modal, tabs, useWorkspace, type DialogName } from "./workspace.tsx";
import { config } from "../config.ts";
import { diagnostics, shareMetrics, sharingMetrics, supportFile } from "./diagnostics.ts";
import { setDraftId } from "./storage.ts";
import { Agent } from "./agent.tsx";
import { Manage } from "./manage.tsx";
import { Publish } from "./publish.tsx";

export function Dialogs({ name }: { name: DialogName }) {
  const { show, navigate, base, replace, download, flush, preview } = useWorkspace();
  const [consent, setConsent] = useState(sharingMetrics);
  const close = () => show(null);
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
          <button onClick={() => show("diagnostics")}>Diagnostics and privacy</button>
          <p>Clearing site data removes the draft on this device.</p>
        </div>
      </Modal>
    );
  if (name === "manage") return <Manage />;
  if (name === "publish") return <Publish />;
  if (name === "discard" || name === "new")
    return (
      <Modal
        title={name === "new" ? "Start a separate draft?" : "Discard your source changes?"}
        close={close}
      >
        <p>
          {name === "new"
            ? "Bookmark this URL to return to your current draft. The new draft will use a different URL."
            : "Restore the original template. You can undo this action. Sample edits are separate."}
        </p>
        <div className="actions">
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            onClick={async () => {
              if (name === "new") {
                await flush();
                setDraftId(crypto.randomUUID());
                location.reload();
                return;
              }
              replace(base);
              close();
            }}
          >
            {name === "new" ? "Start draft" : "Restore template"}
          </button>
        </div>
      </Modal>
    );
  if (name === "desktop")
    return (
      <Modal title="Continue with your changes" close={close}>
        <div className="stack">
          <p>
            Download the project and extract it into a new folder. Open the folder in VS Code to continue with
            your design and source files.
          </p>
          <p>
            Review the code before trusting the folder. The README explains how to run the board, SQL tests
            and Data API builder.
          </p>
          <button onClick={download} className="primary">
            Download project
          </button>
        </div>
      </Modal>
    );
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
          <button className="primary" onClick={supportFile}>
            Download diagnostics
          </button>
        </div>
      </Modal>
    );
  return <Agent />;
}
