import { CheckCircle2, Cloud, Database, History } from "lucide-react";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { withTaskDocuments } from "../../packages/github/source.ts";
import { overdue, reviewDate } from "./review-date.ts";
import { config, githubEnabled } from "../config.ts";
import { useRemote } from "./remote.tsx";
import { useWorkspace } from "./workspace.tsx";
import { Region } from "./azure.tsx";
import { checkIssues } from "./check-issue.ts";
import { DownloadReceipt } from "./receipt.tsx";
import type { ProjectState } from "./journal.ts";
import "./project-release.css";

export function cloudLabel({ environment, inventory, deployment, interrupted }: ProjectState) {
  const prefix = config.simulation ? "Simulation · " : "Azure SQL · ";
  if (deployment) return prefix + "Deployment in progress";
  if (inventory && !inventory.state.group) return prefix + "Group removed";
  if (inventory?.state.database === "absent" && environment) return prefix + "Database removed";
  if (inventory?.state.app === "absent" && environment) return prefix + "App removed";
  if (inventory?.state.app === "stopped") return prefix + "App stopped";
  if (environment?.visitor) return prefix + checkIssues[environment.visitor.issue].label;
  if (environment?.manualAt) return prefix + (config.simulation ? "App check rehearsed" : "Confirmed by you");
  if (environment) return prefix + "App check needed";
  if (interrupted) return prefix + "Check resources";
  return "Azure SQL · Unverified";
}

export function ProjectRelease() {
  const { files, show, navigate } = useWorkspace();
  const { project } = useRemote();
  const { environment, inventory, changing, deployment, interrupted, saved, proposal } = project;
  if (!saved) return null;
  const open = () => show("manage");
  const release = environment?.release;
  const state = inventory?.state;
  const review = release && reviewDate(project, release.plan);
  const currentApp =
    !state ||
    (state.group &&
      state.deploy &&
      !state.assignment &&
      !state.credential &&
      state.ownerOnly &&
      state.ownerAdmin &&
      state.app === "running" &&
      state.database !== "absent" &&
      state.firewall &&
      state.versionMatch);
  const draft = changedPaths(saved.files, withTaskDocuments(files, saved.files));
  const original = release?.receipt.sha === saved.head;
  return (
    <>
      {deployment && (
        <section className="panel line">
          <div>
            <h3>
              {config.simulation ? "Deployment rehearsal" : "Deployment"} ·{" "}
              {deployment.run?.id ? "Run " + deployment.run.id : "Setup"}
            </h3>
            <p>
              <code>{deployment.plan.sha.slice(0, 10)}</code> ·{" "}
              {deployment.phase || deployment.run?.result || "Preparing access"}
            </p>
          </div>
          <button className="primary push" onClick={() => show("publish")}>
            Resume deployment
          </button>
        </section>
      )}
      {(changing || (interrupted && !deployment)) && (
        <section className="panel line">
          <div>
            <h3>{changing ? "Resource change unconfirmed" : "Previous deployment closed"}</h3>
            <p>
              Check any remaining resources and access in{" "}
              {changing ? (release || interrupted)?.plan.group : interrupted?.plan.group}.
            </p>
          </div>
          <button onClick={open} className="push" disabled={!!deployment}>
            Check resources
          </button>
        </section>
      )}
      {environment && release && (
        <section className="panel stack project-release">
          <div className="line">
            <div>
              <h2>{config.simulation ? "Simulated test environment" : "Test environment"}</h2>
              <p>
                {inventory
                  ? "Inventory checked " + new Date(inventory.checkedAt).toLocaleString()
                  : "Release recorded " + new Date(release.receipt.observedAt).toLocaleString()}
              </p>
            </div>
            <button onClick={open} className="push" disabled={!!deployment}>
              Manage resources
            </button>
            <button
              className="primary"
              disabled={!!deployment || !!changing || !currentApp}
              onClick={() => show("publish")}
            >
              Publish update
            </button>
          </div>
          {state?.group && !state.deploy && (
            <p>
              The deployment identity was removed. You can still check the running app. Further updates
              require a new setup.
            </p>
          )}
          {(draft.length > 0 || !original || proposal) && (
            <div className="project-drift stack small">
              {draft.length > 0 && (
                <div className="line">
                  <span>
                    <strong>Local changes</strong> · {draft.length}{" "}
                    {draft.length === 1 ? "file differs" : "files differ"} from the saved GitHub revision.
                  </span>
                  <button className="link push" onClick={() => navigate("changes")}>
                    Review changes
                  </button>
                </div>
              )}
              {!original && (
                <div className="line">
                  <p>
                    The saved commit <code>{saved.head.slice(0, 10)}</code> differs from the last recorded
                    deployment <code>{release.receipt.sha.slice(0, 10)}</code>.
                  </p>
                  {githubEnabled && (
                    <button className="link push" onClick={() => show("recorded")}>
                      Compare with recorded app
                    </button>
                  )}
                </div>
              )}
              {proposal && (
                <button className="link" onClick={() => show("agent")}>
                  Review agent proposal #{proposal.number}
                </button>
              )}
            </div>
          )}
          <div className="release-cards">
            <article>
              <h3>
                <Cloud /> App
              </h3>
              <p>
                {release.plan.app}
                <br />
                App Service Builder · West US 2
              </p>
              <p>
                {!state
                  ? "Owner sign-in required at release"
                  : state.app === "absent"
                    ? "App removed"
                    : state.app + " · " + (state.ownerOnly ? "Owner sign-in" : "Check access")}
              </p>
              {state && state.app !== "absent" && !state.versionMatch && (
                <p className="error">Active version changed</p>
              )}
            </article>
            <article>
              <h3>
                <Database /> Database
              </h3>
              <p>
                board · <Region code={release.plan.sqlRegion} />
                <br />
                {state && state.database === "absent"
                  ? "Database absent"
                  : state && !state.free
                    ? "Check free offer"
                    : "Free offer · pause at limit"}
              </p>
              <p>{release.evidence.columnCount} custom fields at release</p>
            </article>
            <article>
              <h3>
                <History /> Last release
              </h3>
              <p>
                <code>{release.receipt.sha.slice(0, 10)}</code> · Run {release.receipt.runId}
                <br />
                {release.plan.mode === "rollback"
                  ? "Restored previous version"
                  : release.plan.mode === "migrate"
                    ? "Updated schema"
                    : "Published app"}
              </p>
              {state?.group !== false && (
                <p>
                  {review ? (
                    <>
                      {overdue(review) ? "Review overdue since" : "Review by"}{" "}
                      <time dateTime={review}>{review}</time>
                    </>
                  ) : (
                    "Refresh inventory for the review date."
                  )}
                </p>
              )}
            </article>
            <article>
              <h3>
                <CheckCircle2 /> App check
              </h3>
              <p>
                {environment.manualAt
                  ? (config.simulation ? "Simulated check" : "Confirmed by you") +
                    " · " +
                    new Date(environment.manualAt).toLocaleString()
                  : environment.visitor
                    ? (config.simulation ? "Simulated issue" : "Reported by you") +
                      " · " +
                      checkIssues[environment.visitor.issue].label +
                      " · " +
                      new Date(environment.visitor.reportedAt).toLocaleString()
                    : "Check a signed-in read, save, reload and cleanup."}
              </p>
              <button disabled={!!deployment || !currentApp} className="link" onClick={open}>
                Check deployment
              </button>
            </article>
          </div>
          <div className="line">
            <DownloadReceipt environment={environment} />
            <span className="caption">Refresh the inventory before relying on recorded status.</span>
          </div>
        </section>
      )}
    </>
  );
}
