import { sites } from "./origins.ts";
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { release } from "../../packages/contracts/index.ts";

const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const dialog = (p: Page) => p.getByRole("dialog");
const field = (p: Page) => p.getByLabel("Business name");
const frame = (p: Page) => p.frameLocator("iframe[title='Sample app']");
const running = (p: Page) => expect(p.locator("footer")).toContainText("Running on sample data");
const sample = "Sketch the launch page";
const uuid = "11111111-2222-4333-8444-555555555555";
async function launch(page: Page, url = "/") {
  await page.goto(url);
  await running(page);
}
async function rename(page: Page, name: string) {
  await field(page).fill(name);
  await field(page).press("Enter");
  await expect(frame(page).getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.locator(".save-status")).toContainText("Saved in this browser");
}
async function newPage(page: Page, action: string) {
  const old = page.url();
  await dialog(page).getByRole("button", { name: action, exact: true }).click();
  await page.waitForURL((u) => u.href !== old && /^\?draft=[a-f0-9-]{36}$/.test(u.search) && !u.hash);
  await running(page);
}
async function save(page: Page) {
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  await button(page, "Save to GitHub only").click();
  await expect(dialog(page)).toContainText("Simulated private save");
  await button(page, "Back to workspace").click();
}

test("a local copy keeps the edited app, drops account links and opens the original without an opener", async ({
  page,
  context,
  browserName,
}) => {
  const unexpected: string[] = [];
  context.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      (!sites.includes(r.url()) || r.method() !== "GET" || r.url().includes("/api/"))
    )
      unexpected.push(r.url());
  });
  await launch(page, "/?template=task-board&variant=react-dab#old");
  await rename(page, "Private workshop");
  await button(page, "Data").click();
  await page.getByLabel("Label", { exact: true }).fill("Job code");
  await button(page, "Apply field").click();
  await running(page);
  await button(page, "Design").click();
  await expect(frame(page).getByText("Job code · Empty").first()).toBeVisible();
  await save(page);
  await button(page, "Drafts").click();
  await expect(dialog(page)).toContainText("No other drafts");
  await button(page, "Duplicate draft").click();
  await newPage(page, "Create copy");
  await expect(field(page)).toHaveValue("Private workshop");
  await expect(frame(page).getByText("Job code · Empty").first()).toBeVisible();
  await button(page, "Publish").click();
  await expect(button(page, "Connect demo account")).toBeVisible();
  await expect(dialog(page)).not.toContainText("Simulated private save");
  await page.keyboard.press("Escape");
  await rename(page, "Property loans");
  await button(page, "Drafts").click();
  await button(page, "New local draft").click();
  await newPage(page, "Start draft");
  await expect(field(page)).toHaveValue("Contoso");
  await expect(frame(page).getByText("Job code · Empty")).toHaveCount(0);
  const current = page.url();
  await button(page, "Project").click();
  await button(page, "Browse local drafts").click();
  const list = dialog(page).getByRole("list", { name: "Saved drafts" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.locator("time")).toHaveCount(2);
  const first = list.getByRole("link", { name: /Private workshop/ });
  await expect(first).toHaveAttribute("href", "/");
  await expect(first).toHaveAttribute("rel", "noopener noreferrer");
  await expect(list.getByRole("link", { name: /Property loans/ })).toHaveAttribute(
    "href",
    /^\/\?draft=[0-9a-f-]{36}$/,
  );
  if (browserName === "chromium") {
    const report = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      report.violations.filter((v) => ["serious", "critical"].includes(v.impact || "")).map((v) => v.id),
    ).toEqual([]);
  }
  const original = context.waitForEvent("page");
  await first.focus();
  await first.press("Enter");
  const tab = await original;
  await running(tab);
  await expect(field(tab)).toHaveValue("Private workshop");
  expect(await tab.evaluate(() => window.opener === null)).toBe(true);
  expect(tab.url()).toEqual(new URL("/", current).href);
  await button(tab, "Publish").click();
  await expect(dialog(tab)).toContainText("Simulated private save");
  await tab.close();
  await expect(page).toHaveURL(current);
  await button(page, "Done").click();
  await page.locator("footer").getByRole("button", { name: "Diagnostics" }).click();
  const report = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const diagnostics = readFileSync(await (await report).path(), "utf8");
  expect(diagnostics).toContain("draftList");
  expect(diagnostics).toContain("draftOpen");
  expect(diagnostics).not.toMatch(
    /Private workshop|Property loans|Job code|demo-owner|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-/,
  );
  expect(unexpected).toEqual([]);
});

test("a project saved with zero edits stays discoverable and its ID cannot be claimed by another copy", async ({
  page,
}) => {
  await launch(page, "/?draft=" + uuid);
  await save(page);
  await launch(page);
  await button(page, "Drafts").click();
  await expect(dialog(page).getByRole("link", { name: /Project with no local edits/ })).toHaveAttribute(
    "href",
    "/?draft=" + uuid,
  );
  await page.evaluate(
    (id) => Object.defineProperty(crypto, "randomUUID", { value: () => id }) && undefined,
    uuid,
  );
  await button(page, "Duplicate draft").click();
  await button(page, "Create copy").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Couldn’t save");
  await launch(page, "/?draft=" + uuid);
  await button(page, "Publish").click();
  await expect(dialog(page)).toContainText("Simulated private save");
});

