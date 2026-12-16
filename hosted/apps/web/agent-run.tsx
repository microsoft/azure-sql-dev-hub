import { useEffect, useState } from "react";
import { operatorOf } from "../../packages/github/api.ts";
import { ExternalLink } from "lucide-react";
import { available } from "../../packages/checks/controls.ts";
import { CopyAction } from "./copy.tsx";
import { config } from "../config.ts";
import { milestone, note } from "./diagnostics.ts";
import { useWorkspace } from "./workspace.tsx";
import { useRemote } from "./remote.tsx";
import { Account, ProviderMessage, RevisionLabel } from "./github.tsx";
import { ProposalView } from "./proposal.tsx";
import type { AgentOperation, AgentRequest } from "../../packages/contracts/index.ts";
import { type Revision } from "../../packages/github/repository.ts";
import { guidedLink, issueLink, names, pointer } from "../../packages/agent-handoff/request.ts";
import {
  attachTask,
  handoff,
  refreshTask,
  reconcile,
  startTask,
  taskLink,
  unfinished,
} from "../../packages/agent-handoff/tasks.ts";

export const taskLabels: Record<AgentOperation["state"], string> = {
  prepared: "Ready for approval",
  handoff: "Continue with the provider",
  unconfirmed: "Start unconfirmed",
  queued: "Queued",
  in_progress: "In progress",
  idle: "Idle · Check for questions",
  waiting_for_user: "Waiting for you",
  completed: "Task complete · Check for a pull request",
  failed: "Task failed",
  timed_out: "Task timed out",
  cancelled: "Task cancelled",
};
export const directEnabled = () => config.simulation || config.copilotTasks;
export function Cost({ provider }: { provider: AgentRequest["provider"] }) {
  return (
    <div className="stack small disclosure">
      <strong>Before you continue</strong>
      <p>
        {provider === "manual"
          ? "Check your tool’s access before sharing code or a request."
          : "The selected agent may read the entire private repository, including its history, and propose code. Review access and retention with that provider."}
      </p>
      <p>
        {provider === "github" || provider === "github-copilot"
          ? "GitHub may charge AI credits, cloud compute and Actions minutes. Partner agents depend on your plan and policy."
          : "Your tool or provider may charge for the session. Select an environment with no deployment credentials."}{" "}
        The agent gets no Azure access from this workspace.
      </p>
    </div>
  );
}
function Guidance({ op, request, saved }: { op: AgentOperation; request: AgentRequest; saved: Revision }) {
  const [share, setShare] = useState(false);
  const provider = request.provider;
  const link = guidedLink(saved.repo, request, share);
  const text = pointer(request);
  return (
    <div className="stack small panel">
      <h3>{names[provider]}</h3>
      <p>
        {provider === "github"
          ? "Select an available GitHub agent such as Copilot, Codex or Claude. Paste the task pointer and submit. You can also create an unassigned issue first. Assigning an agent can start a paid task."
          : provider === "claude"
            ? "Check the prefilled task, connect Claude to your repo and select the branch before sending. Choose Create PR when done. This link includes a request ID in browser history and destination logs."
            : provider === "codex"
              ? "Choose Work in → Cloud in ChatGPT. Select an environment with access to this repository and branch, paste the task pointer, and open a PR when ready."
              : "Open your saved project with a tool you trust. Start from the commit above and return a pull request."}
      </p>
      <p>
        Use <code>{saved.repo.branch}</code> at <code>{op.baseSha}</code>. Check the target repository and
        provider permissions before submitting.
      </p>
      <pre tabIndex={0} className="wrap">
        {text}
      </pre>
      {provider === "claude" && (
        <label className="check">
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
          Include the private repository name in the Claude URL. Browser history may retain it.
        </label>
      )}
      <div className="line">
        <CopyAction text={text} label="Copy task pointer" />
        {!config.simulation && link && (
          <a href={link} target="_blank" rel="noopener noreferrer">
            Open {provider === "github" ? "GitHub Agents" : provider === "codex" ? "ChatGPT" : "Claude"}{" "}
            <ExternalLink />
          </a>
        )}
        {!config.simulation && provider === "github" && (
          <a href={issueLink(saved.repo, request)} target="_blank" rel="noopener noreferrer">
            Prepare unassigned issue <ExternalLink />
          </a>
        )}
      </div>
      <p>
        {config.simulation
          ? "External links are disabled in simulation. Use the example pull request below."
          : "No session status is available for this handoff. Attach the exact pull request when ready."}
      </p>
    </div>
  );
}

