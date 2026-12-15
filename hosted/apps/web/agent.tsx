import { useEffect, useMemo, useState } from "react";
import { operatorOf } from "../../packages/github/api.ts";
import { ArrowRight } from "lucide-react";
import { Modal, useWorkspace } from "./workspace.tsx";
import { commitReviewed, useRemote } from "./remote.tsx";
import { Account, ProviderInfo, ProviderMessage, RevisionLabel } from "./github.tsx";
import { GitHubStage } from "./publish.tsx";
import { CopyAction } from "./copy.tsx";
import { AgentRun, Cost, directEnabled } from "./agent-run.tsx";
import { FileDiff } from "./code.tsx";
import { changedPaths } from "../../packages/contracts/integrity.ts";
import { type AgentRequest } from "../../packages/contracts/index.ts";
import { prepareSave, operationId, type Revision } from "../../packages/github/repository.ts";
import { withTaskDocuments } from "../../packages/github/source.ts";
import {
  document as renderBrief,
  currentRequest,
  initialOperation,
  dueSoon,
  names,
  prepare,
  type Brief,
  type Prepared,
  type Provider,
} from "../../packages/agent-handoff/request.ts";
import { state } from "../../packages/agent-handoff/tasks.ts";
import { active } from "../../packages/github/actions.ts";
import "./agent.css";

const hints: Record<Provider, string> = {
  github:
    "Select an available agent on GitHub and open a pull request. Options depend on your plan and repository.",
  "github-copilot":
    "Request a cloud task from an eligible Copilot Business or Enterprise account. You’ll approve a start separately.",
  claude: "Use your own Claude account, confirm the repository and submit the task in Claude Code.",
  codex: "Choose a cloud environment in ChatGPT and submit the task there.",
  manual: "Copy the request for your own editor. You can also download this project and open it in VS Code.",
};
function suggested(tab: string, broken: boolean, path: string): Brief {
  if (broken)
    return {
      ...dueSoon,
      goal: "Fix the build or rendering issue on the task board. Inspect the relevant components and tests.",
      acceptance:
        "Build the UI and verify the board renders. Keep the existing fields and filters working. Report the root cause and added test.",
    };
  if (tab === "api")
    return {
      ...dueSoon,
      goal: "Improve how the board explains a failed task read or save. Use the existing typed task API.",
      acceptance:
        "Show accessible retry guidance and preserve unsaved edits without displaying provider error text. Keep the API, authentication and database contract unchanged.",
    };
  if (tab === "code" && /^dab\/ui\/src\/(?:screens|components)\/[\w-]+\.tsx?$/.test(path))
    return {
      ...dueSoon,
      goal: "Improve keyboard navigation in " + path + " without changing the data contract.",
      acceptance:
        "Show visible focus, keep all actions accessible with a keyboard and add focused tests. Preserve filters and task editing.",
    };
  return { ...dueSoon };
}

