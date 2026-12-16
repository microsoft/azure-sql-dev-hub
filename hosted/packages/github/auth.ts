// GitHub App user authorization. All random material is generated in the trusted
// page. No GitHub access or refresh token is written to browser storage.
export interface GitHubGrant {
  token: string;
  expiresAt: number;
}
export type Intent = "publish" | "agent" | "brief";
export type AuthIssue =
  | "configuration"
  | "paused"
  | "popup"
  | "cancel"
  | "denied"
  | "storage"
  | "state"
  | "network"
  | "expired"
  | "rate";
export class AuthError extends Error {
  issue: AuthIssue;
  constructor(issue: AuthIssue) {
    super(issue);
    this.issue = issue;
  }
}

interface Attempt {
  state: string;
  verifier: string;
  time: number;
  draft: string;
  intent: Intent;
}
interface Callback {
  state: string;
  code: string | null;
}
const key = "sql-app.github.continue";
const validState = /^\d{13}\.[a-zA-Z0-9_-]{43}\.[a-zA-Z0-9_-]{43}$/;
const validDraft = /^(task-board|[a-f0-9-]{36})$/;
const lifespan = 600000;
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

async function send(path: string, body: object, signal?: AbortSignal) {
  try {
    const response = await fetch("/api/auth/github/" + path, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      if (response.status === 429) throw new AuthError("rate");
      if (response.status === 401) throw new AuthError("expired");
      if (response.status === 403) throw new AuthError("state");
      if (response.status === 503) {
        const payload = await response.json().catch(() => undefined);
        throw new AuthError(payload?.error === "paused" ? "paused" : "configuration");
      }
      throw new AuthError("network");
    }
    return await response.json();
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(signal?.aborted ? "cancel" : "network");
  }
}

export async function authorization(clientId: string, draft: string, intent: Intent, signal?: AbortSignal) {
  if (!/^[A-Za-z0-9_.-]{10,80}$/.test(clientId) || !validDraft.test(draft))
    throw new AuthError("configuration");
  const verifier = random();
  const challenge = encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
  const id = random();
  const { state } = await send("begin", { random: id, challenge }, signal);
  if (!validState.test(state) || state.split(".")[1] !== id) throw new AuthError("state");
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: location.origin + "/github.html",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    allow_signup: "true",
  });
  return {
    attempt: { state, verifier, time: Date.now(), draft, intent },
    url: "https://github.com/login/oauth/authorize?" + params,
  };
}

async function exchange(
  attempt: Attempt,
  { state, code }: Callback,
  signal?: AbortSignal,
): Promise<GitHubGrant> {
  if (
    !validState.test(state) ||
    attempt.state !== state ||
    Date.now() - attempt.time > lifespan ||
    attempt.time > Date.now() + 5000
  )
    throw new AuthError("state");
  if (!code) throw new AuthError("denied");
  if (!/^[a-zA-Z0-9_-]{10,256}$/.test(code)) throw new AuthError("state");
  const { token, expiresIn } = await send("exchange", { code, state, verifier: attempt.verifier }, signal);
  if (
    typeof token !== "string" ||
    token.length < 20 ||
    !Number.isSafeInteger(expiresIn) ||
    expiresIn <= 60 ||
    expiresIn > 28800
  )
    throw new AuthError("expired");
  // Stop using the credential well before provider expiry, and at most 30 minutes later.
  return { token, expiresAt: Date.now() + Math.min(1800, expiresIn - 60) * 1000 };
}

export async function connect(
  clientId: string,
  draft: string,
  intent: Intent,
  method: "popup" | "redirect",
  signal: AbortSignal,
  beforeStart?: () => Promise<void>,
): Promise<GitHubGrant> {
  if (method === "redirect") {
    await beforeStart?.();
    const { attempt, url } = await authorization(clientId, draft, intent, signal);
    try {
      sessionStorage.setItem(key, JSON.stringify(attempt));
    } catch {
      throw new AuthError("storage");
    }
    location.assign(url);
    return new Promise<never>(() => {});
  }
  if (typeof BroadcastChannel === "undefined") throw new AuthError("popup");
  const popup = window.open("about:blank", "_blank", "popup,width=580,height=780");
  if (!popup) throw new AuthError("popup");
  popup.opener = null;
  let channel: BroadcastChannel | undefined;
  try {
    await beforeStart?.();
    const { attempt, url } = await authorization(clientId, draft, intent, signal);
    if (signal.aborted || popup.closed) throw new AuthError("cancel");
    const inbox = new BroadcastChannel("github." + attempt.state);
    channel = inbox;
    const reply = await new Promise<Callback>((resolve, reject) => {
      const clear = () => {
        window.clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        inbox.onmessage = null;
      };
      const cancel = () => {
        clear();
        reject(new AuthError("cancel"));
      };
      const timer = window.setTimeout(() => {
        clear();
        reject(new AuthError("expired"));
      }, lifespan);
      signal.addEventListener("abort", cancel, { once: true });
      inbox.onmessage = (e) => {
        if (e.origin !== location.origin || e.data?.state !== attempt.state) return;
        clear();
        inbox.postMessage({ received: true });
        resolve(e.data);
      };
      popup.location.replace(url);
    });
    return await exchange(attempt, reply, signal);
  } finally {
    channel?.close();
    try {
      popup.close();
    } catch {
      /* GitHub may have severed the window relationship. */
    }
  }
}

export type ReturnFlow =
  | { mode: "popup" }
  | { mode: "redirect"; intent: Intent; complete: () => Promise<GitHubGrant> }
  | { mode: "problem" };

export function captureGitHub(): ReturnFlow | undefined {
  if (location.pathname !== "/github.html") return;
  const query = new URL(location.href).searchParams;
  history.replaceState(null, "", "/");
  const state = query.get("state") || "";
  if (query.getAll("state").length !== 1 || !validState.test(state) || query.getAll("code").length > 1) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* unavailable */
    }
    return { mode: "problem" };
  }
  const data = { state, code: query.has("error") ? null : query.get("code") };
  let attempt: Attempt | undefined;
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) {
      sessionStorage.removeItem(key);
      attempt = JSON.parse(saved);
    }
  } catch {
    /* A popup still works when session storage is unavailable. */
  }
  if (attempt) {
    if (
      attempt.state !== state ||
      !validDraft.test(attempt.draft) ||
      !Number.isSafeInteger(attempt.time) ||
      !["publish", "agent", "brief"].includes(attempt.intent) ||
      (attempt.intent === "brief" && attempt.draft === "task-board") ||
      !/^[a-zA-Z0-9_-]{43}$/.test(attempt.verifier)
    )
      return { mode: "problem" };
    if (attempt.intent === "brief") history.replaceState(null, "", "/?intent=brief&draft=" + attempt.draft);
    else if (attempt.draft !== "task-board") history.replaceState(null, "", "/?draft=" + attempt.draft);
    const pending = attempt;
    let used = false;
    return {
      mode: "redirect",
      intent: pending.intent,
      complete: () => {
        if (used) return Promise.reject(new AuthError("state"));
        used = true;
        return exchange(pending, data);
      },
    };
  }
  if (typeof BroadcastChannel === "undefined") return { mode: "problem" };
  const channel = new BroadcastChannel("github." + state);
  channel.onmessage = (event) => {
    if (event.origin === location.origin && event.data?.received === true) {
      channel.close();
      window.close();
    }
  };
  channel.postMessage(data);
  window.setTimeout(() => channel.close(), 10000);
  return { mode: "popup" };
}