export function AgentRun({
  op,
  request,
  saved,
}: {
  op: AgentOperation;
  request: AgentRequest;
  saved: Revision;
}) {
  const { base, show } = useWorkspace();
  const { connection, error, run, busy, project } = useRemote();
  const [consent, grant] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [stop, confirmStop] = useState(false);
  const [options, setOptions] = useState<Awaited<ReturnType<typeof reconcile>>>();
  const direct = op.launchMode === "direct";
  const authorized = connection?.owner.id === operatorOf(saved.repo).id && !!connection?.installation.write;
  const canStart = authorized && (!direct || (directEnabled() && connection?.installation.tasks));
  const elapsed = (task: AgentOperation) =>
    task.submittedAt ? Math.max(0, Date.parse(task.observedAt) - Date.parse(task.submittedAt)) : 0;
  function observed(task: AgentOperation) {
    if (!task.providerTaskId || task.source !== "github") return;
    if (!op.providerTaskId) milestone("taskSubmitted");
    if (unfinished(task) || (op.providerTaskId && !unfinished(op))) return;
    if (task.state === "completed") milestone("taskJob", elapsed(task));
    else
      note(
        "taskJob",
        task.state === "cancelled" ? "cancel" : "fail",
        task.state === "timed_out" ? "timeout" : "none",
        elapsed(task),
      );
  }
  function start() {
    if (!connection || !consent || !canStart) return;
    grant(false);
    void run("agent", async (book) => {
      const remember = (task: AgentOperation) => book.commit({ task });
      await available(config, "agent");
      if (direct) observed(await startTask(connection, base, saved, op, remember, consent));
      else {
        await handoff(connection, base, saved, op, remember);
        milestone("taskHandoff");
      }
    });
  }
  function refresh() {
    if (!connection) return;
    void run("recover", async (book) => {
      if (op.state === "unconfirmed") {
        setOptions(await reconcile(connection, saved.repo, op));
        return;
      }
      const task = await refreshTask(connection, saved.repo, op);
      await book.commit({ task });
      observed(task);
    });
  }
  useEffect(() => {
    // Automatic status reads share the same lock as an explicit review.
    // Preserve the inspected candidate and give the user the next action.
    if (inspecting || !direct || !authorized || !unfinished(op) || !op.providerTaskId || busy || error)
      return;
    const interval = setInterval(
      () => {
        if (document.visibilityState === "visible" && navigator.onLine) refresh();
      },
      config.simulation ? 1500 : op.state === "idle" || op.state === "waiting_for_user" ? 60000 : 15000,
    );
    return () => clearInterval(interval);
  }, [op, busy, error, authorized, inspecting]);
  return (
    <div className="stack">
      <Account intent="agent" />
      <ProviderMessage />
      <div className="panel stack small">
        <div className="line">
          <h3>{names[op.provider]}</h3>
          <span className="badge" role="status">
            {op.state === "completed" && project.proposal ? "Task complete" : taskLabels[op.state]}
          </span>
        </div>
        {direct && op.state === "completed" && !project.proposal && (
          <p>
            The session ended without a pull request linked here. Check the task result and find the pull
            request below. If there is no proposal, you can ask the provider to open one.
          </p>
        )}
        {direct && (op.state === "waiting_for_user" || op.state === "idle") && (
          <p>
            Check GitHub for a question or a request for permission. Review what the agent needs before
            continuing the task.
          </p>
        )}
        {direct && ["failed", "timed_out", "cancelled"].includes(op.state) && (
          <p>
            The saved project is still available. Check the task and any partial changes on GitHub before
            starting another session.
          </p>
        )}
        <RevisionLabel saved={saved} />
        <code>{request.requestId}</code>
        <details>
          <summary>Read the saved request</summary>
          <pre className="wrap" tabIndex={0}>
            {saved.files["BRIEF.md"]}
          </pre>
        </details>
        {direct && op.providerTaskId && (
          <>
            <p>
              Task <code>{op.providerTaskId}</code> · Last checked {new Date(op.observedAt).toLocaleString()}
              {op.submittedAt && Number.isFinite(elapsed(op)) && (
                <>
                  {" "}
                  · {Math.floor(elapsed(op) / 60000)} min {Math.floor(elapsed(op) / 1000) % 60} s since
                  submission at last check
                </>
              )}
            </p>
            {inspecting && unfinished(op) && (
              <p className="caption">
                Automatic task updates pause while you inspect a pull request. Refresh for the latest task
                status.
              </p>
            )}
            <div className="line">
              <button disabled={!!busy || !authorized} onClick={refresh}>
                Refresh task
              </button>
              {!config.simulation && (
                <a href={taskLink(saved.repo, op.providerTaskId)} target="_blank" rel="noreferrer">
                  Open task and cancellation controls <ExternalLink />
                </a>
              )}
            </div>
          </>
        )}
      </div>
      {op.state === "prepared" && (
        <>
          <Cost provider={op.provider} />
          {direct && !canStart && (
            <p className="warning">
              Direct starts require an enabled pilot, Agent tasks write access, an eligible Copilot Business
              or Enterprise seat and approval for this repository. Keep your project or copy the task for
              another tool.
            </p>
          )}
          <label className="check">
            <input type="checkbox" checked={consent} onChange={(e) => grant(e.target.checked)} />
            {config.simulation
              ? "Simulate approval to use the selected provider."
              : direct
                ? "I authorize one Copilot task, repository access and applicable charges."
                : "I understand the provider’s access and possible charges. I’ll review the task before submitting it there."}
          </label>
          <div className="line">
            <button className="primary" disabled={!consent || !canStart || !!busy} onClick={start}>
              {direct
                ? config.simulation
                  ? "Simulate Copilot task"
                  : "Start Copilot task"
                : "Prepare handoff"}
            </button>
            <CopyAction text={saved.files["BRIEF.md"]} label="Copy saved brief" />
          </div>
        </>
      )}
      {op.state === "unconfirmed" && (
        <section className="panel stack small">
          <h3>Check for an existing task</h3>
          <p>
            Starting another run could cause a duplicate charge. Check the task list and select only the task
            for this request.
          </p>
          <button disabled={!!busy || !authorized} onClick={refresh}>
            Find my tasks
          </button>
          {options?.length === 0 && (
            <p>No matching task was visible. Check again later or inspect your account on GitHub.</p>
          )}
          {options?.map(({ operation, matches, createdAt }) => {
            const task = operation.providerTaskId!;
            return (
              <div key={task} className="line">
                <span>
                  {matches ? "Request ID in title" : "Inspect first"} · {createdAt}
                </span>
                {!config.simulation && (
                  <a target="_blank" rel="noreferrer" href={taskLink(saved.repo, task)}>
                    Check task <ExternalLink />
                  </a>
                )}
                <button
                  disabled={!!busy || !authorized}
                  onClick={() =>
                    connection &&
                    void run("recover", async (book) => {
                      const match = await attachTask(connection, saved.repo, op, task);
                      await book.commit({ task: match });
                      observed(match);
                    })
                  }
                >
                  Attach task {task.slice(0, 8)}
                </button>
              </div>
            );
          })}
        </section>
      )}
      {op.state === "handoff" && <Guidance op={op} request={request} saved={saved} />}
      {op.state !== "prepared" && (
        <ProposalView saved={saved} op={op} request={request} onInspect={setInspecting} />
      )}
      <hr />
      <div className="line">
        <button disabled={!!busy} onClick={() => show(null)}>
          Keep working in the browser
        </button>
        <button className="link" disabled={!!busy} onClick={() => confirmStop(!stop)}>
          Stop tracking
        </button>
      </div>
      {stop && (
        <div className="warning stack small">
          <p>
            Only remove this browser’s tracking record. This will not cancel a task, close a PR or change your
            private repository. Check the provider before starting another task.
          </p>
          <div className="line">
            <button
              disabled={!!busy}
              onClick={() =>
                void run("recover", async (book) => {
                  await book.commit({ task: undefined, proposal: undefined, dismissed: op.requestId });
                  show(null);
                })
              }
            >
              Remove local tracking
            </button>
            <button onClick={() => confirmStop(false)}>Keep tracking</button>
          </div>
        </div>
      )}
    </div>
  );
}
