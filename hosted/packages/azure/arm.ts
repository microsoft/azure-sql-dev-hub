export const management = "https://management.azure.com";
export const versions = {
  subscriptions: "2022-12-01",
  resources: "2021-04-01",
  deployments: "2025-04-01",
  authorization: "2022-04-01",
  identity: "2023-01-31",
  sql: "2023-08-01",
  builder: "2026-09-01-preview",
} as const;
export type Service = keyof typeof versions;
export type Data = Record<string, unknown>;
export type AzureIssue =
  | "popup"
  | "account"
  | "missing"
  | "denied"
  | "expired"
  | "conflict"
  | "network"
  | "rate"
  | "provider"
  | "invalid"
  | "cancel"
  | "timeout"
  | "pending"
  | "subscription"
  | "registration"
  | "location"
  | "permissions"
  | "roles"
  | "appQuota"
  | "databaseQuota"
  | "sku"
  | "inventory"
  | "name"
  | "approval"
  | "consent"
  | "binding"
  | "changed"
  | "stale"
  | "ownership"
  | "activation"
  | "authentication"
  | "identity"
  | "configuration"
  | "sql"
  | "upload"
  | "admission"
  | "anonymous"
  | "retention"
  | "probe"
  | "history"
  | "operation"
  | "cleanup";
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export class AzureError extends Error {
  issue: AzureIssue;
  status: number;
  requestId?: string;
  retrySeconds?: number;
  constructor(issue: AzureIssue, response?: Response) {
    super(issue);
    this.issue = issue;
    this.status = response?.status || 0;
    const id = response?.headers.get("x-ms-request-id");
    if (id && guid.test(id)) this.requestId = id;
    if (response?.headers.has("retry-after")) this.retrySeconds = retrySeconds(response);
  }
}

export function ensure(test: unknown, code: AzureIssue = "invalid"): asserts test {
  if (!test) throw new AzureError(code);
}
export function uuid(input: unknown) {
  ensure(typeof input === "string" && guid.test(input) && /[1-9a-f]/i.test(input));
  return input.toLowerCase();
}
export function record(value: unknown, code: AzureIssue = "invalid") {
  ensure(value && typeof value === "object" && !Array.isArray(value), code);
  return value as Data;
}
export function rows(value: unknown, limit = 1000) {
  ensure(Array.isArray(value) && value.length <= limit);
  return value.map((x) => record(x));
}
export function equalId(actual: unknown, expected: string) {
  return typeof actual === "string" && actual.toLowerCase() === expected.toLowerCase();
}
export function checkedResource(resource: Data, path: string) {
  ensure(equalId(resource.id, path), "ownership");
  return record(resource.properties);
}
export function retrySeconds(response: Response) {
  const h = response.headers.get("retry-after");
  if (!h) return 3;
  const seconds = /^\d+$/.test(h) ? Number(h) : Math.ceil((Date.parse(h) - Date.now()) / 1000);
  return Number.isSafeInteger(seconds) ? Math.max(1, Math.min(seconds, 86400)) : 3;
}

function statusCode(response: Response): AzureIssue {
  switch (response.status) {
    case 401:
      return "expired";
    case 403:
      return "denied";
    case 404:
      return "missing";
    case 409:
    case 412:
      return "conflict";
    case 429:
      return "rate";
    default:
      return "provider";
  }
}

// Do not surface arbitrary provider response text or echo exception details.
// These can contain user input, resource IDs, URLs or credential material.
async function body(response: Response): Promise<Data> {
  const reader = response.body?.getReader();
  if (!reader) return {};
  let size = 0;
  let content = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if ((size += part.value.length) > 8 * 1024 * 1024) {
        await reader.cancel();
        throw new AzureError("inventory");
      }
      content += decoder.decode(part.value, { stream: true });
    }
    content += decoder.decode();
    return content.trim() ? record(JSON.parse(content)) : {};
  } catch (e) {
    if (e instanceof AzureError) throw e;
    throw new AzureError("provider", response);
  }
}

