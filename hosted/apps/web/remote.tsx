import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AzureError } from "../../packages/azure/arm.ts";
import { azureCause, azureFailure, useAzure } from "./azure-session.ts";
import { PullStateError } from "../../packages/agent-handoff/proposal.ts";
import { currentRequest, initialOperation, type Brief } from "../../packages/agent-handoff/request.ts";
import { available, ControlError } from "../../packages/checks/controls.ts";
import { config } from "../config.ts";
import { useWorkspace } from "./workspace.tsx";
import { draftId, clearEdits, loadDraft } from "./storage.ts";
import { milestone, note } from "./diagnostics.ts";
import {
  journal,
  read,
  write,
  clearProject,
  JournalError,
  type ProjectState,
  type Journal,
} from "./journal.ts";
import {
  GitHub,
  GitHubError,
  login,
  sameOwner,
  type Installation,
  type Owner,
} from "../../packages/github/api.ts";
import {
  AuthError,
  connect,
  type ReturnFlow,
  type Intent,
  type GitHubGrant,
} from "../../packages/github/auth.ts";
import { save, type Connection, type SaveIntent, type Revision } from "../../packages/github/repository.ts";
import type { Action, Cause } from "../../packages/checks/events.ts";
import type { Files } from "../../packages/contracts/index.ts";

type Session = { api: GitHub; owner: Owner; installation?: Installation; organization?: string };
type Failure = {
  provider?: "Azure";
  issue: string;
  message: string;
  requestId?: string;
  retrySeconds?: number;
};
type Callback = Extract<ReturnFlow, { mode: "redirect" }>;
const messages: Record<string, string> = {
  paused:
    "The site operator paused this action. You can inspect existing work, download a copy and check any active runs.",
  unavailable: "Couldn’t check whether this action is enabled. Check your connection and try again.",
  outdated: "This workspace version has changed. Download your draft, then reload to continue.",
  invalid: "Check the repository name and the files you are saving.",
  configuration:
    "This workspace has no working GitHub connection. Download a copy or contact the site owner.",
  popup: "The sign-in window could not open. Try signing in in this tab.",
  cancel: "Stopped waiting. Check the project before retrying an action.",
  storage: "A durable record could not be saved. Check browser storage and download a copy before leaving.",
  state: "This sign-in request could not be matched. Start a new sign-in.",
  expired: "Your GitHub session expired. Connect again to continue.",
  missing: "GitHub could not find this item. Check the name and the app’s access to this private repository.",
  denied: "GitHub denied the request. Check your permissions, repository rules and account policy.",
  rate: "GitHub asked us to slow down. Wait before trying again.",
  network: "The connection was interrupted. Check the last recorded action before continuing.",
  provider: "GitHub could not complete the request. Review the saved state before continuing.",
  conflict:
    "The repository name, branch or request conflicts with GitHub. Review the target before continuing.",
  policy:
    "This project needs review. Check for sensitive values, unsupported files or repository rules. You can still export it.",
  access: "Grant the GitHub App access to this repository and check its permissions.",
  account:
    "The signed-in user or repository changed. Reconnect with the original account and check the repository owner.",
  stale: "The remote branch, workflow or review has changed. Compare the latest version before continuing.",
  integrity:
    "The project no longer matches the approved files. Check generated files, dependencies and workflows.",
  concurrent: "Another tab has changed this project. Keep your changes and reload to see its latest state.",
  version:
    "This project record could not be verified with the current starter. Download your draft, then review local data or start a separate draft.",
  unconfirmed:
    "The provider may have accepted this action. Check its status before starting another request.",
  pending: "GitHub is still indexing the workflow. Wait a moment, then check again.",
  failed: "The checks did not confirm this exact commit. Inspect the run before continuing.",
  unknown: "This step could not finish. Check the project and open Diagnostics for the last completed step.",
};
export function failure(error: unknown): Failure {
  if (error instanceof PullStateError) {
    const hint = {
      closed:
        "This pull request closed without a merge. Check GitHub or link a replacement. Your draft is unchanged.",
      merged:
        "This pull request has already merged. Check the merge if you reviewed it here, or compare the default branch with your saved project.",
      base: "The default branch moved after the task started. Compare the latest project before asking for a new proposal.",
      head: "The proposed code changed. Inspect the pull request again and review the latest files.",
    };
    return { issue: error.issue, message: hint[error.reason] };
  }
  if (error instanceof AzureError) return azureFailure(error);
  if (error instanceof ControlError) return { issue: error.issue, message: messages[error.issue] };
  if (error instanceof GitHubError || error instanceof AuthError || error instanceof JournalError) {
    return {
      issue: error.issue,
      message: messages[error.issue],
      ...(error instanceof GitHubError
        ? { requestId: error.requestId, retrySeconds: error.retrySeconds }
        : {}),
    };
  }
  return { issue: "unknown", message: messages.unknown };
}
export const cause = (key: string): Cause => {
  switch (key) {
    case "paused":
      return "policy";
    case "outdated":
      return "stale";
    case "unavailable":
      return "unavailable";
    case "policy":
    case "stale":
    case "rate":
    case "account":
    case "denied":
    case "network":
    case "expired":
    case "integrity":
    case "invalid":
      return key;
    case "storage":
      return "quota";
    case "conflict":
    case "concurrent":
      return "stale";
    case "access":
      return "denied";
    case "cancel":
      return "none";
    case "unconfirmed":
      return "partial";
    case "pending":
      return "unavailable";
    default:
      return "unknown";
  }
};

