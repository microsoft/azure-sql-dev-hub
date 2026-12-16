import { durationBucket, isMetric, type Metric } from "../../packages/checks/events.ts";
import { entra, type Delivery } from "./entra.ts";
import type { BrowserContext } from "@playwright/test";
import { staticSite } from "./site.ts";
import { randomBytes, createHash } from "node:crypto";
import { gateway } from "../../services/auth/src/gateway.ts";
import { gitHubRoute } from "../github-route.ts";

export const web = "https://studio.example.org";
const preview = "https://preview.example.net";
const appId = "Iv23TrialExample";

// Only the isolated release test supplies the local directory that accepts writes.
export async function interceptSite(
  context: BrowserContext,
  root: string,
  send: typeof fetch,
  pauseAgent = false,
  delivery?: Delivery,
) {
  const failures: string[] = [];
  const token = randomBytes(32).toString("base64url");
  const code = randomBytes(24).toString("base64url");
  const secret = randomBytes(32).toString("hex");
  const identity = entra(web, failures, delivery);

  const events: object[] = [];
  const sent: Metric[] = [];
  let challenge = "",
    exchanges = 0,
    metrics = 0;
  const handler = gateway(
    { origin: web, appId, secret, metrics: true, build: "test-stage" },
    async (_, init) => {
      const form = init?.body as URLSearchParams;
      if (
        form.get("client_secret") !== secret ||
        form.get("code") !== code ||
        form.get("redirect_uri") !== web + "/github.html" ||
        createHash("sha256")
          .update(form.get("code_verifier") || "")
          .digest("base64url") !== challenge
      )
        return Response.json({ error: "bad_verification_code" });
      exchanges++;
      return Response.json({
        access_token: token,
        token_type: "bearer",
        expires_in: 28800,
        refresh_token: "excluded-refresh",
      });
    },
  );
  await context.route("**/*", async (route) => {
    const r = route.request(),
      url = new URL(r.url());
    // WebKit also routes the sandbox’s in-memory bundle through Playwright.
    if (url.protocol === "blob:" && url.pathname.startsWith("null/")) return route.continue();
    if (identity.handles(url)) return identity.respond(route);
    const headers = await r.allHeaders();
    const reject = (why: string) => {
      failures.push(why);
      return route.abort();
    };
    if (url.origin === "https://api.github.com") return gitHubRoute(route, web, token, send, reject);
    if (headers.authorization || r.url().includes(token) || r.url().includes(secret))
      return reject("unexpected credential");
    if (url.origin === "https://github.com" && url.pathname === "/login/oauth/authorize") {
      challenge = url.searchParams.get("code_challenge") || "";
      if (url.searchParams.get("client_id") !== appId || !challenge || headers.referer)
        return reject("bad OAuth");
      const to = web + "/github.html?state=" + url.searchParams.get("state") + "&code=" + code;
      return route.fulfill({
        contentType: "text/html",
        body: "<script>location.replace(" + JSON.stringify(to) + ")</script>",
      });
    }
    if (url.origin === web && url.pathname.startsWith("/api/")) {
      const api =
        url.pathname === "/api/metrics" ? "metrics" : url.pathname.endsWith("/begin") ? "begin" : "exchange";
      if (api === "metrics") {
        metrics++;
        const event = r.postDataJSON();
        if (
          headers.referer ||
          headers.authorization ||
          headers.cookie ||
          !isMetric(event) ||
          durationBucket(event.durationMs) !== event.durationMs
        )
          return reject("unsafe metrics");
        sent.push(event);
      }
      const result = await handler(
        api,
        new Request(r.url(), { headers, method: r.method(), body: r.postData() }),
        (event) => events.push(event),
      );
      return route.fulfill({
        status: result.status,
        headers: result.headers,
        ...(result.jsonBody ? { json: result.jsonBody } : {}),
      });
    }
    return staticSite(route, root, web, preview, reject, pauseAgent);
  });

  return {
    failures,
    secret,
    code,
    token,
    identity,
    events,
    sent,
    get exchanges() {
      return exchanges;
    },
    get metrics() {
      return metrics;
    },
  };
}
