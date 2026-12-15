import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isMetric, productMetric, durationBucket, type Metric } from "../../../packages/checks/events.ts";

interface RequestData {
  method: string;
  headers: { get(name: string): string | null };
  body: {
    getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<unknown> };
  } | null;
}
export interface Settings {
  origin: string;
  appId: string;
  secret: string;
  build: string;
  metrics: boolean;
  pauseGitHub?: boolean;
}
type Route = "begin" | "exchange" | "metrics";
type Event =
  | Metric
  | {
      v: 1;
      action: "github_begin" | "github_exchange" | "metrics_rejected";
      status: number;
      cause: string;
      build: string;
      elapsedMs: number;
      count: number;
    };
const cache = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};
const result = (status: number, jsonBody?: Record<string, unknown>) => ({
  status,
  headers: cache,
  ...(jsonBody ? { jsonBody } : {}),
});
const failed = (status: number, error: string) => result(status, { error });
const digest = (data: string) => createHash("sha256").update(data).digest("base64url");
const nonce = /^[A-Za-z0-9_-]{43}$/;
const ttl = 10 * 60 * 1000;

async function body(request: Pick<RequestData, "headers" | "body">, limit = 2048) {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), 5000);
    });
    while (true) {
      const { done, value } = await Promise.race([reader.read(), timeout]);
      if (done) break;
      if (!value?.length || (size += value.length) > limit) throw new Error("size");
      chunks.push(value);
    }
  } catch {
    void reader.cancel().catch(() => {});
    return null;
  } finally {
    clearTimeout(timer);
  }
  const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

function signature(settings: Settings, stamp: string, random: string, challenge: string) {
  return createHmac("sha256", settings.secret)
    .update(["sql-app-github-v1", settings.origin, settings.appId, stamp, random, challenge].join("\n"))
    .digest("base64url");
}

