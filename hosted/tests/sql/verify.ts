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
          if (req.method() === "POST") {
            origins.push(headers.origin);
            if (headers.origin !== origin || headers["x-board-command"] !== "1") {
              violations.push("origin");
              return route.fulfill({ status: 403 });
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
      await page.goto(origin + "/verify/");
      await page.getByText(/local-verified/).waitFor();
      await page.getByRole("button", { name: "Run the check" }).click();
      await page.getByText(/Confirmed in the app/).waitFor();
      assert.equal(await page.getByText("Passed", { exact: true }).count(), 4);
      assert.deepEqual(origins, [origin, origin]);
      await page.getByRole("link", { name: "Open the board" }).click();
      await page.getByText(prior, { exact: true }).click();
      prior = "Retained UI in " + engine.name();
      await page.getByLabel("Title", { exact: true }).fill(prior);
      await page.getByRole("button", { name: "Save task" }).click();
      await page.getByText(prior, { exact: true }).waitFor();
      await page.reload();
      await page.getByText(prior, { exact: true }).waitFor();
      assert.deepEqual(origins, [origin, origin, origin]);
      assert.deepEqual(violations, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
}
