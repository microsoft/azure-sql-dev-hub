import { chromium, firefox, webkit } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Files } from "../../packages/contracts/index.ts";
import { temp } from "../temp.ts";
import assert from "node:assert/strict";
import { template } from "../../scripts/starter.ts";

// Build only the checked-in example and the model assembled by this test.
// Keep the original production build intact to exercise older clients too.
export function buildExamples(t: TestContext, files: Files) {
  const cwd = join(template, "dab/ui");
  const cache = join(cwd, ".cache");
  mkdirSync(cache, { recursive: true });
  const { root, dispose } = temp(cache);
  t.after(dispose);
  for (const [path, content] of Object.entries(files)) {
    if (!path.startsWith("dab/ui/")) continue;
    const name = join(root, path.slice("dab/ui/".length));
    mkdirSync(dirname(name), { recursive: true });
    writeFileSync(name, content);
  }
  execFileSync(process.execPath, [join(cwd, "node_modules/vite/bin/vite.js"), "build"], { cwd: root });
  return root;
}

// Host the immutable production UI build at the disposable DAB origin. Only
// requests to that exact loopback process get our synthetic sign-in claims.
export async function verifyPublished(origin: string, principal: Record<string, string>, examples: string) {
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
      let app = cwd;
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
          return route.fulfill({ path: join(app, "dist", target.pathname, "index.html") });
        }
        if (/^\/assets\/[a-zA-Z0-9_.-]+\.(js|css)$/.test(target.pathname)) {
          return route.fulfill({ path: join(app, "dist", target.pathname) });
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

      // Switch to the generated Loans build using the same DAB and database.
      // Lose the first acknowledgement after the SQL commit, then replay it.
      app = examples;
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const item = "SQL tripod " + engine.name();
      await page.goto(origin + "/");
      await page.getByText(prior, { exact: true }).waitFor();
      await button("Loans").click();
      await button("Check out").click();
      assert.equal(await button("Fill sample loan").count(), 0);
      await page.getByLabel("Equipment", { exact: true }).fill(item);
      await page.getByLabel("Borrower").selectOption("1");
      await page.getByLabel("Due date").fill("2020-03-14");
      drop = true;
      await button("Save loan").click();
      await page.getByRole("alert").filter({ hasText: "could not confirm" }).waitFor();
      await page.clock.fastForward(45000);
      assert.equal(writes.length, 5);
      await button("Retry").click();
      await page.getByText("Overdue · 1", { exact: true }).waitFor();
      assert.equal(writes[4], writes[5]);
      await page.reload();
      await button("Loans").click();
      await page.getByText(item, { exact: true }).waitFor();
      assert.equal(await page.locator(".loan-row").count(), 1);
      await button("Return " + item).click();
      assert.equal(writes.length, 6);
      await button("Mark returned").click();
      await page.getByText("Equipment returned.", { exact: true }).waitFor();
      await page.reload();
      await button("Loans").click();
      await page.getByText("Returned · 1", { exact: true }).waitFor();
      assert.equal(await button("Return " + item).count(), 0);
      await button("Edit task for " + item).click();
      assert.equal(await page.getByLabel("Equipment", { exact: true }).inputValue(), item);
      // Both independently added fields survive a real DAB read, write and
      // page reload in the combined UI. Keep the earlier task data intact.
      const reference = page.getByLabel("Reference", { exact: true });
      const tag = page.getByLabel("Inventory tag", { exact: true });
      assert.equal(await reference.inputValue(), "");
      assert.equal(await tag.inputValue(), "");
      await reference.fill("Field from PR");
      await tag.fill("Field from browser");
      const estimate = page.getByLabel("Estimate", { exact: true });
      assert.equal(await estimate.inputValue(), "");
      await estimate.fill("9007199254740993.019");
      assert.equal(await button("Save task").isEnabled(), false);
      await estimate.fill("9007199254740993.01");
      await button("Save task").click();
      await page.getByText("Task saved.", { exact: true }).waitFor();
      await page.reload();
      await button("Loans").click();
      await button("Edit task for " + item).click();
      assert.equal(await reference.inputValue(), "Field from PR");
      assert.equal(await tag.inputValue(), "Field from browser");
      assert.equal(await estimate.inputValue(), "9007199254740993.01");
      assert.equal(await page.getByLabel("Equipment", { exact: true }).inputValue(), item);
      await button("Delete").click();
      await button("Confirm delete").click();
      await page.getByText("Task deleted.", { exact: true }).waitFor();
      assert.equal(await page.locator(".loan-row").count(), 0);
      assert.equal(writes.length, 9);
      // Commit the report, lose only its acknowledgement and retry from the
      // locked form. Reload to check a single row through the real DAB view.
      await button("Board").click();
      await button("Report a problem").click();
      const summary = page.getByLabel("What went wrong?");
      const description = "Missing link in " + engine.name();
      await summary.fill(description);
      await page.getByLabel("Impact").selectOption("blocked");
      drop = true;
      await button("Create task").click();
      await page.getByRole("alert").filter({ hasText: "could not confirm" }).waitFor();
      await page.clock.fastForward(60000);
      assert.equal(writes.length, 10);
      assert.equal(await summary.isDisabled(), true);
      await button("Retry").click();
      await page.getByText(/Task created in /).waitFor();
      assert.equal(writes[9], writes[10]);
      await button("Open task").click();
      assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "[Access] " + description);
      await button("Cancel").click();
      await button("Refresh board").click();
      await page.getByText("Board refreshed.", { exact: true }).waitFor();
      assert.equal(await button("Open task").count(), 0);
      await page.reload();
      const created = page.getByText("[Access] " + description, { exact: true });
      await created.waitFor();
      assert.equal(await created.count(), 1);
      await created.click();
      for (const [label, value] of [
        ["Stage", "todo"],
        ["Priority", "high"],
        ["Assigned to", ""],
        ["Equipment", ""],
        ["Estimate", ""],
        ["Reference", ""],
      ]) {
        const field = page
          .getByRole("dialog")
          .getByRole(["Stage", "Priority", "Assigned to"].includes(label) ? "combobox" : "textbox", {
            name: label,
            exact: true,
          });
        assert.equal(await field.inputValue(), value);
      }
      await button("Delete").click();
      await button("Confirm delete").click();
      await page.getByText("Task deleted.", { exact: true }).waitFor();
      assert.equal(await created.count(), 0);
      assert.equal(writes.length, 12);
      assert.deepEqual(origins, Array(12).fill(origin));
      assert.deepEqual(violations, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
}
