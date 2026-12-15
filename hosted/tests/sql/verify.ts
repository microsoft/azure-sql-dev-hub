import { chromium, firefox, webkit } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import assert from "node:assert/strict";
import { template } from "../../scripts/starter.ts";

// Host the immutable production UI build at the disposable DAB origin. Only
// requests to that exact loopback process get our synthetic sign-in claims.
export async function verifyPublished(origin: string, principal: Record<string, string>) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const cwd = join(template, "dab/ui");
  execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
    cwd,
    env: { ...process.env, VITE_BOARD_RELEASE: "local-verified" },
  });
  execFileSync(process.execPath, ["build-verify.mjs"], { cwd });
  let prior = "Edit from an older UI";
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(12000);
      await page.clock.install();
      let reads = 0,
        nextPages = 0,
        mode: "paused" | "cold" | "live" = "paused",
        drop = false;
      const writes: string[] = [];
      const origins: string[] = [];
      const violations: string[] = [];
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(err.name));
      await page.route("**/*", async (route) => {
        const req = route.request();
        const target = new URL(req.url());
        if (target.origin !== origin) {
          violations.push("off-origin");
          return route.abort();
        }
        if (target.pathname.startsWith("/api/")) {
          const headers = await req.allHeaders();
          if (req.method() === "GET") {
            reads++;
            if (target.pathname === "/api/tasks" && target.search) nextPages++;
            if (mode === "paused")
              return route.fulfill({
                status: 503,
                json: { error: { code: "FREE_ALLOWANCE_EXHAUSTED", message: "private reason" } },
              });
            if (mode === "cold") {
              mode = "live";
              return route.fulfill({ status: 503 });
            }
          }
          if (req.method() === "POST") {
            writes.push(req.postData() || "");
            origins.push(headers.origin);
            if (headers.origin !== origin || headers["x-board-command"] !== "1") {
              violations.push("origin");
              return route.fulfill({ status: 403 });
            }
            if (drop) {
              drop = false;
              const response = await route.fetch({ headers: { ...headers, ...principal }, maxRedirects: 0 });
              if (!response.ok() || (await response.json()).value[0].code !== "applied")
                violations.push("write");
              await response.dispose();
              return route.abort("failed");
            }
          }
          return route.continue({ headers: { ...headers, ...principal } });
        }
        if (target.pathname === "/" || target.pathname === "/verify/") {
          return route.fulfill({ path: join(cwd, "dist", target.pathname, "index.html") });
        }
        if (/^\/assets\/[a-zA-Z0-9_.-]+\.(js|css)$/.test(target.pathname)) {
          return route.fulfill({ path: join(cwd, "dist", target.pathname) });
        }
        return route.fulfill({ status: 404 });
      });
      await page.setViewportSize({ width: 320, height: 700 });
      await page.goto(origin + "/verify/");
      await page.getByText(/local-verified/).waitFor();
      await page.clock.fastForward(30 * 60 * 1000);
      assert.equal(reads, 0, "verification must be user-initiated");
      const check = page.getByRole("button", { name: "Run the check" });
      await check.click();
      await page.getByText(/free database allowance is used up/).waitFor();
      await page.getByText("Couldn’t confirm", { exact: true }).waitFor();
      assert.doesNotMatch(await page.locator("body").innerText(), /private reason/);
      assert.equal(await page.locator("[data-state=failed]").count(), 1);
      assert.ok(
        await page.locator(".verify li").evaluateAll((rows) =>
          rows.every((row) => {
            const badge = row.querySelector("b")!.getBoundingClientRect();
            const item = row.getBoundingClientRect();
            return badge.bottom <= item.bottom && badge.right <= item.right + 1 && item.right <= innerWidth;
          }),
        ),
      );
      await page.clock.fastForward(30000);
      assert.equal(reads, 1);
      assert.equal(writes.length, 0);
      mode = "cold";
      await check.click();
      await page.getByText(/Waking the database/).waitFor();
      await page.clock.fastForward(1500);
      await page
        .getByText(/Confirmed in the app/)
        .waitFor()
        .catch(async () => {
          throw new Error(
            engine.name() +
              " check " +
              (await page.locator("[role=status]").innerText()) +
              " after " +
              reads +
              " API reads and " +
              nextPages +
              " continuation requests",
          );
        });
      assert.equal(nextPages, 3, "read each of the three board snapshots to its final page");
      assert.equal(await page.getByText("Passed", { exact: true }).count(), 4);
      assert.deepEqual(origins, [origin, origin]);
      await page.setViewportSize({ width: 1280, height: 840 });
      await page.getByRole("link", { name: "Open the board" }).click();
      await page.getByText(prior, { exact: true }).waitFor();
      const before = reads;
      await page.clock.fastForward(20 * 60 * 1000);
      assert.equal(reads, before, "an idle board must not keep SQL awake");
      await page.getByText(prior, { exact: true }).click();
      prior = "Retained UI in " + engine.name();
      await page.getByLabel("Title", { exact: true }).fill(prior);
      drop = true;
      await page.getByRole("button", { name: "Save task" }).click();
      await page.getByRole("alert").filter({ hasText: "could not confirm" }).waitFor();
      await page.clock.fastForward(60000);
      assert.equal(writes.length, 3, "do not automatically repeat a write after an ambiguous response");
      await page.getByRole("button", { name: "Retry same request" }).click();
      await page.getByText(prior, { exact: true }).waitFor();
      await page.reload();
      await page.getByText(prior, { exact: true }).waitFor();
      assert.deepEqual(origins, [origin, origin, origin, origin]);
      assert.equal(writes[2], writes[3]);
      assert.equal(nextPages, 6);
      assert.deepEqual(violations, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
}
