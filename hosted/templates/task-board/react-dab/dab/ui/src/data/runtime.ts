import {
  emptyTask,
  validStoredTask,
  type Board,
  type Client,
  type Command,
  type Entry,
  type Receipt,
  type Task,
} from "./board.ts";

export class BoardError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const positive = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const timeout = (e: unknown) => e instanceof Error && ["TimeoutError", "AbortError"].includes(e.name);
const redirects = [0, 301, 302, 303, 307, 308, 401, 403];

async function json(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new BoardError("read");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "",
    bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((bytes += value.byteLength) > limit) throw new BoardError("limit");
      raw += decoder.decode(value, { stream: true });
    }
    const data = JSON.parse(raw + decoder.decode());
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new BoardError("read");
    return data;
  } catch (e) {
    void reader.cancel().catch(() => {});
    if (e instanceof BoardError || timeout(e)) throw e;
    throw new BoardError("read");
  }
}

async function check(response: Response) {
  if (redirects.includes(response.status)) {
    void response.body?.cancel().catch(() => {});
    throw new BoardError("access");
  }
  if (response.ok) return;
  const failure = await json(response, 16384).catch(() => null);
  if (failure?.error?.code === "FREE_ALLOWANCE_EXHAUSTED") throw new BoardError("allowance");
  if (response.status === 429) throw new BoardError("rate");
  if (![502, 503, 504].includes(response.status)) throw new BoardError("read");
}

function continuation(path: string, value: unknown, seen: Set<string>) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string" || value.length > 4096 || /[\s\\#]/.test(value)) throw new BoardError("read");
  try {
    const origin = globalThis.location?.origin ?? "https://board.invalid";
    const target = new URL(value, origin + path);
    if (
      target.origin !== origin ||
      target.pathname !== path ||
      target.username ||
      target.password ||
      !target.search ||
      seen.has(target.search)
    )
      throw new BoardError("read");
    seen.add(target.search);
    return path + target.search;
  } catch {
    throw new BoardError("read");
  }
}

function entries(rows: Record<string, unknown>[]): Entry[] {
  return rows.map((row) => {
    if (!positive(row.id) || typeof row.name !== "string" || !row.name) throw new BoardError("read");
    return { id: row.id as number, name: row.name };
  });
}

export function deployed(http: typeof fetch = fetch, sleep = wait, now = () => performance.now()): Client {
  // One deadline covers all requests, body reads, pages and backoff. Read in
  // order so a failure cannot leave another endpoint retrying in the background.
  async function get(path: string, deadline: number, onWake?: () => void) {
    let backoff = 1000,
      next = path;
    const rows: Record<string, unknown>[] = [];
    const seen = new Set<string>(),
      ids = new Set<unknown>();
    for (let page = 0; next && page < 50;) {
      const remaining = Math.ceil(deadline - now());
      if (remaining <= 0) throw new BoardError("waking");
      let retryAfter = 0;
      try {
        const response = await http(next, {
          cache: "no-store",
          credentials: "same-origin",
          redirect: "manual",
          signal: AbortSignal.timeout(Math.min(15000, remaining)),
        });
        await check(response);
        if (response.ok) {
          const data = await json(response, 1024 * 1024);
          if (!Array.isArray(data.value)) throw new BoardError("read");
          if (data.value.length > 100) throw new BoardError("limit");
          if (now() >= deadline) throw new BoardError("waking");
          for (const row of data.value) {
            if (!row || !positive(row.id) || ids.has(row.id)) throw new BoardError("read");
            ids.add(row.id);
            rows.push(row);
          }
          next = continuation(path, data.nextLink, seen);
          page++;
          continue;
        }
        const retry = response.headers.get("Retry-After");
        if (retry) retryAfter = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      } catch (e) {
        if (e instanceof BoardError) throw e;
        if (!timeout(e)) throw new BoardError("offline");
      }
      onWake?.();
      const left = deadline - now();
      if (left <= 0 || retryAfter > left) throw new BoardError("waking");
      await sleep(Math.min(left, Math.max(backoff, retryAfter || 0)));
      backoff = Math.min(backoff * 2, 10000);
    }
    if (next) throw new BoardError("limit");
    return rows;
  }

  return {
    async read(onWake): Promise<Board> {
      const deadline = now() + 90000;
      const slow = onWake && setTimeout(onWake, 1500);
      try {
        const projects = entries(await get("/api/projects", deadline, onWake));
        if (!projects.length) throw new BoardError("access");
        const members = entries(await get("/api/members", deadline, onWake));
        const rows = await get("/api/tasks", deadline, onWake);
        // A retained UI may read a newer additive view. Only send columns this
        // version understands. The command preserves omitted extension fields.
        const known = Object.keys(emptyTask(1));
        const board: Board = { projects, members, tasks: [] };
        for (const row of rows) {
          const task = Object.fromEntries(known.map((key) => [key, row[key]])) as Task;
          if (!positive(task.version) || !validStoredTask(task, board)) throw new BoardError("read");
          board.tasks.push(task);
        }
        return board;
      } finally {
        clearTimeout(slow);
      }
    },
    async write(command: Command): Promise<Receipt> {
      // A missing receipt leaves the outcome unknown. Only the caller can
      // resend this exact command after an explicit user decision.
      try {
        const response = await http("/api/task-commands", {
          method: "POST",
          redirect: "manual",
          cache: "no-store",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-Board-Command": "1" },
          body: JSON.stringify(command),
          signal: AbortSignal.timeout(30000),
        });
        await check(response);
        if (!response.ok) throw new BoardError("unknown");
        const rows = (await json(response, 16384)).value;
        const item = Array.isArray(rows) && rows.length === 1 && rows[0];
        if (!item || typeof item.code !== "string") throw new BoardError("unknown");
        const { code, id, version } = item;
        if (code === "applied" && positive(id) && positive(version)) return { code, id, version };
        if (
          code === "access_denied" ||
          code === "version_conflict" ||
          code === "request_id_conflict" ||
          code === "invalid_request"
        )
          return { code, id: null, version: null };
        throw new BoardError("unknown");
      } catch (e) {
        if (e instanceof BoardError && ["access", "allowance", "rate"].includes(e.code)) throw e;
        throw new BoardError("unknown");
      }
    },
  };
}

export function describe(error: unknown) {
  const messages: Record<string, string> = {
    access: "Your sign-in expired or this account does not have access. Sign in with the app owner account.",
    waking:
      "The board is still unavailable. The database may be waking up. Try again in a moment or check the app and database in Azure.",
    read: "The board could not load its data. Check the API configuration.",
    offline: "The app could not reach the API. Check your connection.",
    allowance:
      "The free database allowance is used up. Review the database in Azure. No billing change was made.",
    rate: "The service is limiting requests. Wait before trying again.",
    limit: "There are too many records for this test board.",
  };
  return (
    (error instanceof BoardError && messages[error.code]) ||
    "The app could not confirm the result. Refresh to check your data."
  );
}