export type Grant = { token: string; expiresAt: number };
export type Credentials = () => Promise<Grant>;
export type Transport = {
  send?: typeof fetch;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
};
export interface Reply {
  data: Data;
  response: Response;
}
export type Method = "GET" | "PUT" | "DELETE" | "POST" | "PATCH";

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resolve();
    }, ms);
    function aborted() {
      clearTimeout(timer);
      reject(new AzureError("cancel"));
    }
    signal.addEventListener("abort", aborted, { once: true });
  });
}
function endpoint(path: string, service: Service) {
  ensure(/^\/subscriptions(?:\/|$)/.test(path) && !/[?#\\\s%]/.test(path) && !path.includes("//"));
  const target = new URL(management + path);
  ensure(target.origin === management && target.pathname === path);
  target.searchParams.set("api-version", versions[service]);
  return target;
}
function continuation(link: unknown, path: string, service: Service, poll = false) {
  ensure(typeof link === "string" && link.startsWith(management + "/") && link.length < 4096);
  const u = new URL(link);
  ensure(link.split("?")[0] === management + u.pathname);
  ensure(u.origin === management && !u.username && !u.password && !u.hash);
  const params = u.searchParams;
  ensure(params.getAll("api-version").length === 1 && params.get("api-version") === versions[service]);
  if (poll) {
    ensure(
      u.pathname.toLowerCase().startsWith(path.toLowerCase()) &&
        /^[a-z0-9_.-]{1,128}$/i.test(u.pathname.slice(path.length)),
    );
  } else {
    ensure(
      equalId(u.pathname, path) &&
        Array.from(params.keys()).every((k) => /^(?:api-version|\$?skiptoken|continuationtoken)$/i.test(k)),
    );
  }
  return u;
}

// Every general purpose call targets public Azure ARM. Only the trusted
// release runner can use the additional exact service origin for ZIP transfer.
export class Arm {
  #grant?: Credentials;
  #stop = new AbortController();
  #send: typeof fetch;
  #wait: NonNullable<Transport["wait"]>;
  #uploadOrigin?: string;
  constructor(get: Credentials, transport: Transport = {}, uploadOrigin?: string) {
    this.#grant = get;
    this.#send = transport.send || fetch;
    this.#wait = transport.wait || delay;
    if (uploadOrigin !== undefined) {
      const u = new URL(uploadOrigin);
      ensure(u.protocol === "https:" && !u.port && u.origin === uploadOrigin, "binding");
      this.#uploadOrigin = uploadOrigin;
    }
  }
  close() {
    this.#stop.abort();
    this.#grant = undefined;
  }
  async wait(seconds: number, remaining = 120) {
    ensure(Number.isFinite(seconds) && seconds >= 0 && seconds <= remaining, "timeout");
    ensure(!this.#stop.signal.aborted, "cancel");
    await this.#wait(seconds * 1000, this.#stop.signal);
  }
  async #call(
    method: Method,
    url: URL,
    data?: unknown,
    conditions?: Record<string, string>,
    binary = false,
  ): Promise<Reply> {
    ensure(this.#grant, "expired");
    const send = this.#send;
    const grant = await this.#grant();
    ensure(grant.token && grant.expiresAt > Date.now() + 5000, "expired");
    const headers = new Headers({
      Accept: "application/json",
      Authorization: "Bearer " + grant.token,
      "x-ms-client-request-id": crypto.randomUUID(),
    });
    if (conditions)
      for (const [name, value] of Object.entries(conditions)) {
        ensure(/^(?:If-Match|If-None-Match)$/.test(name) && value.length < 256 && /^[ -~]+$/.test(value));
        headers.set(name, value);
      }
    const options: RequestInit = {
      method,
      headers,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([this.#stop.signal, AbortSignal.timeout(binary ? 120000 : 45000)]),
    };
    if (binary) {
      ensure(data instanceof Uint8Array && data.length >= 1 && data.length <= 6 * 1024 * 1024, "upload");
      headers.set("Content-Type", "application/zip");
      headers.set("Content-Length", String(data.length));
      options.body = new Uint8Array(data);
    } else if (data !== undefined) {
      headers.set("Content-Type", "application/json");
      options.body = JSON.stringify(data);
    }
    try {
      const response = await send(url.href, options);
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new AzureError(statusCode(response), response);
      }
      const data = await body(response);
      return { data, response };
    } catch (e) {
      if (e instanceof AzureError) throw e;
      throw new AzureError(
        this.#stop.signal.aborted ? "cancel" : options.signal?.aborted ? "timeout" : "network",
      );
    }
  }
  request(
    method: Method,
    path: string,
    service: Service,
    data?: unknown,
    conditions?: Record<string, string>,
  ) {
    return this.#call(method, endpoint(path, service), data, conditions);
  }
  async get(path: string, service: Service) {
    return (await this.request("GET", path, service)).data;
  }
  async find(path: string, service: Service) {
    try {
      return await this.get(path, service);
    } catch (e) {
      if (e instanceof AzureError && e.issue === "missing") return;
      throw e;
    }
  }
  async list(path: string, service: Service, limit = 1000) {
    let target = endpoint(path, service);
    const values: Data[] = [];
    const visited = new Set<string>();
    for (let i = 0; i < 20; i++) {
      ensure(!visited.has(target.href), "inventory");
      visited.add(target.href);
      const { data } = await this.#call("GET", target);
      values.push(...rows(data.value));
      ensure(values.length <= limit, "inventory");
      if (data.nextLink == null || data.nextLink === "") return values;
      target = continuation(data.nextLink, path, service);
    }
    throw new AzureError("inventory");
  }

  // Template validation and what-if use the Location polling convention.
  // Keep those results on the same subscription and resource provider.
  async templateResult(initial: Reply, subscription: string) {
    if (initial.response.status !== 202) return initial.data;
    const link = initial.response.headers.get("Location");
    ensure(link && link.startsWith(management + "/") && link.length < 4096, "operation");
    const url = new URL(link);
    const path = "/subscriptions/" + uuid(subscription) + "/";
    ensure(
      url.origin === management &&
        link.split("?")[0] === management + url.pathname &&
        url.pathname.toLowerCase().startsWith(path) &&
        /^(?:resourceGroups\/[a-z0-9-]+\/)?providers\/Microsoft\.Resources\/(?:locations\/[a-z0-9]+\/)?(?:deployments\/[a-z0-9-]+\/)?[a-z]*operation(?:results|statuses|s)\/[a-z0-9-]+$/i.test(
          url.pathname.slice(path.length),
        ) &&
        url.searchParams.get("api-version") === versions.deployments &&
        !url.hash,
      "operation",
    );
    let reply = initial;
    for (let i = 0; i < 75; i++) {
      await this.wait(retrySeconds(reply.response));
      reply = await this.#call("GET", url);
      if (reply.response.status !== 202) return reply.data;
    }
    throw new AzureError("timeout");
  }
  async poll(initial: Reply, prefix: string, service: Service, seconds = 1500) {
    const target = continuation(initial.response.headers.get("Azure-AsyncOperation"), prefix, service, true);
    let pause = retrySeconds(initial.response);
    const deadline = Date.now() + seconds * 1000;
    for (let i = 0; i < 500; i++) {
      await this.wait(pause, (deadline - Date.now()) / 1000);
      let next: Reply;
      try {
        next = await this.#call("GET", target);
      } catch (e) {
        if (e instanceof AzureError && (e.issue === "rate" || e.status === 503 || e.issue === "network")) {
          pause = e.retrySeconds || Math.min(Math.max(pause * 2, 5), 30);
          continue;
        }
        throw e;
      }
      const { data, response } = next;
      const status = String(data.status).toLowerCase();
      if (status === "succeeded") return data;
      if (!["accepted", "queued", "pending", "running", "inprogress"].includes(status))
        throw new AzureError("operation", response);
      pause = retrySeconds(response);
    }
    throw new AzureError("timeout");
  }
  upload(location: unknown, archive: Uint8Array) {
    ensure(
      this.#uploadOrigin &&
        typeof location === "string" &&
        location.startsWith(this.#uploadOrigin + "/") &&
        location.length <= 4096,
      "upload",
    );
    const url = new URL(location);
    ensure(
      url.origin === this.#uploadOrigin &&
        !url.hash &&
        !url.username &&
        !url.password &&
        url.pathname !== "/",
      "upload",
    );
    return this.#call("PUT", url, archive, undefined, true);
  }
}
