import { projectName } from "./project-name.ts";
import { release, type Files } from "../../packages/contracts/index.ts";
import { checkFiles } from "../../packages/contracts/integrity.ts";
import { edits, rebuildDraft } from "../../packages/compiler/draft.ts";
import { note } from "./diagnostics.ts";
import { config } from "../config.ts";
import { projectExists } from "./journal.ts";
import { keyPage } from "./local-keys.ts";
import type { LocalItem } from "./draft-list.ts";
import { getModel, modelPath, editable } from "../../packages/compiler/model.ts";

export interface Draft {
  id: string;
  revision: number;
  files: Files;
  recovery?: Files;
  status: "saved" | "memory" | "conflict";
}
interface Stored {
  savedAt?: number;
  release: string;
  revision: number;
  edits: Files;
  recovery?: { starterHash: string; edits: Files };
  cleared?: true;
}
const store = "drafts";
const database = "azure-sql-board-v1";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(database, 1);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Database busy"));
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onsuccess = () => resolve(req.result);
  });
}
export const sourceIds = (after: string) => keyPage(open, store, "", after);

export async function sourceSummary(id: string): Promise<LocalItem | undefined> {
  const db = await open();
  try {
    const data = await new Promise<Stored | undefined>((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!data || data.cleared === true) return;
    if (data.release !== release || !Number.isSafeInteger(data.revision) || data.revision < 1)
      return { id, kind: "unavailable" };
    const savedAt =
      typeof data.savedAt === "number" &&
      Number.isSafeInteger(data.savedAt) &&
      data.savedAt > 0 &&
      data.savedAt < 8640000000000000
        ? data.savedAt
        : undefined;
    try {
      const raw = data.edits?.[modelPath];
      if (typeof raw !== "string" || raw.length > 524288) throw Error();
      return { id, kind: "edited", name: projectName(getModel({ [modelPath]: raw }).businessName), savedAt };
    } catch {
      return { id, kind: "model", savedAt };
    }
  } finally {
    db.close();
  }
}

export const validDraftId = (id: string) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
export function draftId() {
  const value = new URL(location.href).searchParams.get("draft");
  return value && validDraftId(value) ? value : "task-board";
}
export function setDraftId(id: string) {
  const url = new URL(location.href);
  url.searchParams.set("draft", id);
  history.replaceState(null, "", url);
}

function restore(base: Files, raw: Files): Files {
  try {
    return rebuildDraft(base, raw);
  } catch {
    // Keep the actual broken model in Code so it can be repaired or exported.
    checkFiles(raw);
    const files = { ...base, ...edits(raw) };
    checkFiles(files);
    return files;
  }
}

// Add rather than replace. A key collision or denied transaction must leave
// both the open draft and any other tab's project record alone.
export async function addDraft(files: Files) {
  checkFiles(files);
  const id = crypto.randomUUID();
  if (id === draftId() || (await projectExists(id))) throw Error("Draft ID already in use");
  const record: Stored = { release, revision: 1, edits: edits(files), savedAt: Date.now() };
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite", { durability: "strict" });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore(store).add(record, id);
    });
    return id;
  } finally {
    db.close();
  }
}

function recoveryFiles(base: Files, record: Stored): Files | undefined {
  const copy = record.recovery;
  if (record.cleared || !copy || copy.starterHash !== config.starterHash) return;
  try {
    checkFiles(copy.edits);
    if (!Object.hasOwn(copy.edits, modelPath) || !Object.keys(copy.edits).every(editable)) return;
    return rebuildDraft(base, copy.edits);
  } catch {
    note("previewBackup", "fail", "invalid");
    return;
  }
}

// A successful render retires the previous source. This housekeeping write
// must never advance a revision, revive a deletion or touch another tab's edit.
export async function clearRecovery(draft: Draft) {
  if (!draft.recovery || draft.status === "memory") return;
  let db: IDBDatabase | undefined;
  try {
    db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(store, "readwrite");
      const table = tx.objectStore(store);
      const read = table.get(draft.id);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      read.onsuccess = () => {
        const record = read.result as Stored | undefined;
        if (
          record &&
          !record.cleared &&
          record.release === release &&
          record.revision === draft.revision &&
          record.recovery?.starterHash === config.starterHash
        ) {
          delete record.recovery;
          table.put(record, draft.id);
        }
      };
    });
  } catch {
    note("previewBackup", "fail", "unavailable");
  } finally {
    db?.close();
  }
}