test("storage loss never navigates away from the only unsaved edit", async ({ page }) => {
  await launch(page);
  await page.evaluate(
    () =>
      Object.defineProperty(window, "indexedDB", {
        get() {
          throw Error("blocked");
        },
      }) && undefined,
  );
  await field(page).fill("One remaining copy");
  await field(page).press("Enter");
  await expect(page.locator(".save-status")).toContainText("Unsaved");
  const target = page.url();
  await button(page, "Drafts").click();
  await expect(dialog(page)).toContainText("Storage unavailable");
  await button(page, "New local draft").click();
  await button(page, "Start draft").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Couldn’t save a separate draft");
  await expect(dialog(page).getByRole("button", { name: "Download project" })).toBeVisible();
  await button(page, "Cancel").click();
  await expect(page).toHaveURL(target);
  await expect(field(page)).toHaveValue("One remaining copy");
});

test("page old records and hide cleared copies, other release links and non-draft keys on a phone", async ({
  page,
}) => {
  await launch(page);
  await rename(page, "template");
  await page.evaluate(async (release) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("azure-sql-board-v1", 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("drafts", "readwrite"),
        table = tx.objectStore("drafts");
      const req = table.get("task-board");
      req.onsuccess = () => {
        for (let i = 1; i <= 14; i++) {
          const d = structuredClone(req.result);
          delete d.savedAt;
          const id = String(i).padStart(8, "0") + "-2222-4333-8444-555555555555";
          const model = JSON.parse(d.edits["model/app.json"]);
          model.businessName = "Account " + i;
          d.edits["model/app.json"] = i === 3 ? "{" : JSON.stringify(model);
          d.edits["dab/ui/src/components/TaskCard.tsx"] = 'throw Error("untrusted-sentinel");';
          if (i === 4) d.release = release + "-other";
          if (i === 5) d.cleared = true;
          table.add(d, id);
        }
        table.add(req.result, "?intent=agent&draft=unsafe");
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, release);
  await page.setViewportSize({ width: 320, height: 695 });
  await page.emulateMedia({ colorScheme: "dark" });
  await button(page, "Workspace tools").click();
  await button(page, "Browse local drafts").click();
  const list = dialog(page).getByRole("list", { name: "Saved drafts" });
  await expect(list.getByRole("link")).toHaveCount(8);
  await expect(list.getByRole("link", { name: /Model needs repair/ })).toHaveCount(1);
  await expect(list).toContainText("Different workspace version");
  await expect(list).not.toContainText("Account 5");
  await expect(list.locator("time")).toHaveCount(0);
  expect(await dialog(page).evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  await button(page, "Next page").click();
  await expect(list.getByRole("link")).toHaveCount(4);
  await expect(list).toContainText("Account 14");
  await expect(list).not.toContainText("unsafe");
  await button(page, "Previous page").click();
  await expect(list.getByRole("link")).toHaveCount(8);
  await button(page, "Done").click();
  await expect(frame(page).getByText(sample)).toBeVisible();
});

test("a stale tab's separate copy is listed after refresh without losing the active app", async ({
  context,
  page,
}) => {
  await launch(page);
  const other = await context.newPage();
  await launch(other);
  await rename(page, "First window");
  await button(page, "Drafts").click();
  await expect(dialog(page)).toContainText("No other drafts");
  await field(other).fill("Second window");
  await field(other).press("Enter");
  await expect(other.locator(".storage-alert")).toContainText("separate copy");
  await button(page, "Refresh drafts").click();
  const link = dialog(page).getByRole("link", { name: /Second window/ });
  await expect(link).toHaveAttribute("href", new URL(other.url()).search.replace(/^\?/, "/?"));
  await button(page, "Done").click();
  await expect(field(page)).toHaveValue("First window");
});

test("a missing link offers recovery and invalid draft links never fall back to the default draft", async ({
  page,
}) => {
  await launch(page);
  await rename(page, "Original from home");
  await launch(page, "/?draft=" + uuid);
  await expect(page.locator(".storage-alert")).toContainText("no copy");
  await expect(field(page)).toHaveValue("Contoso");
  await expect(page.locator(".save-status")).toHaveText("No local edits");
  await button(page, "Open a project ZIP").click();
  await expect(dialog(page)).toHaveAccessibleName("Open a project ZIP");
  await page.keyboard.press("Escape");
  await button(page, "Dismiss").click();
  await expect(page.locator(".storage-alert")).toHaveCount(0);
  await rename(page, "Independent");
  await launch(page, "/?draft=" + uuid);
  await expect(field(page)).toHaveValue("Independent");
  await expect(page.locator(".storage-alert")).toHaveCount(0);
  for (const value of ["---", "0".repeat(36), uuid + "&draft=" + uuid]) {
    await page.goto("/?draft=" + value);
    await expect(page.getByRole("heading", { name: "This workspace link is unavailable" })).toBeVisible();
    await expect(field(page)).toHaveCount(0);
  }
  await launch(page);
  await expect(field(page)).toHaveValue("Original from home");
});

test("a blocked project store does not hide readable local edits", async ({ page }) => {
  await launch(page);
  await rename(page, "Still available");
  await button(page, "Drafts").click();
  await button(page, "New local draft").click();
  await newPage(page, "Start draft");
  // Model a second tab from a newer release in this disposable profile.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("azure-sql-work-v1", 2);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          req.result.close();
          resolve();
        };
      }),
  );
  await button(page, "Drafts").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Some records");
  await expect(dialog(page).getByRole("link", { name: /Still available/ })).toHaveAttribute("href", "/");
  for (const width of [741, 760, 861, 925, 1024, 1366]) {
    await page.setViewportSize({ width, height: 772 });
    expect(await page.locator("footer").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});
