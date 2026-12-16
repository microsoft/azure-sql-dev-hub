import type { GitHubGrant } from "./auth.ts";
export type Issue =
  | "invalid"
  | "expired"
  | "missing"
  | "denied"
  | "rate"
  | "network"
  | "cancel"
  | "provider"
  | "conflict"
  | "policy"
  | "access"
  | "account"
  | "stale"
  | "integrity"
  | "unconfirmed"
  | "pending"
  | "failed";
export class GitHubError extends Error {
  issue: Issue;
  status: number;
  requestId?: string;
  retrySeconds?: number;
  constructor(issue: Issue, status = 0, response?: Response) {
    super(issue);
    this.issue = issue;
    this.status = status;
    const id = response?.headers.get("x-github-request-id");
    if (id && /^[0-9A-F:]{8,90}$/i.test(id)) this.requestId = id;
    const delay = Number(response?.headers.get("retry-after"));
    if (delay > 0 && Number.isFinite(delay)) this.retrySeconds = Math.min(3600, Math.ceil(delay));
  }
}
export function requireThat(test: unknown, issue: Issue = "integrity"): asserts test {
  if (!test) throw new GitHubError(issue);
}
export function obj(value: unknown): Record<string, unknown> {
  requireThat(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}
export function list(value: unknown, limit = 100) {
  requireThat(Array.isArray(value) && value.length <= limit);
  return value.map(obj);
}
export function identifier(value: unknown) {
  requireThat(
    ((typeof value === "number" && Number.isSafeInteger(value)) || typeof value === "string") &&
      /^[1-9][0-9]{0,19}$/.test(String(value)),
  );
  return String(value);
}
export function sha(value: unknown) {
  requireThat(typeof value === "string" && /^[a-f0-9]{40}$/.test(value));
  return value;
}
export function login(value: unknown) {
  requireThat(typeof value === "string" && /^(?=.{1,39}$)[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(value));
  return value;
}
export function repoName(value: unknown) {
  requireThat(
    typeof value === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(value) &&
      !/^(?:gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,})/i.test(value) &&
      !value.includes("..") &&
      !value.endsWith(".") &&
      !/\.git$/i.test(value),
    "invalid",
  );
  return value;
}
export function branchName(value: unknown) {
  requireThat(
    typeof value === "string" &&
      value.length <= 180 &&
      value
        .split("/")
        .every(
          (s) =>
            /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(s) &&
            !s.includes("..") &&
            !s.endsWith(".") &&
            !s.endsWith(".lock"),
        ),
    "policy",
  );
  return value;
}
export const apiVersion = "2026-03-10";
export interface Owner {
  id: string;
  login: string;
}
export interface Installation {
  id: string;
  organization?: Owner;
  create: boolean;
  write: boolean;
  contents?: boolean;
  actions: boolean;
  actionsRead?: boolean;
  tasks: boolean;
  pullRequests: boolean;
  selection: "all" | "selected";
}
export interface Repo {
  id: string;
  owner: Owner;
  // An organization owns this repository when an operator is present.
  // Keep the authenticated human distinct from the repository namespace.
  operator?: Owner;
  name: string;
  branch: string;
}
export const operatorOf = (repo: Repo) => repo.operator || repo.owner;
export function selectedOwner(installation: Installation, repo: Repo) {
  return installation.organization
    ? !!repo.operator && sameOwner(installation.organization, repo.owner)
    : !repo.operator;
}
export const repoRoute = (repo: Repo) => "/repos/" + login(repo.owner.login) + "/" + repoName(repo.name);
export const repoUrl = (repo: Repo) =>
  "https://github.com/" + login(repo.owner.login) + "/" + repoName(repo.name);
export function sameOwner(a: Owner, b: Owner) {
  return a.id === b.id && a.login.toLowerCase() === b.login.toLowerCase();
}
function readAccount(input: unknown, organization: boolean): Owner {
  const raw = obj(input);
  requireThat(raw.type === (organization ? "Organization" : "User"), "account");
  return { id: identifier(raw.id), login: login(raw.login) };
}
export const readOwner = (input: unknown) => readAccount(input, false);
export function readRepo(
  raw: Record<string, unknown>,
  owner: Owner,
  name: string,
  expected?: string,
  operator?: Owner,
): Repo {
  const id = identifier(raw.id);
  const actual = readAccount(raw.owner, !!operator);
  if (operator)
    requireThat(
      identifier(operator.id) !== actual.id &&
        login(operator.login).toLowerCase() !== actual.login.toLowerCase(),
      "account",
    );
  requireThat(sameOwner(owner, actual) && (expected === undefined || id === expected), "account");
  requireThat(
    raw.private === true &&
      raw.visibility === "private" &&
      !raw.archived &&
      !raw.fork &&
      !raw.disabled &&
      repoName(raw.name).toLowerCase() === repoName(name).toLowerCase(),
    "policy",
  );
  return {
    id,
    owner: actual,
    ...(operator ? { operator } : {}),
    name: repoName(raw.name),
    branch: branchName(raw.default_branch),
  };
}

async function boundedJson(response: Response): Promise<unknown> {
  const stream = response.body?.getReader();
  if (!stream) return {};
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    size = 0;
  while (true) {
    const chunk = await stream.read();
    if (chunk.done) break;
    if ((size += chunk.value.length) > 8 * 1024 * 1024) {
      await stream.cancel();
      throw new GitHubError("integrity");
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  text += decoder.decode();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new GitHubError("provider");
  }
}

// The caller constructs every path. Never follow an API response link with an
// Authorization header. Non-idempotent requests are reconciled by the caller.
export class GitHub {
  #grant?: GitHubGrant;
  #send: typeof fetch;
  #stop = new AbortController();
  #timer?: ReturnType<typeof setTimeout>;
  readonly simulation: boolean;
  constructor(grant: GitHubGrant, send?: typeof fetch) {
    this.#grant = grant;
    this.#send = send || fetch;
    this.simulation = !!send;
    const ttl = Math.max(0, Math.min(grant.expiresAt - Date.now(), 1800000));
    this.#timer = setTimeout(() => this.disconnect(), ttl);
    this.#timer.unref?.();
  }
  disconnect() {
    this.#grant = undefined;
    this.#stop.abort();
    clearTimeout(this.#timer);
  }
  get expiresAt() {
    return this.#grant?.expiresAt || 0;
  }
  async request(
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    route: string,
    data?: unknown,
    signal?: AbortSignal,
    extra?: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    const grant = this.#grant;
    if (!grant || grant.expiresAt <= Date.now()) throw new GitHubError("expired");
    requireThat(
      /^\/(?:user|repos|agents|repositories)(?:\/|\?|$)/.test(route) &&
        !route.replace(/\/compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40}(?=\?|$)/, "/compare").includes("..") &&
        !/[\\#\s]/.test(route),
      "invalid",
    );
    const target = "https://api.github.com" + route;
    const signals = [this.#stop.signal, AbortSignal.timeout(30000)];
    if (signal) signals.push(signal);
    try {
      // Call unbound. Native browser fetch checks its receiver.
      const send = this.#send;
      const response = await send(target, {
        method,
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: {
          ...extra,
          Accept: "application/vnd.github+json",
          Authorization: "Bearer " + grant.token,
          "X-GitHub-Api-Version": apiVersion,
          ...(data === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        signal: AbortSignal.any(signals),
      });
      if (!response.ok) {
        const status = response.status;
        if (status === 401) this.disconnect();
        const issue =
          status === 401
            ? "expired"
            : status === 429 ||
                (status === 403 &&
                  (response.headers.has("retry-after") ||
                    response.headers.get("x-ratelimit-remaining") === "0"))
              ? "rate"
              : status === 403
                ? "denied"
                : status === 404
                  ? "missing"
                  : status === 409 || status === 422
                    ? "conflict"
                    : "provider";
        throw new GitHubError(issue, status, response);
      }
      const payload = await boundedJson(response);
      // Only these two read-only PR endpoints return a top-level array.
      // All mutation responses and individual pulls still require an object.
      if (
        method === "GET" &&
        /^\/repos\/[^/?]+\/[^/?]+\/pulls(?:\/[1-9][0-9]{0,9}\/reviews)?(?:\?[^/]*)?$/.test(route)
      ) {
        return { items: list(payload) };
      }
      if (/^\/repos\/[^/]+\/[^/]+\/actions\/runs\/[1-9][0-9]*\/approvals$/.test(route)) {
        return { reviews: list(payload) };
      }
      return obj(payload);
    } catch (error) {
      if (error instanceof GitHubError) throw error;
      throw new GitHubError(signal?.aborted || this.#stop.signal.aborted ? "cancel" : "network");
    }
  }
  get(path: string, signal?: AbortSignal) {
    return this.request("GET", path, undefined, signal);
  }
  post(path: string, body: unknown, signal?: AbortSignal) {
    return this.request("POST", path, body, signal);
  }
  async user() {
    return readOwner(await this.get("/user"));
  }
  async installation(owner: Owner, slug: string, organization?: string) {
    requireThat(/^[a-zA-Z0-9-]{1,100}$/.test(slug), "invalid");
    const team = organization === undefined ? undefined : login(organization).toLowerCase();
    for (let i = 1; i <= 5; i++) {
      const response = await this.get("/user/installations?per_page=100&page=" + i);
      const page = list(response.installations);
      const app = page.find(
        (item) =>
          // This endpoint is scoped to installations of the authenticated app.
          (item.app_slug === undefined || item.app_slug === slug) &&
          !item.suspended_at &&
          item.account &&
          (team
            ? obj(item.account).type === "Organization" &&
              readAccount(item.account, true).login.toLowerCase() === team
            : obj(item.account).type === "User" && sameOwner(readOwner(item.account), owner)),
      );
      if (app) {
        const p = obj(app.permissions);
        const visible = (key: string) => p[key] === "read" || p[key] === "write";
        requireThat(app.repository_selection === "all" || app.repository_selection === "selected");
        return {
          id: identifier(app.id),
          ...(team ? { organization: readAccount(app.account, true) } : {}),
          create: !team && p.administration === "write",
          contents: p.contents === "write",
          write: p.contents === "write" && p.workflows === "write",
          actions: p.actions === "write",
          actionsRead: visible("actions"),
          pullRequests: visible("pull_requests"),
          tasks: p.agent_tasks === "write",
          selection: app.repository_selection,
        } satisfies Installation;
      }
      if (page.length < 100) break;
    }
    return undefined;
  }
  async confirm(repo: Repo, installation: Installation, signal?: AbortSignal) {
    requireThat(installation.write, "access");
    return this.#confirmSelection(repo, installation, signal);
  }
  // Document-only commits cannot request verification or release authority.
  async confirmDocuments(repo: Repo, installation: Installation) {
    requireThat(installation.contents === true, "access");
    return this.#confirmSelection(repo, installation);
  }
  async #confirmSelection(repo: Repo, installation: Installation, signal?: AbortSignal) {
    requireThat(selectedOwner(installation, repo), "access");
    const raw = await this.get(repoRoute(repo), signal);
    const current = readRepo(raw, repo.owner, repo.name, repo.id, repo.operator);
    requireThat(repo.branch === current.branch && obj(raw.permissions).push === true, "policy");
    for (let page = 1; page <= 10; page++) {
      const response = await this.get(
        "/user/installations/" + identifier(installation.id) + "/repositories?per_page=100&page=" + page,
        signal,
      );
      const items = list(response.repositories);
      if (
        items.some(
          (r) =>
            identifier(r.id) === current.id &&
            r.private === true &&
            sameOwner(readAccount(r.owner, !!repo.operator), repo.owner),
        )
      )
        return current;
      if (items.length < 100) break;
    }
    throw new GitHubError("access");
  }
}