function DraftTask({
  brief,
  set,
  review,
}: {
  brief: Brief;
  set: (value: Brief) => void;
  review: () => void;
}) {
  const { show, navigate, download } = useWorkspace();
  const { busy, ready, project } = useRemote();
  const key = useMemo(operationId, []);
  let text = "";
  try {
    text = renderBrief(brief, "rq_" + key);
  } catch {
    /* Show validation near the fields. */
  }
  return (
    <div className="publish-layout">
      <section className="stack">
        <div>
          <h3>What should change?</h3>
          <p>
            Describe one change and how you’ll know it works. Use synthetic examples. Leave out customer data
            and credentials.
          </p>
        </div>
        <label>
          Task for the agent
          <textarea
            maxLength={2000}
            rows={4}
            value={brief.goal}
            onChange={(e) => set({ ...brief, goal: e.target.value })}
          />
        </label>
        <label>
          Acceptance examples
          <textarea
            rows={5}
            maxLength={2000}
            value={brief.acceptance}
            onChange={(e) => set({ ...brief, acceptance: e.target.value })}
          />
        </label>
        <div className="line">
          <button onClick={() => set({ ...dueSoon, provider: brief.provider })}>Use Due soon example</button>
          <button
            className="link"
            onClick={() =>
              set({
                ...brief,
                scope: "add-field",
                goal: "Add a nullable Reference field to tasks. Show it on the task card.",
                acceptance:
                  "Keep existing tasks and allow an empty reference. Add one short text field in model/app.json with ID reference. Check the editor and card.",
              })
            }
          >
            Use field example
          </button>
        </div>
        <label>
          Allowed changes
          <select
            value={brief.scope}
            onChange={(e) => set({ ...brief, scope: e.target.value as Brief["scope"] })}
          >
            <option value="ui">Screens, components, theme and new tests</option>
            <option value="add-field">Also propose one nullable task field</option>
          </select>
        </label>
        <p>
          {brief.scope === "ui"
            ? "Existing fields and data client only. No database changes."
            : "Review the generated migration, views, command and types before merging."}{" "}
          <button
            className="link"
            onClick={() => {
              show(null);
              navigate("data");
            }}
          >
            Add a field here without an agent
          </button>
        </p>
        <label>
          Where to work
          <select
            value={brief.provider}
            onChange={(e) => set({ ...brief, provider: e.target.value as Provider })}
          >
            {(Object.keys(names) as Provider[])
              .filter((id) => id !== "github-copilot" || directEnabled())
              .map((id) => (
                <option key={id} value={id}>
                  {names[id]}
                </option>
              ))}
          </select>
        </label>
        <p>{hints[brief.provider]}</p>
        {!text && (
          <p className="warning" role="alert">
            Enter at least five visible characters in both fields. Remove sensitive values and control
            characters before continuing.
          </p>
        )}
        <div className="line">
          <button className="primary" disabled={!text || !!busy || !ready} onClick={review}>
            {project.saved ? "Review task" : "Review GitHub save"} <ArrowRight />
          </button>
          {text && <CopyAction label="Copy brief" text={text} />}
          <button className="link" onClick={download}>
            Download project
          </button>
        </div>
      </section>
      <aside className="stack">
        <div className="steps-info stack small">
          <h3>How this works</h3>
          <ol>
            <li>Review your app and save it to a private GitHub project.</li>
            <li>Inspect the exact brief and commit it before sharing the task.</li>
            <li>Choose when to start work. Review the proposed app and merge on GitHub.</li>
          </ol>
          <p>Deployment requires a separate decision.</p>
        </div>
        <Cost provider={brief.provider} />
      </aside>
    </div>
  );
}
function ReviewBrief({ saved, brief, back }: { saved: Revision; brief: Brief; back: () => void }) {
  const { base } = useWorkspace();
  const { run, connection, project, busy } = useRemote();
  const [prepared, setPrepared] = useState<Prepared>();
  const [confirm, agree] = useState(false);
  const [failed, error] = useState(false);
  useEffect(() => {
    let live = true;
    setPrepared(undefined);
    error(false);
    agree(false);
    void prepare(saved, brief)
      .then((data) => {
        if (live) setPrepared(data);
      })
      .catch(() => {
        if (live) error(true);
      });
    return () => {
      live = false;
    };
  }, [saved, brief]);
  const blocked =
    !connection ||
    connection.owner.id !== operatorOf(saved.repo).id ||
    !connection.installation.write ||
    (!!project.check && active(project.check));
  function save() {
    if (!connection || !prepared || !confirm || blocked) return;
    agree(false);
    void run("save", async (book) => {
      const intent = await prepareSave(base, prepared.files, connection.owner, saved.repo.name, saved);
      await commitReviewed(connection, book, base, intent);
    });
  }
  return (
    <div className="stack">
      <Account intent="agent" />
      <RevisionLabel saved={saved} />
      <h3>Review the task for {names[brief.provider]}</h3>
      {failed && <p className="warning">Check the request and target before continuing.</p>}
      {prepared && (
        <>
          <p>
            One commit changes two files. The request and earlier versions stay in Git history. No hosted task
            starts when saving.
          </p>
          <FileDiff path="BRIEF.md" base={saved.files} files={prepared.files} />
          <details>
            <summary>Review {prepared.path}</summary>
            <pre tabIndex={0}>{prepared.record}</pre>
          </details>
          <Cost provider={brief.provider} />
          <label className="check">
            <input type="checkbox" checked={confirm} onChange={(e) => agree(e.target.checked)} />I reviewed
            the request and want to commit it to this private repository.
          </label>
        </>
      )}
      {project.check && active(project.check) && (
        <p className="warning">Finish the pending verification in Publish before committing a task.</p>
      )}
      <div className="line">
        <button disabled={!!busy} onClick={back}>
          Edit task
        </button>
        <button className="primary" disabled={!!busy || blocked || !prepared || !confirm} onClick={save}>
          Commit reviewed brief
        </button>
      </div>
    </div>
  );
}

