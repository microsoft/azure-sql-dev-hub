import { keyPage } from "./local-keys.ts";
import type { Brief } from "../../packages/agent-handoff/request.ts";
import {
  type AgentOperation,
  type Proposal,
  parse,
  type Files,
  release,
} from "../../packages/contracts/index.ts";
import { type Revision, type SaveIntent, confirmId } from "../../packages/github/repository.ts";
import { operations, type Request, type Scan } from "../../packages/azure/resources.ts";
import { published } from "../../packages/azure/history.ts";
import { validateOperation, type Operation } from "../../packages/azure/operation.ts";
import type { Published } from "../../packages/azure/plan.ts";
import { type Run } from "../../packages/github/actions.ts";
import {
  branchName,
  identifier,
  login,
  repoRoute,
  requireThat,
  sha,
  type Repo,
} from "../../packages/github/api.ts";
import { validateSaved } from "../../packages/github/upgrade.ts";
import { config } from "../config.ts";
import { type VisitorReport, validReport } from "./check-issue.ts";

export interface Environment {
  release: Published;
  confirmedAt: string;
  review?: string;
  manualAt?: string;
  visitor?: VisitorReport;
  imported?: true;
}
export interface ProjectState {
  deployment?: Operation;
  environment?: Environment;
  interrupted?: Operation;
  changing?: Request;
  inventory?: {
    operation: string;
    checkedAt: number;
    state: Omit<Scan["state"], "etag">;
  };
  saved?: Revision;
  pending?: SaveIntent;
  check?: Run;
  brief?: Brief;
  task?: AgentOperation;
  proposal?: Proposal;
  lastProposal?: Proposal;
  dismissed?: string;
}
export class JournalError extends Error {
  issue: "concurrent" | "storage" | "version";
  counter?: number;
  constructor(issue: JournalError["issue"], counter?: number) {
    super(issue);
    this.issue = issue;
    this.counter = counter;
  }
}

interface Version<T> {
  counter: number;
  data: T;
}
const database = "azure-sql-work-v1";
const store = "projects";
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(database, 1);
    req.onerror = req.onblocked = () => reject(new JournalError("storage"));
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onsuccess = () => resolve(req.result);
  });
}
export async function read<T>(key: string, initial: T): Promise<Version<T>> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).get(key);
      req.onerror = () => reject(new JournalError("storage"));
      req.onsuccess = () => resolve(req.result || { counter: 0, data: initial });
    });
  } finally {
    db.close();
  }
}

// IndexedDB is the last guard against two tabs starting the same operation.
// Never let the first network mutation start until the compare-and-set commits.
export async function write<T>(key: string, previous: number, data: T): Promise<number> {
  const next = previous + 1;
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite", { durability: "strict" });
      const table = tx.objectStore(store);
      const get = table.get(key);
      let conflict = false;
      tx.onabort = () => reject(new JournalError(conflict ? "concurrent" : "storage"));
      tx.oncomplete = () => resolve(next);
      get.onsuccess = () => {
        if ((get.result?.counter ?? 0) !== previous) {
          conflict = true;
          tx.abort();
          return;
        }
        table.put({ counter: next, data }, key);
      };
    });
  } finally {
    db.close();
  }
}
export const projectKey = (draft: string) =>
  (config.simulation ? "demo:" : "github:") + release + ":" + draft;
export const projectIds = (after: string) => keyPage(open, store, projectKey(""), after);
// A historical draft can have a project record before it has a source
// record. Never attach a separate local copy to an existing project.
export async function projectExists(id: string) {
  const db = await open();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).getKey(projectKey(id));
      req.onsuccess = () => resolve(req.result !== undefined);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}
