import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Modal, useWorkspace } from "./workspace.tsx";
import { useRemote } from "./remote.tsx";
import { config, githubEnabled } from "../config.ts";
import { download, note } from "./diagnostics.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { withTaskDocuments } from "../../packages/github/source.ts";
import { codespace, desktopSnapshot, matchesRevision } from "../../packages/github/desktop.ts";

export function ContinueProject({ hosted }: { hosted: boolean }) {
  const { show, files, download: downloadDraft } = useWorkspace();
  const { project } = useRemote();
  const { saved, environment } = project;
  const receipt = environment?.release.receipt;
  const same = !!(saved && receipt && matchesRevision(saved, receipt));
  const changed = saved && changedPaths(saved.files, withTaskDocuments(files, saved.files)).length > 0;
  const [include, setInclude] = useState(false);
  const [exporting, busy] = useState(false);
  const [problem, report] = useState(false);
  async function desktop() {
    if (!saved || exporting) return;
    busy(true);
    report(false);
    try {
      const bytes = await desktopSnapshot(saved, include && same ? receipt : undefined);
      download(
        new Blob([new Uint8Array(bytes)], { type: "application/zip" }),
        "task-board-" + saved.head.slice(0, 12) + ".zip",
      );
      note("desktopExport", config.simulation ? "simulated" : "pass");
    } catch {
      report(true);
      note("desktopExport", "fail", "validation");
    } finally {
      busy(false);
    }
  }
  return (
    <Modal title={hosted ? "Open in Codespaces" : "Continue with your changes"} close={() => show(null)}>
      <div className="stack">
        {hosted ? (
          <>
            {saved ? (
              <>
                <p>
                  GitHub opens the current default branch of{" "}
                  <strong>
                    {saved.repo.owner.login}/{saved.repo.name}
                  </strong>
                  . Your last save here was <code>{saved.head.slice(0, 12)}</code>. Check the branch and
                  commit before trusting the code.
                </p>
                {changed && (
                  <p className="warning">This draft has changes that are missing from your last save.</p>
                )}
                <p>
                  Review the machine size, permissions and cost on GitHub. Compute and storage may incur
                  charges. Stop the Codespace after use and delete it when you no longer need the files.
                </p>
                {config.simulation ? (
                  <p className="steps-info">Simulation only. This example repository has no Codespace.</p>
                ) : (
                  <a
                    href={codespace(saved.repo)}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => note("codespaces", "manual")}
                  >
                    Review on GitHub <ExternalLink />
                  </a>
                )}
              </>
            ) : (
              <p>
                Save this project to a private GitHub repository first. You can run the full development setup
                in a browser without installing local tools.
              </p>
            )}
            {(!saved || changed) && (
              <button className="primary" onClick={() => show("publish")}>
                {saved ? "Review changes and save" : "Save to GitHub"}
              </button>
            )}
            <button onClick={() => show("desktop")}>Continue in VS Code</button>
          </>
        ) : (
          <>
            <p>
              Extract the ZIP into a new folder. Review the source and scripts before trusting the folder in
              VS Code. Open the SQL app project with the MSSQL extension or follow the README.
            </p>
            <div className="stack small panel">
              <h3>Current draft</h3>
              <p>
                Take your design and source changes, including local edits. Sample rows stay in the preview.
              </p>
              <button onClick={downloadDraft} className="primary">
                Download project
              </button>
            </div>
            {saved && (
              <div className="stack small panel">
                <h3>
                  {config.simulation ? "Simulated save" : "Saved revision"} ·{" "}
                  <code>{saved.head.slice(0, 12)}</code>
                </h3>
                <p>
                  Includes the saved files and task history.{" "}
                  {changed && "Your newer draft edits will stay here."}
                </p>
                {same && (
                  <label className="check">
                    <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />
                    Include the {config.simulation ? "simulated " : ""}deployment receipt with repository and
                    run IDs for comparison in VS Code
                  </label>
                )}
                {same && include && (
                  <p>
                    Before installing packages, use <strong>Compare extracted files</strong> on the SQL app
                    project page in the matching MS SQL preview. Check the commit against the trusted release
                    separately.
                  </p>
                )}
                {receipt && !same && (
                  <>
                    <p>The deployment receipt belongs to another revision and will stay out of this ZIP.</p>
                    {githubEnabled && receipt.sha !== saved.head && (
                      <button onClick={() => show("recorded")}>Compare with recorded app</button>
                    )}
                  </>
                )}
                <button onClick={desktop} disabled={exporting}>
                  Download saved revision
                </button>
                {problem && (
                  <p role="alert">
                    Couldn’t verify this copy. Compare with GitHub or download the current draft.
                  </p>
                )}
              </div>
            )}
          </>
        )}
        <div className="stack small">
          <h3>Try it with SQL Server</h3>
          <p>
            Install the project and UI packages as described in the README. Run <code>npm run dev:sql</code>{" "}
            with .NET 10 and Docker or Podman. Keep port 5174 private and enter the browser code in the
            terminal. Use synthetic data only. Type <code>stop</code> to remove the temporary database.
          </p>
        </div>
      </div>
    </Modal>
  );
}
