// Bundle outside the checkout so the worker cannot fall back to the root install.
// Every browser request is intercepted. Only the three reviewed API routes
// reach a loopback Functions worker with a synthetic, network-free transport.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gitHubRoute } from "../github-route.ts";
import { contents } from "../../packages/rehearsal/github.ts";
import { privateProject, guidedReview, slug } from "./guided.ts";
import { join, extname } from "node:path";
import { chromium, firefox, webkit, expect } from "@playwright/test";
import { temp } from "../temp.ts";
import { exerciseWorker, trialSettings } from "./worker.ts";
import { packageHost } from "../../scripts/platform/package.ts";
import { verifyHost } from "../../scripts/platform/inventory.ts";
import { isMetric } from "../../packages/checks/events.ts";
import { inspectProject } from "../../packages/github/restore.ts";
import { starter } from "../../scripts/starter.ts";

const web = trialSettings.WORKSPACE_ORIGIN;
const preview = "https://preview.example.net";
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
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
          GITHUB_APP_SLUG: slug,
        },
        root,
      );
      verifyHost(bundle.root, bundle.checksum);
      const json = (file: string) => JSON.parse(readFileSync(join(bundle.root, file), "utf8"));
      const manifest = json("manifest.json");
      assert.deepEqual(manifest.api, trialSettings);
      assert.equal(manifest.needsGitHubSecret, true);
      const files = new Set(manifest.files.map((f: { path: string }) => f.path));
      await exerciseWorker(join(bundle.root, "api"), async (address, watch) => {
        for (const engine of [chromium, firefox, webkit]) {
          await t.test(engine.name(), async () => {
            const browser = await engine.launch();
            try {
              const context = await browser.newContext({ serviceWorkers: "block" });
              const page = await context.newPage();
              page.setDefaultTimeout(10000);
              const failures: string[] = [];
              const metrics: string[] = [];
              const app = privateProject();
              let begins = 0,
                exchanges = 0,
                denied = 0,
                consented = false;
              let code = "",
                token = "";
              const hidden = new Set<string>(["private-provider-data", "excluded-from-exchange"]);
              const omit = (...items: string[]) => {
                for (const item of items) hidden.add(item);
                watch(...items);
              };
              await context.route("**/*", async (route) => {
                const r = route.request();
                const url = new URL(r.url());
                if (url.protocol === "blob:" && url.pathname.startsWith("null/")) return route.continue();
                const headers = await r.allHeaders();
                const block = (reason: string) => {
                  failures.push(reason);
                  return route.abort();
                };
                if (url.origin === "https://api.github.com")
                  return gitHubRoute(route, web, token, app.send, block);
                if (token && r.url().includes(token)) return block("grant in URL");
                // A provider may set its own origin as the callback referrer.
                const returning =
                  url.origin === web &&
                  url.pathname === "/github.html" &&
                  headers.referer === "https://github.com/";
                if (headers.cookie) return block("cookie");
                if (headers.authorization) return block("authorization");
                // WebKit surfaces File.arrayBuffer() in the ZIP worker as an
                // XHR to a local Blob with the worker script as its referrer.
                // Require a credential-free, same-origin Blob with only a UUID.
                if (
                  engine === webkit &&
                  headers.referer === web + "/workers/restore.js" &&
                  r.resourceType() === "xhr" &&
                  r.method() === "GET" &&
                  url.protocol === "blob:" &&
                  url.origin === web &&
                  !url.search &&
                  !url.hash &&
                  /^\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(url.pathname.slice(web.length))
                )
                  return route.continue();
                if (headers.referer && !returning) return block("referrer");
                if (url.origin === web && url.pathname.startsWith("/api/")) {
                  const begin = url.pathname === "/api/auth/github/begin";
                  const exchange = url.pathname === "/api/auth/github/exchange";
                  if (
                    (!begin && !exchange && url.pathname !== "/api/metrics") ||
                    r.method() !== "POST" ||
                    url.search ||
                    headers.origin !== web
                  )
                    return block("unknown API call");
                  const event = r.postDataJSON();
                  if (begin) omit(event.random, event.challenge);
                  else if (exchange) {
                    if (!code || !token || event.code !== code || !event.verifier || exchanges !== 0)
                      return block("exchange inputs");
                    omit(event.verifier);
                  } else if (!consented || !isMetric(event)) return block("metrics");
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
                    response.status !== (begin || exchange ? 200 : 204) ||
                    !response.headers.get("cache-control")?.includes("no-store")
                  )
                    return block("Function status " + response.status);
                  const body = await response.text();
                  if (begin) begins++;
                  else if (exchange) {
                    const grant = JSON.parse(body);
                    if (
                      grant.token !== token ||
                      grant.expiresIn !== 28800 ||
                      Object.keys(grant).length !== 2 ||
                      response.headers.has("set-cookie") ||
                      response.headers.has("access-control-allow-origin") ||
                      response.headers.get("referrer-policy") !== "no-referrer"
                    )
                      return block("exchange response");
                    exchanges++;
                  } else metrics.push(event.action);
                  return route.fulfill({ status: response.status, contentType: "application/json", body });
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
                  const challenge = url.searchParams.get("code_challenge") || "";
                  if (
                    url.searchParams.get("code_challenge_method") !== "S256" ||
                    !/^[A-Za-z0-9_-]{43}$/.test(challenge)
                  )
                    return block("PKCE");
                  omit(state, challenge);
                  let target = web + "/github.html?state=" + state;
                  if (!denied) {
                    denied++;
                    target += "&error=access_denied";
                  } else {
                    code = hash("loopback-code/" + challenge);
                    token = hash("loopback-grant/" + code);
                    omit(code, token);
                    target += "&code=" + code;
                  }
                  return route.fulfill({
                    contentType: "text/html",
                    body: "<script>location.replace(" + JSON.stringify(target) + ")</script>",
                  });
                }
                if (![web, preview].includes(url.origin) || r.method() !== "GET") return block("destination");
                const site = url.origin === web ? "web" : "preview";
                const file = site + (url.pathname === "/" ? "/index.html" : url.pathname);
                if (file === "web/ui-types.json" && (url.search || url.hash || r.postData()))
                  return block("type library request");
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
              assert.deepEqual([begins, denied, exchanges, metrics.length], [1, 1, 0, 0]);
              await button(engine.name() === "firefox" ? "Sign in in this tab" : "Connect GitHub").click();
              await expect
                .poll(
                  async () =>
                    failures.length
                      ? failures.join(",")
                      : (await page.getByRole("dialog").textContent())?.includes("Connected as demo-owner"),
                  { timeout: 12000 },
                )
                .toBe(true);
              assert.deepEqual([begins, denied, exchanges, metrics.length], [2, 1, 1, 0]);
              assert.doesNotMatch(page.url(), /[?&](code|state)=/);
              await button("Save to GitHub only").click();
              await expect(page.getByRole("dialog")).toContainText("Saved on GitHub");
              assert.equal(app.world.repos.length, 1);
              const repo = app.world.repos[0];
              assert.equal(repo.meta.private, true);
              assert.equal(repo.runs.length, 0);
              assert.equal(repo.tasks.length, 0);
              omit("private review text", "private-reviewer");
              await guidedReview(
                page,
                app,
                engine === chromium ? "github" : engine === firefox ? "codex" : "claude",
              );
              const project = contents(repo);
              assert.ok(project["db/migrations/0001_init.sql"]);
              await button("Disconnect").click();
              await expect(button("Connect GitHub")).toBeVisible();
              const persisted = await page.evaluate(async () => {
                const db = await new Promise<IDBDatabase>((resolve, reject) => {
                  const req = indexedDB.open("azure-sql-work-v1");
                  req.onsuccess = () => resolve(req.result);
                  req.onerror = () => reject(req.error);
                });
                const records = await new Promise((resolve, reject) => {
                  const req = db.transaction("projects").objectStore("projects").getAll();
                  req.onsuccess = () => resolve(req.result);
                  req.onerror = () => reject(req.error);
                });
                db.close();
                return JSON.stringify([
                  records,
                  localStorage,
                  sessionStorage,
                  document.cookie,
                  location.href,
                ]);
              });
              const source = JSON.stringify(project);
              assert.ok(![...hidden].some((item) => persisted.includes(item) || source.includes(item)));
              assert.equal(metrics.length, 0);
              await button("Back to workspace").click();
              await button("Diagnostics").click();
              consented = true;
              await page.getByLabel("Share these measurements").check();
              await expect.poll(() => metrics).toContain("consent");
              await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
              await button("Project").click();
              await button("Check types").click();
              await expect(page.getByRole("dialog")).toContainText("No type errors", { timeout: 35000 });
              await expect.poll(() => metrics).toContain("typeCheck");
              await button("Done").click();
              await button("Design").click();
              // Exercise the actual packaged ZIP reader and both consented
              // outcomes. Keep the active editor and merged tree intact.
              const download = page.waitForEvent("download");
              await page.locator("footer").getByRole("button", { name: "Download project" }).click();
              const archive = readFileSync(await (await download).path());
              const inspection = await inspectProject(starter(), archive);
              if ("problem" in inspection)
                assert.fail("Downloaded ZIP failed the independent reader, " + inspection.problem);
              assert.ok(inspection.review.files["tests/agent-due-soon.test.ts"]);
              let workerRequested = false,
                workerStarted = false;
              page.on("request", (r) => {
                if (r.url() === web + "/workers/restore.js") workerRequested = true;
              });
              page.on("worker", (worker) => {
                if (worker.url() === web + "/workers/restore.js") workerStarted = true;
              });
              await button("Open ZIP").click();
              await page.getByLabel("Project ZIP", { exact: true }).setInputFiles({
                name: "private-review-copy.zip",
                mimeType: "application/zip",
                buffer: archive,
              });
              await expect
                .poll(
                  async () => {
                    if (failures.length) throw new Error(failures.join(","));
                    if (await button("Create separate draft").isVisible()) return "ready";
                    const warning = page.getByRole("dialog").getByRole("alert");
                    const state = (await warning.isVisible()) ? await warning.innerText() : "pending";
                    return { state, workerRequested, workerStarted, metrics };
                  },
                  { timeout: 18000 },
                )
                .toBe("ready");
              await button("Create separate draft").click();
              const recovered = page.getByRole("link", { name: "Open restored draft" });
              await expect(recovered).toBeVisible();
              await expect.poll(() => metrics).toContain("zipReview");
              await expect.poll(() => metrics).toContain("draftRestored");
              const draftPath = await recovered.getAttribute("href");
              assert.match(draftPath || "", /^\/\?draft=[a-f0-9-]{36}$/);
              await page.goto(web + draftPath);
              await expect(page.locator("footer")).toContainText("Running on sample data");
              await expect(
                page.frameLocator("iframe").getByText("Due soon", { exact: true }).first(),
              ).toBeVisible();
              await button("Publish").click();
              await expect(button("Connect GitHub")).toBeVisible();
              assert.deepEqual([begins, denied, exchanges], [2, 1, 1]);
              assert.deepEqual(contents(repo), project);
              assert.equal(repo.runs.length, 1);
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