export function Agent() {
  const { files, preview, tab, path, show } = useWorkspace();
  const { project, ready, run, busy, clear } = useRemote();
  const { task, saved, pending } = project;
  const [brief, set] = useState<Brief>(() => project.brief || suggested(tab, !!preview.problem, path));
  const [step, go] = useState<"draft" | "save" | "review">("draft");
  const [request, setRequest] = useState<AgentRequest>();
  const [failed, problem] = useState(false);
  useEffect(() => {
    if (project.brief && ready) {
      set(project.brief);
      go("save");
    }
  }, [ready, project.brief]);
  useEffect(() => {
    let live = true;
    problem(false);
    setRequest(undefined);
    if (saved)
      void currentRequest(saved)
        .then((value) => {
          if (live) setRequest(value);
        })
        .catch(() => {
          if (live) problem(true);
        });
    return () => {
      live = false;
    };
  }, [saved]);
  const changed = !saved || changedPaths(saved.files, withTaskDocuments(files, saved.files)).length > 0;
  const github = !!pending || (step === "save" && (!saved || changed));
  const reviewing = saved && step !== "draft" && !github;
  async function prepareTask() {
    const ok = await run("agent", (book) => book.commit({ brief }));
    if (ok) go(changed ? "save" : "review");
  }
  const back = () => {
    clear();
    go("draft");
  };
  const canResume = saved && request && request.requestId !== project.dismissed && !task;
  function resume() {
    if (!saved || !request) return;
    // An existing private request could already have started elsewhere.
    const previous = initialOperation(request, saved.head);
    const recovered = state(
      previous,
      previous.launchMode === "direct"
        ? { state: "unconfirmed", retry: "reconcile" }
        : { state: "handoff", retry: "manual" },
    );
    void run("recover", (book) => book.commit({ task: recovered, brief: undefined }));
  }
  return (
    <Modal wide title={task ? "Agent work" : "Build with an agent"} close={() => show(null)}>
      <div className="stack publish-flow agent-flow">
        <ProviderInfo />
        {project.deployment ? (
          <section className="stack">
            <h3>A deployment is still in progress</h3>
            <p>Keep editing your local draft. Finish the deployment before starting another remote change.</p>
            <button className="primary" onClick={() => show("publish")}>
              Open deployment
            </button>
          </section>
        ) : task && saved ? (
          request && request.requestId === task.requestId ? (
            <AgentRun op={task} saved={saved} request={request} />
          ) : (
            <p>
              {failed
                ? "The saved brief could not be matched. Check the private repository."
                : "Checking the saved request…"}
            </p>
          )
        ) : (
          <>
            {!github && <ProviderMessage />}
            {canResume && (
              <div className="panel line">
                <p>Previous request found · {names[request.provider]}</p>
                <button disabled={!!busy} onClick={resume}>
                  Resume previous task
                </button>
              </div>
            )}
            {github ? (
              <>
                <GitHubStage intent="agent" onNext={() => go("review")} />
                {!pending && (
                  <button disabled={!!busy} onClick={back}>
                    Edit task
                  </button>
                )}
              </>
            ) : reviewing ? (
              <ReviewBrief saved={saved!} brief={brief} back={back} />
            ) : (
              <DraftTask brief={brief} set={set} review={() => void prepareTask()} />
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