export async function hasProject(id: string) {
  const { data } = await read<ProjectState>(projectKey(id), {});
  return !!(
    data?.saved ||
    data?.pending ||
    data?.task ||
    data?.deployment ||
    data?.environment ||
    data?.brief ||
    data?.interrupted
  );
}
function validateRepo(repo: Repo) {
  identifier(repo.id);
  identifier(repo.owner.id);
  if (repo.operator) {
    requireThat(
      identifier(repo.operator.id) !== repo.owner.id &&
        login(repo.operator.login).toLowerCase() !== login(repo.owner.login).toLowerCase(),
    );
  }
  repoRoute(repo);
  branchName(repo.branch);
}
export async function journal(id: string, base: Files, changed: (item: ProjectState) => void) {
  const key = projectKey(id);
  let { counter, data } = await read<ProjectState>(key, {});
  try {
    if (data.saved) {
      validateRepo(data.saved.repo);
      sha(data.saved.head);
      requireThat(data.saved.digest === (await validateSaved(base, data.saved.files)));
    }
    if (data.pending) {
      confirmId(data.pending.key);
      if (data.pending.repo) validateRepo(data.pending.repo);
      requireThat(data.pending.digest === (await validateSaved(base, data.pending.files, data.saved?.files)));
    }
    if (data.deployment) {
      requireThat(data.saved && !data.task && !data.pending);
      await validateOperation(data.deployment, data.saved, config.simulation);
    }
    if (data.environment) {
      requireThat(data.saved);
      const env = data.environment;
      published(env.release, data.saved.repo, config.simulation);
      requireThat(
        Number.isFinite(Date.parse(env.confirmedAt)) &&
          (!env.manualAt || Number.isFinite(Date.parse(env.manualAt))) &&
          (env.visitor === undefined || (!env.manualAt && validReport(env.visitor))),
      );
    }
    if (data.interrupted) {
      requireThat(data.saved);
      const previous = data.interrupted.plan;
      await validateOperation(
        data.interrupted,
        { ...data.saved, head: previous.sha, digest: previous.digest },
        config.simulation,
      );
    }
    if (data.inventory || data.changing) {
      const op = (data.environment?.release || data.interrupted)?.plan.operationId;
      if (data.changing) {
        requireThat(
          data.changing.operation === op &&
            operations.includes(data.changing.action) &&
            typeof data.changing.started === "string" &&
            Number.isFinite(Date.parse(data.changing.started)),
        );
      }
      if (data.inventory) {
        const { state, operation, checkedAt } = data.inventory;
        requireThat(
          operation === op &&
            Number.isSafeInteger(checkedAt) &&
            ["absent", "running", "stopped", "checking", "deleting", "unconfirmed"].includes(state.app) &&
            ["absent", "online", "paused", "busy"].includes(state.database) &&
            typeof state.review === "string",
        );
      }
    }
    if (data.task) {
      const op = parse("AgentOperation", data.task);
      requireThat(op.repoId === data.saved?.repo.id && op.baseSha === data.saved.head);
      if (data.proposal) {
        const proposal = parse("Proposal", data.proposal);
        requireThat(proposal.repoId === op.repoId && proposal.baseSha === op.baseSha);
      }
    }
    if (data.lastProposal) parse("Proposal", data.lastProposal);
    if (data.check) {
      confirmId(data.check.operation);
      if (data.check.id) identifier(data.check.id);
      requireThat(
        data.check.kind === "verify" &&
          data.check.revision === data.saved?.head &&
          data.check.simulation === config.simulation,
      );
    }
  } catch {
    throw new JournalError("version", counter);
  }
  return {
    key,
    version: () => counter,
    current: () => data,
    async commit(patch: Partial<ProjectState>) {
      const next = { ...data, ...patch };
      counter = await write(key, counter, next);
      data = next;
      changed(next);
    },
    async exclusive<T>(work: () => Promise<T>) {
      if (!navigator.locks) throw new JournalError("storage");
      return navigator.locks.request(key, { mode: "exclusive", ifAvailable: true }, async (lock) => {
        if (!lock || (await read(key, {})).counter !== counter) throw new JournalError("concurrent");
        return work();
      });
    },
  };
}
export type Journal = Awaited<ReturnType<typeof journal>>;

// A reset belongs to one exact draft and profile. Never clear site data,
// credentials, another project's record or anything at a remote provider.
export async function clearProject(id: string, expected: number, removeDemo: boolean) {
  if (!navigator.locks) throw new JournalError("storage");
  const key = projectKey(id);
  return navigator.locks.request(key, { mode: "exclusive", ifAvailable: true }, async (lock) => {
    if (!lock) throw new JournalError("concurrent");
    const db = await open();
    try {
      return await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, "readwrite", { durability: "strict" });
        const table = tx.objectStore(store);
        const req = table.get(key);
        let conflict = false;
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(new JournalError(conflict ? "concurrent" : "storage"));
        req.onsuccess = () => {
          if ((req.result?.counter ?? 0) !== expected) {
            conflict = true;
            tx.abort();
            return;
          }
          table.put({ counter: expected + 1, data: {} }, key);
          if (config.simulation && removeDemo) {
            table.delete("rehearsal:" + id);
            table.delete("demo-azure:" + id);
          }
        };
      });
    } finally {
      db.close();
    }
  });
}
