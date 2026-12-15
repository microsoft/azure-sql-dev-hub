import { useState } from "react";
import { Modal, useWorkspace, type DialogName } from "./workspace.tsx";
import { config } from "../config.ts";
import { diagnostics, shareMetrics, sharingMetrics, supportFile } from "./diagnostics.ts";
import { setDraftId } from "./storage.ts";
import { Publish } from "./publish.tsx";

export function Dialogs({ name }: { name: DialogName }) {
  const { show, base, replace, download, flush, preview } = useWorkspace();
  const [consent, setConsent] = useState(sharingMetrics);
  const close = () => show(null);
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
              Share these measurements for this page session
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
  return (
    <Modal title={name === "agent" ? "Build with an agent" : "Publish your app"} close={close}>
      <div className="stack">
        <p>
          GitHub publishing is unavailable on this host. You can keep editing or take the complete project
          with you.
        </p>
        {!preview.healthy && <p className="warning">Check the preview before sharing this revision.</p>}
        <button className="primary" onClick={download}>
          Download project
        </button>
      </div>
    </Modal>
  );
}
