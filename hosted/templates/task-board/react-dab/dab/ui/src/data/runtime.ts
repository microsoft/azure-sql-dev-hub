import { emptyTask, type Board, type Client, type Command, type Receipt, type Task } from "./board.ts";

export class BoardError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function deployed(http: typeof fetch = fetch, sleep = wait, now = Date.now): Client {
  async function get(path: string, onWake?: () => void) {
    const started = now();
    let backoff = 1000;
    let next: string | null = path;
    const result = [];
    for (let page = 0; next && page < 50;) {
      const remaining = 90000 - (now() - started);
      if (remaining <= 0) throw new BoardError("waking");
      let response: Response | undefined;
      try {
        response = await http(next, {
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(Math.min(15000, remaining)),
        });
      } catch (error) {
        if (!(error instanceof Error) || !["TimeoutError", "AbortError"].includes(error.name))
          throw new BoardError("offline");
      }
      if (response && [0, 401, 403].includes(response.status)) throw new BoardError("access");
      if (response && ![502, 503, 504].includes(response.status)) {
        if (!response.ok) {
          const failure = await response.json().catch(() => null);
          throw new BoardError(failure?.error?.code === "FREE_ALLOWANCE_EXHAUSTED" ? "allowance" : "read");
        }
        const data = await response.json();
        if (!Array.isArray(data.value)) throw new BoardError("read");
        result.push(...data.value);
        next = data.nextLink ?? null;
        if (next) {
          const target = new URL(next, location.origin);
          if (
            target.origin !== location.origin ||
            target.pathname !== path ||
            target.hash ||
            target.username ||
            target.password
          )
            throw new BoardError("read");
          next = target.pathname + target.search;
        }
        page++;
        continue;
      }
      onWake?.();
      await sleep(Math.min(backoff, Math.max(0, 90000 - (now() - started))));
      backoff = Math.min(backoff * 2, 10000);
    }
    if (next) throw new BoardError("limit");
    return result;
  }
  return {
    async read(onWake): Promise<Board> {
      const projects = await get("/api/projects", onWake);
      if (!projects.length) throw new BoardError("access");
      const [members, tasks] = await Promise.all([get("/api/members", onWake), get("/api/tasks", onWake)]);
      // A retained UI may read a newer additive view. Only send columns this
      // version understands. The command preserves omitted extension fields.
      const known = Object.keys(emptyTask(1));
      const visible = tasks.map((row) => Object.fromEntries(known.map((key) => [key, row[key]])) as Task);
      return { projects, members, tasks: visible };
    },
    async write(command: Command): Promise<Receipt> {
      // Never replay an uncertain POST automatically. The caller can resend
      // this exact command with its original request ID after a lost response.
      const response = await http("/api/task-commands", {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json", "X-Board-Command": "1" },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(30000),
      });
      if ([401, 403].includes(response.status)) throw new BoardError("access");
      if (!response.ok) throw new BoardError("unknown");
      const result = (await response.json()).value?.[0];
      if (!result?.code) throw new BoardError("unknown");
      return result;
    },
  };
}

export function describe(error: unknown) {
  const messages: Record<string, string> = {
    access: "Your sign-in expired or this account does not have access. Sign in with the app owner account.",
    waking: "The database is still waking. Try again in a moment.",
    read: "The board could not load its data. Check the API configuration.",
    offline: "The app could not reach the API. Check your connection.",
    allowance: "The free database allowance is used up. Review the database in Azure.",
    limit: "There are too many records for this test board.",
  };
  return (
    (error instanceof BoardError && messages[error.code]) ||
    "The app could not confirm the result. Refresh to check your data."
  );
}