export async function loadDraft(base: Files): Promise<Draft> {
  const id = draftId();
  let db: IDBDatabase | undefined;
  try {
    db = await open();
    const transaction = db.transaction(store);
    const record = await new Promise<Stored | undefined>((resolve, reject) => {
      const request = transaction.objectStore(store).get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (!record) return { id, revision: 0, files: base, status: "saved" };
    if (record.release !== release || !Number.isSafeInteger(record.revision))
      throw new Error("Different release");
    return {
      id,
      revision: record.revision,
      files: record.cleared === true ? base : restore(base, record.edits),
      recovery: recoveryFiles(base, record),
      status: "saved",
    };
  } catch {
    note("draft", "fail", "unavailable");
    return { id, revision: 0, files: base, status: "memory" };
  } finally {
    db?.close();
  }
}

// Compare and write within one IndexedDB transaction. A stale tab gets its
// own recoverable URL instead of overwriting the other tab's work.
async function write(draft: Draft): Promise<Draft> {
  const db = await open();
  try {
    return await new Promise<Draft>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      const table = tx.objectStore(store);
      const read = table.get(draft.id);
      let result = draft;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      read.onsuccess = () => {
        const previous = read.result as Stored | undefined;
        const fork = (previous?.revision ?? 0) !== draft.revision;
        const id = fork ? crypto.randomUUID() : draft.id;
        const revision = fork ? 1 : draft.revision + 1;
        const record: Stored = { release, revision, edits: edits(draft.files), savedAt: Date.now() };
        if (draft.recovery && draft.recovery !== draft.files)
          record.recovery = { starterHash: config.starterHash, edits: edits(draft.recovery) };
        try {
          if (fork) table.add(record, id);
          else table.put(record, id);
        } catch (error) {
          tx.abort();
          reject(error);
          return;
        }
        result = {
          ...draft,
          id,
          revision,
          status: fork || draft.status === "conflict" ? "conflict" : "saved",
        };
      };
    });
  } finally {
    db.close();
  }
}

export function draftWriter(initial: Draft, report: (draft: Draft) => void) {
  let current = initial;
  let pending: Pick<Draft, "files" | "recovery"> | undefined;
  let active: Promise<void> | undefined;
  const loop = async () => {
    while (pending) {
      current = { ...current, ...pending };
      pending = undefined;
      if (current.status !== "memory") {
        try {
          checkFiles(current.files);
          const saved = await write(current).catch(async (error) => {
            // A spare copy is optional. Preserve the newest edit first.
            if (!current.recovery || error?.name !== "QuotaExceededError") throw error;
            note("previewBackup", "fail", "quota");
            return write({ ...current, recovery: undefined });
          });
          if (saved.id !== current.id) {
            setDraftId(saved.id);
            note("draft", "conflict", "stale");
          }
          current = saved;
        } catch {
          current = { ...current, status: "memory" };
          note("draft", "fail", "quota");
        }
      }
      if (!pending) report(current);
    }
  };
  function flush(): Promise<void> {
    if (!active)
      active = loop().finally(() => {
        active = undefined;
      });
    return active.then(() => (pending ? flush() : undefined));
  }
  return {
    save(files: Files, recovery?: Files) {
      pending = { files, recovery };
      return flush();
    },
    flush,
    read: () => current,
  };
}

// Leave a new revision with no edited content. An older tab that saves later
// forks to a new draft instead of silently recreating the removed one.
export async function clearEdits(draft: Draft) {
  if (draftId() !== draft.id || draft.status === "memory") return false;
  const db = await open();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(store, "readwrite", { durability: "strict" });
      const table = tx.objectStore(store);
      const req = table.get(draft.id);
      let changed = false;
      tx.oncomplete = () => resolve(changed);
      tx.onabort = () => reject(tx.error);
      req.onsuccess = () => {
        if ((req.result?.revision ?? 0) !== draft.revision) return;
        table.put({ release, revision: draft.revision + 1, edits: {}, cleared: true }, draft.id);
        changed = true;
      };
    });
  } finally {
    db.close();
  }
}
