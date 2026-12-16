import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { config, githubEnabled } from "../config.ts";
import { available } from "../../packages/checks/controls.ts";
import type { Receipt } from "../../packages/contracts/index.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { operatorOf, sameOwner, selectedOwner, requireThat, type GitHub } from "../../packages/github/api.ts";
import { desktopSnapshot } from "../../packages/github/desktop.ts";
import { recordedSource } from "../../packages/github/recorded.ts";
import type { Revision } from "../../packages/github/repository.ts";
import { FileDiff } from "./code.tsx";
import { download, note } from "./diagnostics.ts";
import { Account, ProviderInfo, ProviderMessage } from "./github.tsx";
import { useRemote } from "./remote.tsx";
import { Modal, useWorkspace } from "./workspace.tsx";
import "./recorded.css";

interface Comparison {
  api: GitHub;
  saved: Revision;
  receipt: Receipt;
  recorded: Revision;
}

function Review({ recorded, saved, receipt }: Comparison) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const changes = changedPaths(recorded.files, saved.files);
  const [path, select] = useState(changes.includes("model/app.json") ? "model/app.json" : changes[0]);
  const [include, setInclude] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);
  async function project() {
    setExporting(true);
    setFailed(false);
    try {
      const bytes = await desktopSnapshot(recorded, include ? receipt : undefined);
      download(
        new Blob([new Uint8Array(bytes)], { type: "application/zip" }),
        "task-board-recorded-" + recorded.head.slice(0, 12) + ".zip",
      );
      note("releaseExport", config.simulation ? "simulated" : "pass");
    } catch {
      setFailed(true);
      note("releaseExport", "fail", "validation");
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      <section className="panel stack small">
        <h3 tabIndex={-1} ref={heading}>
          Files match the deployment receipt
        </h3>
        <p>
          Download the source at <code>{receipt.sha.slice(0, 12)}</code>, including its SQL files and any
          saved agent brief. No database rows or credentials from your account are added.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={include}
            disabled={exporting}
            onChange={(e) => setInclude(e.target.checked)}
          />
          Include the {config.simulation ? "simulated " : ""}receipt with repository and run IDs for
          comparison in VS Code
        </label>
        {include && (
          <p>
            Extract to an empty folder and select <strong>Compare extracted files</strong> in the MS SQL
            preview before installing packages.
          </p>
        )}
        <div>
          <button className="primary" disabled={exporting} onClick={project}>
            <Download /> Download recorded app
          </button>
        </div>
        {failed && (
          <p className="error" role="alert">
            Couldn’t verify the export. Close this comparison and check the commit again.
          </p>
        )}
      </section>
      <section className="stack small">
        <h3>Changes since this release</h3>
        {changes.length ? (
          <>
            <p>
              Removed lines are from the recorded app. Added lines are from the saved project. Newer local
              edits stay separate.
            </p>
            <label>
              Changed file ({changes.length})
              <select value={path} onChange={(e) => select(e.target.value)}>
                {changes.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <FileDiff key={path} path={path} base={recorded.files} files={saved.files} />
          </>
        ) : (
          <p>The saved commit has the same files.</p>
        )}
      </section>
    </>
  );
}

export function RecordedApp() {
  const { base, show } = useWorkspace();
  const { project, connection, busy, run, ready } = useRemote();
  const { environment, saved } = project;
  const [comparison, setComparison] = useState<Comparison>();
  if (!environment || !saved || !githubEnabled) return null;
  const { receipt, plan } = environment.release;
  const current =
    comparison &&
    comparison.api === connection?.api &&
    comparison.receipt === receipt &&
    comparison.saved === saved;
  const connected =
    !!connection?.installation.write &&
    selectedOwner(connection.installation, saved.repo) &&
    sameOwner(connection.owner, operatorOf(saved.repo));
  function read() {
    if (!connected || !connection || !saved || busy) return;
    void run("releaseSource", async (book) => {
      requireThat(book.current().saved === saved && book.current().environment === environment, "stale");
      await available(config, "github");
      const recorded = await recordedSource(connection, base, saved, receipt, config.simulation);
      setComparison({ saved, recorded, api: connection.api, receipt });
    });
  }
  return (
    <Modal title="Compare with recorded app" wide close={() => show(null)}>
      <div className="stack recorded-source">
        <ProviderInfo />
        <p>
          Compare the commit in this device’s deployment receipt with the saved files for{" "}
          <strong>
            <bdi>
              {saved.repo.owner.login}/{saved.repo.name}
            </bdi>
          </strong>
          . Check the live environment separately.
        </p>
        <div className="line">
          <span>
            Recorded app <code>{receipt.sha.slice(0, 12)}</code>
          </span>
          <span>
            Saved project <code>{saved.head.slice(0, 12)}</code>
          </span>
        </div>
        {plan.mode === "rollback" && (
          <p className="warning">
            The restore ran from <code>{plan.sha.slice(0, 12)}</code> and selected an earlier app. The
            database kept its newer schema. Keep the recorded copy separate from the current database.
          </p>
        )}
        {current ? (
          <Review {...comparison} />
        ) : (
          <>
            <Account intent="publish" />
            <ProviderMessage />
            <p>
              Read the recorded commit from GitHub and check every file against the receipt. This leaves your
              draft, repository and deployment unchanged.
            </p>
            <div>
              <button className="primary" onClick={read} disabled={!ready || !!busy || !connected}>
                Read recorded commit
              </button>
            </div>
            {!config.simulation && !connection && (
              <p className="caption">
                If you sign in in this tab, return to Project to reopen the comparison.
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