export async function client(id: string, getGrant?: () => Promise<GitHubGrant>) {
  if (config.simulation && /^http:\/\/127\.0\.0\.1:\d+$/.test(location.origin)) {
    await available(config, "github");
    const { newWorld, simulation, simulatedSlug } = await import("../../packages/rehearsal/github.ts");
    const key = "rehearsal:" + id;
    let { data, counter } = await read(key, newWorld());
    const { api } = simulation({
      world: data,
      persist: async (world) => {
        counter = await write(key, counter, world);
      },
    });
    return { api, slug: simulatedSlug };
  }
  if (!getGrant || !config.githubClientId || !config.githubInstall) throw new AuthError("configuration");
  return { api: new GitHub(await getGrant()), slug: config.githubInstall };
}

export async function commitReviewed(
  connection: Connection,
  book: Journal,
  base: Files,
  intent: SaveIntent,
  extra?: (saved: Revision) => ProjectState,
) {
  const { saved, pending } = book.current();
  if (book.current().task || book.current().deployment) throw new GitHubError("policy");
  if (pending && pending.key !== intent.key) throw new JournalError("concurrent");
  await available(config, "save");
  if (!pending) await book.commit({ pending: intent });
  const revision = await save(connection, base, saved, intent, async (pending) => book.commit({ pending }));
  const newRequest =
    saved && saved.files["BRIEF.md"] !== revision.files["BRIEF.md"]
      ? await currentRequest(revision)
      : undefined;
  await book.commit({
    ...(newRequest
      ? {
          task: initialOperation(newRequest, revision.head),
          brief: undefined,
          proposal: undefined,
          dismissed: undefined,
        }
      : {}),
    saved: revision,
    pending: undefined,
    check: saved?.head === revision.head ? book.current().check : undefined,
    ...extra?.(revision),
  });
  if (saved?.head !== revision.head) milestone("saved");
  if (newRequest) milestone("taskCommitted");
  return revision;
}

