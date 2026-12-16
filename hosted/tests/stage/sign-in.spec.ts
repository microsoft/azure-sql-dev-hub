import { durationBucket, isMetric, type Metric } from "../../packages/checks/events.ts";
import { entra } from "./entra.ts";
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { gateway } from "../../services/auth/src/gateway.ts";
import { initRepo, contents, simulation, simulatedGrant } from "../../packages/rehearsal/github.ts";
import { apiVersion } from "../../packages/github/api.ts";

const web = "https://studio.example.org";
const preview = "https://preview.example.net";
const appId = "Iv23TrialExample";
const types: Record<string, string> = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
  ".css": "text/css",
};
const root = resolve(".cache/host");
const policy = (app: string) =>
  JSON.parse(readFileSync(resolve(root, app, "staticwebapp.config.json"), "utf8")).globalHeaders;

// All origins are intercepted, including navigation, workers, fonts and preflight.
// No codes, grants, app registrations, HTTPS server or cloud account are needed.
for (const project of ["board", "brief"])
  for (const flow of ["popup", "redirect"])
    test(
      "deployed configuration, " + project + ", " + flow + " authorization, private save and consent",
      async ({ context, page }) => {
        const failures: string[] = [];
        const token = randomBytes(32).toString("base64url");
        const code = randomBytes(24).toString("base64url");
        const secret = randomBytes(32).toString("hex");
        const identity = entra(web, failures);
        let writes = 0;
        const app = simulation({
          delay: 0,
          async intercept(method, path, response) {
            if (project !== "brief") return response;
            if (path === "/user/installations") {
              const entry = (await response.json()).installations[0];
              return Response.json({ installations: [{ ...entry, permissions: { contents: "write" } }] });
            }
            if (method === "PATCH" && ++writes === 1 && flow === "redirect")
              return Response.json({}, { status: 502 });
            return response;
          },
        });
        if (project === "brief") await initRepo(app.world, "crm-lite");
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
          if (url.origin === "https://api.github.com") {
            const cors = {
              "Access-Control-Allow-Origin": web,
              "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, OPTIONS",
              "Access-Control-Allow-Headers": "Content-Type, Authorization, X-GitHub-Api-Version",
            };
            if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
            if (
              headers.authorization !== "Bearer " + token ||
              headers["x-github-api-version"] !== apiVersion ||
              headers.cookie ||
              headers.referer
            )
              return reject("API headers");
            const result = await app.send(r.url(), {
              method: r.method(),
              headers: { ...headers, authorization: "Bearer " + simulatedGrant().token },
              credentials: "omit",
              redirect: "error",
              body: r.postData(),
            });
            return route.fulfill({
              status: result.status,
              body: await result.text(),
              headers: cors,
              contentType: "application/json",
            });
          }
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
              url.pathname === "/api/metrics"
                ? "metrics"
                : url.pathname.endsWith("/begin")
                  ? "begin"
                  : "exchange";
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
          if (![web, preview].includes(url.origin)) return reject("unexpected destination");
          const appRoot = url.origin === web ? "web" : "preview";
          const path = resolve(root, appRoot, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
          if (!path.startsWith(resolve(root, appRoot) + sep) || !types[extname(path)])
            return reject("unexpected asset");
          const body = readFileSync(path);
          return route.fulfill({ contentType: types[extname(path)], headers: policy(appRoot), body });
        });
        const button = (name: string) => page.getByRole("button", { name, exact: true });
        if (project === "brief") {
          await page.goto(web + "/?intent=brief&template=crm-lite");
          await page.getByLabel("What should it do?").fill("Redacted example");
          await button("Review files").click();
          await button("Continue to GitHub").click();
          const signIn = () => button(flow === "popup" ? "Connect GitHub" : "Sign in in this tab").click();
          await signIn();
          await expect(page.getByText("Connected as demo-owner")).toBeVisible();
          expect(page.url()).toMatch(/\/\?intent=brief&draft=[a-f0-9-]{36}$/);
          await expect(button("Create repository and save")).toHaveCount(0);
          await button("Inspect repository").click();
          await expect(page.getByText("# crm-lite")).toBeVisible();
          expect(metrics).toBe(0);
          const agree = () => page.getByLabel(/I reviewed both files/).check();
          await agree();
          await button("Add the two files").click();
          if (flow === "redirect") {
            await expect(page.getByRole("alert")).toContainText("GitHub could not complete");
            await page.reload();
            await signIn();
            await expect(page.getByText(/unfinished save for/)).toBeVisible();
            await agree();
            await button("Resume this save").click();
          }
          await expect(page.getByRole("heading", { name: "Brief saved on GitHub" })).toBeVisible();
          const repo = app.world.repos[0];
          expect(app.world.repos).toHaveLength(1);
          expect(repo.runs).toHaveLength(0);
          expect(writes).toBe(1);
          expect(exchanges).toBe(flow === "popup" ? 1 : 2);
          expect(contents(repo)["README.md"]).toBe("# crm-lite\n");
          expect(contents(repo)["BRIEF.md"]).toContain("Redacted example");
          await expect(page.getByRole("link", { name: "View saved commit" })).toHaveAttribute(
            "href",
            "https://github.com/demo-owner/crm-lite/tree/" + repo.head,
          );
          await expect(page.getByRole("link", { name: "Open in Codespaces" })).toHaveAttribute(
            "href",
            "https://codespaces.new/demo-owner/crm-lite",
          );
          expect(metrics).toBe(0);
          await page.getByText("Diagnostics and local data").click();
          await page.getByLabel("Share these measurements").check();
          await button("Copy agent instructions").click();
          await expect.poll(() => sent.map((e) => e.action)).toContain("ideaHandoff");
          expect(sent.every((e) => e.action === "consent" || e.action === "ideaHandoff")).toBe(true);
          expect(identity.state.requests).toBe(0);
        } else {
          await page.goto(web + "/?draft=11111111-2222-3333-4444-555555555555");
          await expect(page.locator("footer")).toContainText("Running on sample data");
          await page.getByLabel("Business name").fill("Redacted example");
          await page.getByLabel("Business name").press("Enter");
          await expect(page.locator(".save-status")).toContainText("Saved in this browser");
          await expect(page.locator("footer")).toContainText("Running on sample data");
          await button("Project").click();
          await button("Try an example").click();
          const trial = page.frameLocator("iframe[title='Proposed app']");
          await trial.getByRole("button", { name: "Loans", exact: true }).click();
          await expect(trial.getByText(/No equipment is out/)).toBeVisible();
          await button("Apply to draft").click();
          await expect(
            page
              .frameLocator("iframe[title='Sample app']")
              .getByRole("button", { name: "Loans", exact: true }),
          ).toBeVisible();
          await expect(page.locator(".save-status")).toContainText("Saved in this browser");
          expect(exchanges).toBe(0);
          expect(app.world.repos).toHaveLength(0);
          expect(metrics).toBe(0);
          await button("Publish").click();
          await expect(page.getByRole("dialog")).not.toContainText("Simulation");
          await button(flow === "popup" ? "Connect GitHub" : "Sign in in this tab").click();
          await expect(page.getByRole("dialog")).toContainText("Connected as demo-owner");
          await expect(page.getByLabel("Business name")).toHaveValue("Redacted example");
          expect(exchanges).toBe(1);
          expect(page.url()).not.toMatch(/(state|code)=/);
          await button("Save to GitHub only").click();
          await expect(page.getByRole("dialog")).toContainText("Saved on GitHub");
          expect(app.world.repos).toHaveLength(1);
          expect(app.world.repos[0].runs).toHaveLength(0);
          const source = contents(app.world.repos[0]);
          expect(source["db/migrations/0002_equipment.sql"]).toContain("nvarchar(80) NULL");
          expect(source["dab/ui/src/components/LoanDesk.tsx"]).toContain("LoanEditor");
          await page.getByLabel(/I agree to the SQL Server/).check();
          await button("Run verification").click();
          await expect(page.getByRole("dialog")).toContainText("Run 1001");
          await button("Refresh checks").click();
          await expect(page.getByRole("dialog")).toContainText("Actions · Checks passed");
          expect(metrics).toBe(0);
          await button("Continue to Azure").click();
          if (flow === "redirect") {
            identity.state.guest = true;
            await button("Connect Azure").click();
            await expect(page.getByRole("alert")).toContainText("member account");
            expect(identity.state.requests).toBe(0);
            identity.state.guest = false;
          }
          await button("Connect Azure").click();
          await expect(page.getByRole("dialog")).toContainText("Microsoft Entra member");
          await expect(page.locator("#subscription option")).toHaveCount(4);
          await page.locator("#subscription").selectOption({ index: 1 });
          await button("Check subscription").click();
          await expect(page.getByRole("dialog")).toContainText("read-only check is complete");
          expect(identity.state.requests).toBeGreaterThan(7);
          expect(identity.state.exchanges).toBe(flow === "popup" ? 1 : 2);
          expect(identity.state.writes).toBe(0);
          await expect(button("Review deployment")).toHaveCount(0);
          await button("Disconnect Azure").click();
          await button("Back to GitHub").click();
          await button("Disconnect").click();
          await button("Back to workspace").click();
          await button("Diagnostics").click();
          await page.getByLabel("Share these measurements").check();
          await button("Close").click();
          await button("Project").click();
          const actions = () => sent.map((m) => m.action);
          const startup =
            flow === "popup" ? ["previewReady", "firstEdit", "firstEditReady"] : ["previewReady"];
          await expect.poll(actions).toEqual(expect.arrayContaining([...startup, "consent", "project"]));
          for (const name of startup) expect(actions().filter((a) => a === name)).toHaveLength(1);
          for (const past of [
            "save",
            "auth",
            "edit",
            "verificationJob",
            "exampleReview",
            "exampleApplied",
            "saved",
            "preflight",
            "subscriptions",
          ])
            expect(actions()).not.toContain(past);
          await button("Diagnostics").click();
          await page.getByLabel("Share these measurements").uncheck();
          await button("Close").click();
          await page.evaluate(() =>
            window.dispatchEvent(new ErrorEvent("error", { message: "Redacted example" })),
          );
          await button("Diagnostics").click();
          await expect(page.getByRole("dialog")).toContainText("workspaceError");
          await page.getByLabel("Share these measurements").check();
          await expect.poll(() => actions().filter((a) => a === "consent").length).toBe(2);
          await page.getByLabel("Share these measurements").uncheck();
          expect(actions()).not.toContain("workspaceError");
          for (const name of startup) expect(actions().filter((a) => a === name)).toHaveLength(1);
        }
        const stored = await page.evaluate(async () => {
          const db = await new Promise<IDBDatabase>((resolve) => {
            const request = indexedDB.open("azure-sql-work-v1");
            request.onsuccess = () => resolve(request.result);
          });
          const data = await new Promise((resolve) => {
            const request = db.transaction("projects").objectStore("projects").getAll();
            request.onsuccess = () => resolve(request.result);
          });
          db.close();
          return JSON.stringify([data, localStorage, sessionStorage, document.cookie]);
        });
        for (const marker of [
          secret,
          token,
          code,
          "excluded-refresh",
          "sql-app.github.continue",
          ...identity.privateValues,
        ])
          expect(!stored.includes(marker)).toBe(true);
        for (const input of [
          secret,
          token,
          code,
          "demo-owner",
          "crm-lite",
          "Redacted example",
          "redacted-example-tasks",
          ...identity.privateValues,
          "excluded-refresh",
        ])
          expect(!JSON.stringify(events).includes(input)).toBe(true);
        expect(failures).toEqual([]);
      },
    );