// Stateless proof of the browser's PKCE challenge. No cookies or server-side token store.
// A GitHub code is single-use. Do not retry a failed exchange in the browser.
export function gateway(
  settings: Settings,
  requestGitHub: typeof fetch = fetch,
  now: () => number = Date.now,
) {
  // Bound each worker's in-flight calls and per-minute intake. Operators should
  // also apply distributed abuse controls at the edge before a public rollout.
  let minute = 0;
  const active = { auth: 0, metrics: 0 };
  const rejections = new Map<string, number>();
  const counts = { begin: 0, exchange: 0, metrics: 0 };
  const build = /^[a-zA-Z0-9._-]{1,48}$/.test(settings.build) ? settings.build : "unknown";
  const { origin, appId, secret } = settings;
  let trusted = false;
  try {
    const u = new URL(origin);
    trusted = u.origin === origin && u.protocol === "https:";
  } catch {
    /* disabled */
  }
  async function handle(route: Route, req: RequestData, emit: (event: Event) => void) {
    const site = req.headers.get("sec-fetch-site");
    if (req.method !== "POST") return failed(405, "method");
    if (!trusted || req.headers.get("origin") !== origin || (site !== null && site !== "same-origin"))
      return failed(403, "origin");
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return failed(415, "content");
    if (route !== "metrics" && settings.pauseGitHub) return failed(503, "paused");
    if (route === "metrics" && !settings.metrics) return failed(404, "disabled");
    if (route !== "metrics" && (!/^[a-zA-Z0-9_.-]{10,80}$/.test(appId) || secret.length < 24))
      return failed(503, "configuration");
    if (++counts[route] > (route === "metrics" ? 6000 : 300)) return failed(429, "rate");
    const input = await body(req).catch(() => null);
    if (!input) return failed(400, "invalid");
    if (route === "metrics") {
      if (!isMetric(input) || input.build !== settings.build) return failed(400, "invalid");
      emit(productMetric(input));
      return result(204);
    }
    if (route === "begin") {
      const { challenge, random } = input;
      if (
        Object.keys(input).length !== 2 ||
        typeof challenge !== "string" ||
        !nonce.test(challenge) ||
        typeof random !== "string" ||
        !nonce.test(random)
      )
        return failed(400, "invalid");
      const stamp = String(now());
      return result(200, { state: [stamp, random, signature(settings, stamp, random, challenge)].join(".") });
    }
    const { code, state, verifier } = input;
    if (
      Object.keys(input).length !== 3 ||
      typeof code !== "string" ||
      !/^[A-Za-z0-9_-]{10,256}$/.test(code) ||
      typeof state !== "string" ||
      typeof verifier !== "string" ||
      !nonce.test(verifier)
    )
      return failed(400, "invalid");
    const [stamp, random, mac, ...extra] = state.split(".");
    if (
      extra.length ||
      !/^\d{13}$/.test(stamp) ||
      !nonce.test(random) ||
      !nonce.test(mac) ||
      Number(stamp) > now() + 5000 ||
      now() - Number(stamp) > ttl ||
      !timingSafeEqual(Buffer.from(mac), Buffer.from(signature(settings, stamp, random, digest(verifier))))
    )
      return failed(403, "state");
    try {
      const response = await requestGitHub("https://github.com/login/oauth/access_token", {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "Azure-SQL-Developer-Hub",
        },
        body: new URLSearchParams({
          client_id: appId,
          client_secret: secret,
          redirect_uri: origin + "/github.html",
          code,
          code_verifier: verifier,
        }),
      });
      if (!response.ok) return response.status === 429 ? failed(429, "rate") : failed(502, "provider");
      const data = await body(response, 16384);
      if (data?.error === "bad_verification_code") return failed(401, "expired");
      if (data?.error === "incorrect_client_credentials" || data?.error === "redirect_uri_mismatch")
        return failed(503, "configuration");
      if (
        typeof data?.access_token !== "string" ||
        !/^[a-zA-Z0-9_.-]{20,2048}$/.test(data.access_token) ||
        data.token_type !== "bearer" ||
        typeof data.expires_in !== "number" ||
        !Number.isInteger(data.expires_in) ||
        data.expires_in <= 60 ||
        data.expires_in > 28800
      )
        return failed(502, "provider");
      // Do not forward refresh_token, scopes, headers or provider messages.
      return result(200, { token: data.access_token, expiresIn: data.expires_in });
    } catch {
      return failed(502, "provider");
    }
  }
  return async (route: Route, request: RequestData, log: (e: Event) => void = () => {}) => {
    const start = now();
    const current = Math.floor(start / 60000);
    if (current !== minute) {
      minute = current;
      counts.begin = counts.exchange = counts.metrics = 0;
      rejections.clear();
    }
    const emit = (event: Event) => {
      try {
        log(event);
      } catch {
        /* Do not interrupt a successful exchange. */
      }
    };
    // Reserve synchronously, before even the first body chunk. Metrics have a
    // separate pool so they cannot consume sign-in capacity.
    const pool = route === "metrics" ? "metrics" : "auth";
    const reply =
      active[pool] >= (pool === "auth" ? 32 : 8)
        ? failed(429, "rate")
        : await (async () => {
            active[pool]++;
            try {
              return await handle(route, request, emit);
            } catch {
              return failed(500, "internal");
            } finally {
              active[pool]--;
            }
          })();
    if (route === "metrics" && (reply.status === 204 || !settings.metrics)) return reply;
    // Only internal error categories produced above, never caller or provider
    // values. Bound noisy rejection logging to a few records per worker minute.
    const cause = reply.status < 400 ? "none" : String(reply.jsonBody?.error || "internal");
    const noisy =
      reply.status === 403 ||
      reply.status === 429 ||
      route === "metrics" ||
      cause === "paused" ||
      cause === "configuration" ||
      cause === "content" ||
      cause === "method";
    let count = 1;
    if (noisy) {
      const key = route + "/" + cause;
      count = (rejections.get(key) || 0) + 1;
      rejections.set(key, count);
    }
    if (!noisy || [1, 10, 100, 1000, 10000].includes(count))
      emit({
        v: 1,
        action:
          route === "begin" ? "github_begin" : route === "exchange" ? "github_exchange" : "metrics_rejected",
        status: reply.status,
        cause,
        build,
        count,
        elapsedMs: durationBucket(Math.max(0, now() - start)),
      });
    return reply;
  };
}