function useConnection(callback?: Callback) {
  const { draft, base, flush } = useWorkspace();
  const id = draft.id;
  // Preserve typing across dialog changes in this tab only. The existing
  // recovery record is written separately when the user enters review.
  const editing = useRef<{ id: string; brief: Brief }>();
  const [outdated, setOutdated] = useState<number>();
  const [entry, setEntry] = useState<Journal>();
  const [project, setProject] = useState<ProjectState>({});
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState<Failure>();
  const azureSession = useAzure(id, (reason) => setError(reason ? failure(reason) : undefined));
  const [busy, setBusy] = useState<Action>();
  const active = useRef<AbortController>();
  const sessionRef = useRef<Session>();
  const consumed = useRef(false);
  const disconnect = () => {
    sessionRef.current?.api.disconnect();
    sessionRef.current = undefined;
    setSession(undefined);
    setError(undefined);
    note("disconnect", "pass");
  };
  const attach = (next: Session) => {
    sessionRef.current = next;
    setSession(next);
  };
  useEffect(() => {
    let live = true;
    setProject({});
    setOutdated(undefined);
    setEntry(undefined);
    setError(undefined);
    void journal(id, base, (data) => {
      if (live) setProject(data);
    })
      .then((book) => {
        if (live) {
          setProject(book.current());
          setEntry(book);
        }
      })
      .catch((e) => {
        if (live) {
          setError(failure(e));
          if (e instanceof JournalError && e.issue === "version") setOutdated(e.counter);
        }
      });
    return () => {
      live = false;
      active.current?.abort();
      sessionRef.current?.api.disconnect();
      sessionRef.current = undefined;
      setSession(undefined);
    };
  }, [id, base]);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(
      () => {
        disconnect();
        setError(failure(new GitHubError("expired")));
      },
      Math.max(0, session.api.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [session]);
  const connection = session?.installation
    ? { api: session.api, owner: session.owner, installation: session.installation }
    : undefined;
  async function run(action: Action, work: (book: Journal, signal: AbortSignal) => Promise<void>) {
    if (!entry || active.current) return false;
    const start = performance.now();
    const abort = new AbortController();
    active.current = abort;
    setBusy(action);
    setError(undefined);
    note(action, "start");
    try {
      if (action === "auth" || action === "azureAuth") await work(entry, abort.signal);
      else {
        await flush();
        if (draftId() !== id) throw new JournalError("concurrent");
        await entry.exclusive(() => work(entry, abort.signal));
      }
      note(
        action,
        config.simulation ? "simulated" : action === "sql" ? "manual" : "pass",
        "none",
        performance.now() - start,
      );
      return true;
    } catch (e) {
      const detail = failure(e);
      if (detail.issue === "expired") {
        if (e instanceof AzureError) azureSession.disconnectAzure(e);
        else disconnect();
      }
      setError(detail);
      note(
        action,
        detail.issue === "cancel"
          ? "cancel"
          : detail.issue === "concurrent"
            ? "conflict"
            : detail.issue === "paused"
              ? "blocked"
              : "fail",
        e instanceof AzureError ? azureCause(e.issue) : cause(detail.issue),
        performance.now() - start,
      );
      return false;
    } finally {
      active.current = undefined;
      setBusy(undefined);
    }
  }
  function signIn(intent: Intent, method: "popup" | "redirect" = "popup", complete?: Callback["complete"]) {
    return run("auth", async (_, signal) => {
      if (method === "redirect") {
        await flush();
        if (draftId() !== id || draft.status === "memory") throw new AuthError("storage");
      }
      const { api, slug } = await client(
        id,
        complete ||
          (() =>
            connect(config.githubClientId, id, intent, method, signal, () => available(config, "github"))),
      );
      try {
        const owner = await api.user();
        const repo = project.saved?.repo || project.pending?.repo;
        const organization = repo?.operator ? repo.owner.login : undefined;
        const installation = await api.installation(owner, slug, organization);
        if (signal.aborted) throw new AuthError("cancel");
        sessionRef.current?.api.disconnect();
        attach({ api, owner, installation, organization });
      } catch (error) {
        api.disconnect();
        throw error;
      }
    });
  }
  async function resetLocal(remove: boolean, removeDemo: boolean) {
    const expected = entry?.version() ?? outdated;
    if (expected === undefined || active.current) return;
    const abort = new AbortController();
    active.current = abort;
    setBusy("reset");
    setError(undefined);
    try {
      await flush();
      if (id !== draftId() || abort.signal.aborted) throw new JournalError("concurrent");
      if (remove) {
        const stored = await loadDraft(base);
        if (stored.id !== draft.id || stored.status === "memory" || stored.revision !== draft.revision)
          throw new JournalError("concurrent");
      }
      await clearProject(id, expected, removeDemo);
      if (remove && !(await clearEdits(draft))) throw new JournalError("concurrent");
      sessionRef.current?.api.disconnect();
      azureSession.azure?.arm.close();
      note("reset", "pass");
      location.reload();
    } catch (e) {
      note("reset", "fail", "unavailable");
      setError(failure(e));
      active.current = undefined;
      setBusy(undefined);
    }
  }
  function recheck(requested = session?.organization || "") {
    return run("auth", async () => {
      if (!session) return;
      const organization = requested ? login(requested) : undefined;
      if ((project.saved || project.pending) && session.organization !== organization)
        throw new GitHubError("account");
      const owner = await session.api.user();
      if (!sameOwner(owner, session.owner)) throw new GitHubError("account");
      const installation = await session.api.installation(
        owner,
        config.simulation ? "sql-app-workspace-demo" : config.githubInstall,
        organization,
      );
      if (config.simulation && installation?.organization) {
        const { providers, ensurePilot } = await import("../../packages/rehearsal/github.ts");
        const demo = providers.get(session.api);
        if (demo) {
          await ensurePilot(demo.world);
          await demo.persist?.(demo.world);
        }
      }
      attach({ ...session, installation, organization });
      if (!installation) throw new GitHubError("access");
    });
  }
  useEffect(() => {
    if (callback && !consumed.current && entry) {
      consumed.current = true;
      void signIn(callback.intent, "popup", callback.complete);
    }
  }, [callback, entry]);
  return {
    ...azureSession,
    editing,
    ready: !!entry,
    outdated: outdated !== undefined,
    resetLocal,
    project,
    session,
    connection,
    signIn,
    recheck,
    disconnect,
    error,
    busy,
    run,
    clear: () => setError(undefined),
    cancel: () => active.current?.abort(),
  };
}
const Context = createContext<ReturnType<typeof useConnection> | null>(null);
export function RemoteProvider({ callback, children }: { callback?: Callback; children: ReactNode }) {
  const value = useConnection(callback);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useRemote() {
  const remote = useContext(Context);
  if (!remote) throw Error("Open a workspace");
  return remote;
}
