import { useEffect, useRef, useState } from "react";
import { available } from "../../../packages/checks/controls.ts";
import type { Action } from "../../../packages/checks/events.ts";
import { archive } from "../../../packages/contracts/integrity.ts";
import { documents, planDocuments, type Idea } from "../../../packages/ideas/brief.ts";
import {
  GitHubError,
  type GitHub,
  type Owner,
  type Installation,
  requireThat,
  sameOwner,
} from "../../../packages/github/api.ts";
import { AuthError, connect, type ReturnFlow } from "../../../packages/github/auth.ts";
import {
  documentDigest,
  documentTarget,
  saveDocuments,
  type Target,
} from "../../../packages/github/repository.ts";
import { config } from "../../config.ts";
import { cause, client, failure } from "../remote.tsx";
import { download, note } from "../diagnostics.ts";
import { JournalError, read, write } from "../journal.ts";
import type { BriefBook, RecordData } from "./record.ts";

export type Callback = Extract<ReturnFlow, { mode: "redirect" }>;
interface Account {
  api: GitHub;
  owner: Owner;
  installation?: Installation;
  slug: string;
}

export function useBrief(book: BriefBook, callback?: Callback) {
  const [record, setRecord] = useState(book.current);
  const [step, go] = useState<1 | 2 | 3 | 4>(
    record?.saved ? 4 : callback || record?.pending ? 3 : record ? 2 : 1,
  );
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState("");
  const [volatile, setVolatile] = useState(false);
  const [session, setSession] = useState<Account>();
  const [target, setTarget] = useState<Target>();
  const [name, setName] = useState(
    record?.pending?.name ?? (book.initial.template === "custom" ? "sql-app" : book.initial.template),
  );
  const active = useRef<AbortController>();
  const account = useRef<Account>();
  const consumed = useRef(false);
  const disconnect = () => {
    account.current?.api.disconnect();
    account.current = undefined;
    setSession(undefined);
    setTarget(undefined);
  };
  useEffect(
    () => () => {
      active.current?.abort();
      account.current?.api.disconnect();
    },
    [],
  );
  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(
      () => {
        disconnect();
        setError(failure(new GitHubError("expired")).message);
      },
      Math.max(0, session.api.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [session]);

  async function run(action: Action, work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const control = new AbortController();
    const started = performance.now();
    active.current = control;
    setBusy(action);
    setError("");
    note(action, "start");
    try {
      await work(control.signal);
      note(
        action,
        config.simulation && ["auth", "ideaSave", "ideaHandoff"].includes(action) ? "simulated" : "pass",
        "none",
        performance.now() - started,
      );
    } catch (err) {
      const detail = failure(err);
      if (detail.issue === "expired") disconnect();
      let message = detail.message;
      if (action === "ideaReview" && detail.issue === "invalid")
        message = "Use 5 to 2,000 characters of plain text for both the goal and acceptance examples.";
      if (action === "ideaReview" && detail.issue === "policy")
        message = "Remove any passwords, tokens or private keys from the brief before continuing.";
      if (action === "ideaSave" && detail.issue === "unconfirmed")
        message =
          "GitHub may have created the repository. Check your account and the app’s access, then resume this save.";
      setError(message);
      note(
        action,
        detail.issue === "cancel" ? "cancel" : detail.issue === "paused" ? "blocked" : "fail",
        cause(detail.issue),
        performance.now() - started,
      );
    } finally {
      active.current = undefined;
      setBusy(undefined);
    }
  }
  async function commit(data: RecordData) {
    await book.commit(data);
    setRecord(data);
  }
  function review(idea: Idea) {
    return run("ideaReview", async () => {
      const files = documents(idea);
      const next: RecordData = { schema: 1, idea, files, digest: await documentDigest(files) };
      requireThat(!record?.pending && !record?.saved);
      try {
        await commit(next);
        setVolatile(false);
      } catch (err) {
        if (err instanceof JournalError && err.issue === "concurrent") throw err;
        setRecord(next);
        setVolatile(true);
        note("draft", "fail", "quota");
      }
      setTarget(undefined);
      go(2);
    });
  }
  function signIn(method: "popup" | "redirect" = "popup", complete?: Callback["complete"]) {
    return run("auth", async (signal) => {
      requireThat(record && !volatile && !book.locked);
      const { api, slug } = await client(
        book.clientId,
        complete ||
          (() =>
            connect(config.githubClientId, book.id, "brief", method, signal, () =>
              available(config, "github"),
            )),
      );
      try {
        const owner = await api.user();
        if (record.pending) requireThat(sameOwner(record.pending.owner, owner), "account");
        const installation = await api.installation(owner, slug);
        if (signal.aborted) throw new AuthError("cancel");
        disconnect();
        account.current = { api, owner, installation, slug };
        setSession(account.current);
      } catch (e) {
        api.disconnect();
        throw e;
      }
    });
  }
  useEffect(() => {
    if (callback && !consumed.current && !book.locked && record && !record.saved) {
      consumed.current = true;
      void signIn("popup", callback.complete);
    }
  }, [callback]);
  function recheck() {
    return run("auth", async () => {
      requireThat(session);
      const { api, owner, slug } = session;
      requireThat(sameOwner(owner, await api.user()), "account");
      const installation = await api.installation(owner, slug);
      setTarget(undefined);
      account.current = { api, owner, installation, slug };
      setSession(account.current);
      if (!installation?.contents) throw new GitHubError("access");
    });
  }
  function connection() {
    requireThat(session?.installation?.contents && session === account.current, "access");
    return { api: session.api, owner: session.owner, installation: session.installation };
  }
  function inspect() {
    return run("review", async () => {
      setTarget(undefined);
      const chosen = await documentTarget(connection(), name);
      setName(chosen.repo.name);
      setTarget(chosen);
    });
  }
  function save() {
    return run("ideaSave", async (signal) => {
      requireThat(record && !record.saved && !volatile && !book.locked && book.current() === record);
      const access = connection();
      await book.exclusive(async () => {
        const intent = record.pending || (await planDocuments(record.idea, access.owner, name, target));
        requireThat(intent.digest === record.digest && sameOwner(intent.owner, access.owner), "account");
        if (!record.pending && !target) requireThat(access.installation.create, "access");
        await available(config, "save");
        if (signal.aborted) throw new AuthError("cancel");
        if (!record.pending) await commit({ ...record, pending: intent });
        const result = await saveDocuments(access, intent, async (pending) => commit({ ...record, pending }));
        await commit({ ...record, pending: undefined, saved: result });
        disconnect();
        go(4);
      });
    });
  }
  function changeTarget() {
    return run("recover", async () => {
      requireThat(record?.pending && !book.locked);
      await book.exclusive(() => commit({ ...record, pending: undefined }));
      setTarget(undefined);
      disconnect();
      go(2);
    });
  }
  function forget() {
    return run("reset", async () => {
      disconnect();
      await book.exclusive(async () => {
        if (config.simulation) {
          const key = "rehearsal:" + book.clientId;
          const stored = await read(key, null);
          if (stored.data) await write(key, stored.counter, null);
        }
        await book.commit(null);
      });
      location.replace("/?intent=brief&template=custom");
    });
  }
  function exportFiles() {
    if (!record) return;
    download(
      new Blob([new Uint8Array(archive(record.files))], { type: "application/zip" }),
      "sql-project-brief.zip",
    );
    note("ideaExport", "pass");
  }
  return {
    record,
    step,
    go,
    busy,
    error,
    volatile,
    session,
    target,
    name,
    review,
    signIn,
    recheck,
    inspect,
    save,
    changeTarget,
    forget,
    exportFiles,
    editName: (value: string) => {
      setName(value);
      setTarget(undefined);
      setError("");
    },
    clear: () => setError(""),
    disconnect: () => {
      disconnect();
      setError("");
      note("disconnect", "pass");
    },
    cancel: () => active.current?.abort(),
    run,
  };
}
export type BriefSession = ReturnType<typeof useBrief>;
