import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isMetric, type Metric } from "../../../packages/checks/events.ts";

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
}
type Route = "begin" | "exchange" | "metrics";
type Event = Metric | { action: "github_begin" | "github_exchange"; status: number; elapsedMs: number };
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

async function body(request: RequestData) {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 2048)) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || (size += value.length) > 2048) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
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
  let minute = 0,
    active = 0;
  const counts = { begin: 0, exchange: 0, metrics: 0 };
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
    if (route === "metrics" && !settings.metrics) return failed(404, "disabled");
    if (route !== "metrics" && (!/^[a-zA-Z0-9_.-]{10,80}$/.test(appId) || secret.length < 24))
      return failed(503, "configuration");
    const current = Math.floor(now() / 60000);
    if (current !== minute) {
      minute = current;
      counts.begin = counts.exchange = counts.metrics = 0;
    }
    if (++counts[route] > (route === "metrics" ? 6000 : 300) || active >= 32) return failed(429, "rate");
    const input = await body(req).catch(() => null);
    if (!input) return failed(400, "invalid");
    if (route === "metrics") {
      if (!isMetric(input) || input.build !== settings.build) return failed(400, "invalid");
      emit(input);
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
    active++;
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
      const data = await response.json();
      if (data?.error === "bad_verification_code") return failed(401, "expired");
      if (data?.error === "incorrect_client_credentials" || data?.error === "redirect_uri_mismatch")
        return failed(503, "configuration");
      if (
        typeof data?.access_token !== "string" ||
        !/^[a-zA-Z0-9_.-]{20,2048}$/.test(data.access_token) ||
        data.token_type !== "bearer" ||
        !Number.isInteger(data.expires_in) ||
        data.expires_in <= 60 ||
        data.expires_in > 28800
      )
        return failed(502, "provider");
      // Do not forward refresh_token, scopes, headers or provider messages.
      return result(200, { token: data.access_token, expiresIn: data.expires_in });
    } catch {
      return failed(502, "provider");
    } finally {
      active--;
    }
  }
  return async (route: Route, request: RequestData, log: (e: Event) => void = () => {}) => {
    const start = now();
    const emit = (event: Event) => {
      try {
        log(event);
      } catch {
        /* Do not interrupt a successful exchange. */
      }
    };
    const reply = await handle(route, request, emit).catch(() => failed(500, "internal"));
    if (route !== "metrics" && reply.status !== 429 && reply.status !== 403)
      emit({
        action: route === "begin" ? "github_begin" : "github_exchange",
        status: reply.status,
        elapsedMs: Math.max(0, now() - start),
      });
    return reply;
  };
}
