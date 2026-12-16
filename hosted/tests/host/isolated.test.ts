// Bundle outside the checkout so the worker cannot fall back to the root install.
// Every browser request is intercepted. Only two API routes reach the real
// loopback Functions process. A refusal never needs a redeemable OAuth code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { chromium, firefox, webkit, expect } from "@playwright/test";
import { temp } from "../temp.ts";
import { exerciseWorker, trialSettings } from "./worker.ts";
import { packageHost } from "../../scripts/platform/package.ts";
import { verifyHost } from "../../scripts/platform/inventory.ts";
import { isMetric } from "../../packages/checks/events.ts";

const web = trialSettings.WORKSPACE_ORIGIN;
const preview = "https://preview.example.net";
const types: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
};

test(
  "the packaged sites reach their isolated API in three browsers without a provider",
  { timeout: 160000 },
  async (t) => {
    const { root, dispose } = temp();
    try {
      const bundle = await packageHost(
        {
          ...trialSettings,
          PREVIEW_ORIGIN: preview,
          HUB_URL: "https://hub.example.com/",
          GITHUB_APP_SLUG: "sql-workspace-example",
        },
        root,
      );
      verifyHost(bundle.root, bundle.checksum);
      const json = (file: string) => JSON.parse(readFileSync(join(bundle.root, file), "utf8"));
      const manifest = json("manifest.json");
      assert.deepEqual(manifest.api, trialSettings);
      assert.equal(manifest.needsGitHubSecret, true);
      const files = new Set(manifest.files.map((f: { path: string }) => f.path));
      await exerciseWorker(join(bundle.root, "api"), async (address) => {
        for (const engine of [chromium, firefox, webkit]) {
          await t.test(engine.name(), async () => {
            const browser = await engine.launch();
            try {
              const context = await browser.newContext({ serviceWorkers: "block" });
              const page = await context.newPage();
              page.setDefaultTimeout(10000);
              const failures: string[] = [];
              const metrics: string[] = [];
              let begins = 0,
                denied = 0,
                consented = false;
              await context.route("**/*", async (route) => {
                const r = route.request();
                const url = new URL(r.url());
                if (url.protocol === "blob:" && url.pathname.startsWith("null/")) return route.continue();
                const headers = await r.allHeaders();
                const block = (reason: string) => {
                  failures.push(reason);
                  return route.abort();
                };
                // A provider may set its own origin as the callback referrer.
                const returning =
                  url.origin === web &&
                  url.pathname === "/github.html" &&
                  headers.referer === "https://github.com/";
                if (headers.cookie || headers.authorization || (headers.referer && !returning))
                  return block("credentials");
                if (url.origin === web && url.pathname.startsWith("/api/")) {
                  const begin = url.pathname === "/api/auth/github/begin";
                  if (
                    (!begin && url.pathname !== "/api/metrics") ||
                    r.method() !== "POST" ||
                    url.search ||
                    headers.origin !== web
                  )
                    return block("unknown API call");
                  const event = r.postDataJSON();
                  if (!begin && (!consented || !isMetric(event))) return block("metrics");
                  const requestHeaders = new Headers();
                  for (const key of ["origin", "content-type", "sec-fetch-site"])
                    if (headers[key]) requestHeaders.set(key, headers[key]);
                  const response = await fetch(address + url.pathname, {
                    method: "POST",
                    headers: requestHeaders,
                    body: r.postData(),
                    redirect: "error",
                    signal: AbortSignal.timeout(3000),
                  });
                  if (
                    response.status !== (begin ? 200 : 204) ||
                    !response.headers.get("cache-control")?.includes("no-store")
                  )
                    return block("Function status " + response.status);
                  if (begin) begins++;
                  else metrics.push(event.action);
                  return route.fulfill({
                    status: response.status,
                    contentType: "application/json",
                    body: await response.text(),
                  });
                }
                if (url.origin === "https://github.com" && url.pathname === "/login/oauth/authorize") {
                  const state = url.searchParams.get("state");
                  if (
                    !state ||
                    !/^\d{13}\.[a-zA-Z0-9_-]{43}\.[a-zA-Z0-9_-]{43}$/.test(state) ||
                    url.searchParams.get("redirect_uri") !== web + "/github.html" ||
                    url.searchParams.get("client_id") !== trialSettings.GITHUB_APP_CLIENT_ID
                  )
                    return block("OAuth parameters");
                  denied++;
                  const target = web + "/github.html?state=" + state + "&error=access_denied";
                  return route.fulfill({
                    contentType: "text/html",
                    body: "<script>location.replace(" + JSON.stringify(target) + ")</script>",
                  });
                }
                if (![web, preview].includes(url.origin) || r.method() !== "GET") return block("destination");
                const site = url.origin === web ? "web" : "preview";
                const file = site + (url.pathname === "/" ? "/index.html" : url.pathname);
                if (!files.has(file) || !types[extname(file)]) return block("asset");
                return route.fulfill({
                  headers: json(site + "/staticwebapp.config.json").globalHeaders,
                  body: readFileSync(join(bundle.root, file)),
                  contentType: types[extname(file)],
                });
              });
              const button = (name: string) => page.getByRole("button", { name, exact: true });
              await page.goto(web);
              await expect(page.locator("footer")).toContainText("Running on sample data");
              await button("Publish").click();
              await button("Connect GitHub").click();
              await expect
                .poll(
                  async () =>
                    failures.length
                      ? failures.join(",")
                      : (await page.getByRole("dialog").textContent())?.includes("GitHub denied"),
                  { timeout: 10000 },
                )
                .toBe(true);
              assert.deepEqual([begins, denied, metrics.length], [1, 1, 0]);
              await button("Back to workspace").click();
              await button("Diagnostics").click();
              consented = true;
              await page.getByLabel("Share these measurements").check();
              await expect.poll(() => metrics).toContain("consent");
              assert.deepEqual(failures, []);
              await context.close();
            } finally {
              await browser.close();
            }
          });
        }
      });
      verifyHost(bundle.root, bundle.checksum);
    } finally {
      dispose();
    }
  },
);
