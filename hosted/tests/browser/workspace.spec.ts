import { sites } from "./origins.ts";
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";

const frame = (p: Page) => p.frameLocator("iframe[title='Sample app']");
const go = (p: Page, label: string) => p.locator("nav.tabs > button").filter({ hasText: label }).click();
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
async function launch(p: Page) {
  await p.goto("/");
  await expect(frame(p).getByText("Sketch the launch page")).toBeVisible();
}
async function name(p: Page, value: string) {
  const field = p.getByLabel("Business name");
  await field.fill(value);
  await field.press("Enter");
  await expect(frame(p).getByRole("heading", { name: value })).toBeVisible();
}

test("task forms return keyboard focus to the opener and confirm deletion from the safe choice", async ({
  page,
}) => {
  await launch(page);
  const board = frame(page);
  const title = board.getByLabel("Title", { exact: true });
  const create = board.getByRole("button", { name: "+ New task" });
  const task = board.getByRole("button").filter({ hasText: "Sketch the launch page" });
  await create.press("Enter");
  await expect(title).toBeFocused();
  await title.press("Escape");
  await expect(create).toBeFocused();
  await task.press("Enter");
  await expect(title).toBeFocused();
  const dialog = board.getByRole("dialog");
  await dialog.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeFocused();
  await cancel.press("Enter");
  await expect(title).toBeFocused();
  await title.press("Escape");
  await expect(task).toBeFocused();
  await expect(task).toBeVisible();
});

test("anonymous: edit data, exercise a real form, compare, download and reopen", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().startsWith("http") &&
      (!sites.includes(request.url()) || request.method() !== "GET" || request.url().includes("/api/"))
    )
      requests.push(request.url());
  });
  await launch(page);
  const app = frame(page);
  await expect(app.getByText("App diagnostics", { exact: true })).toHaveCount(0);
  await name(page, "Northwind Launch");
  await button(page, "Select").click();
  await app.getByText("Northwind Launch").click();
  await expect(page.locator("#component")).toHaveValue("header");
  await button(page, "Interact").click();
  await go(page, "Data");
  await page.getByLabel("Label", { exact: true }).fill("Title");
  await expect(page.getByText(/Choose an unused/)).toBeVisible();
  await page.getByLabel("Label", { exact: true }).fill("Customer reference");
  await expect(page.getByText("Updates 5 files")).toBeVisible();
  await button(page, "Apply field").click();
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await go(page, "API");
  await expect(page.locator(".response")).toContainText('"customerReference": null');
  await button(page, "Cold start").click();
  await expect(page.locator(".response")).toContainText("Waking");
  await go(page, "Design");
  await app.getByText("Sketch the launch page").click();
  await app.getByLabel("Customer reference").fill("LOCAL-ONLY-ROW");
  await app.getByLabel("Customer reference").press("Enter");
  await expect(app.getByText(/LOCAL-ONLY-ROW/)).toBeVisible();
  await go(page, "Changes");
  await expect(page.getByText(/1 changes? to sample rows/)).toBeVisible();
  await expect(page.locator(".diff").filter({ hasText: "ALTER TABLE dbo.Tasks ADD" })).toHaveCount(1);
  const download = page.waitForEvent("download");
  await page.locator("footer").getByRole("button", { name: "Download project" }).click();
  const zip = unzipSync(readFileSync(await (await download).path()));
  expect(
    Object.values(zip)
      .map((bytes) => strFromU8(bytes))
      .join(""),
  ).not.toContain("LOCAL-ONLY-ROW");
  expect(strFromU8(zip["db/migrations/0002_customerReference.sql"])).toContain("nvarchar(80) NULL");
  await page.reload();
  await expect(frame(page).getByText("Northwind Launch")).toBeVisible();
  await expect(frame(page).getByText("Customer reference · Empty").first()).toBeVisible();
  await expect(frame(page).getByText(/LOCAL-ONLY-ROW/)).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("opaque origin, sample storage, blocked network and button submission", async ({ page }) => {
  await launch(page);
  const app = frame(page);
  const iframe = page.locator("iframe[title='Sample app']");
  await expect(iframe).toHaveAttribute("sandbox", "allow-scripts allow-forms");
  expect(await iframe.evaluate((f: HTMLIFrameElement) => f.contentDocument === null)).toBe(true);
  const boundary = await app.locator("body").evaluate(async (_, url) => {
    localStorage.setItem("sample", "ephemeral");
    const canFetch = await fetch(url).then(
      () => true,
      () => false,
    );
    return { opaque: self.origin === "null", stored: localStorage.getItem("sample"), canFetch };
  }, sites.workspace + "/starter.json");
  expect(boundary).toEqual({ opaque: true, stored: "ephemeral", canFetch: false });
  expect(await page.evaluate(() => localStorage.getItem("sample"))).toBeNull();
  await app.getByRole("button", { name: "+ New task" }).click();
  await app.getByLabel("Title", { exact: true }).fill("Test form");
  await app.getByRole("button", { name: "Save task" }).click();
  await expect(app.getByText("Test form")).toBeVisible();
  await button(page, "Reset sample data").click();
  await expect(app.getByText("Sketch the launch page")).toBeVisible();
  await expect(app.getByText("Test form")).toHaveCount(0);
});

test("Monaco loads, a broken TSX draft keeps the last good preview and can be repaired", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/esbuild.wasm")) wasm.push(r.url());
  });
  await launch(page);
  await name(page, `Studio 'A' · "Q"`);
  expect(wasm).toHaveLength(0);
  await go(page, "Code");
  await expect(page.locator(".view-line").first()).toContainText("import");
  await button(page, "Text editor").click();
  const editor = page.locator("textarea.text-editor");
  const source = await editor.inputValue();
  const edit = source.replace("{task.title}", "Card · {task.title}");
  await editor.fill(edit);
  await expect(frame(page).getByText("Card · Sketch the launch page")).toBeVisible();
  expect(wasm).toHaveLength(1);
  await editor.fill(edit + "\nconst broken = ;");
  await expect(page.locator(".warning")).toContainText("last version");
  await expect(frame(page).getByText("Card · Sketch the launch page")).toBeVisible();
  await editor.fill(edit);
  await expect(page.locator(".warning")).toHaveCount(0);
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await go(page, "Design");
  await button(page, "Use forest").click();
  await expect(frame(page).locator("html")).toHaveAttribute("data-theme", "forest");
  await button(page, "Undo").click();
  await expect(frame(page).locator("html")).toHaveAttribute("data-theme", "ocean");
  await button(page, "Redo").click();
  await expect(frame(page).locator("html")).toHaveAttribute("data-theme", "forest");
});

test("two tabs fork instead of overwriting and the project checks use fixtures", async ({
  page,
  context,
}) => {
  await launch(page);
  const other = await context.newPage();
  await launch(other);
  await name(page, "Original edit");
  await expect(page.locator(".save-status")).toHaveText("Saved in this browser");
  await name(other, "Other edit");
  await expect(other.getByRole("alert")).toContainText("separate copy");
  expect(new URL(other.url()).searchParams.get("draft")).toBeTruthy();
  await page.reload();
  await expect(frame(page).getByText("Original edit")).toBeVisible();
  await other.reload();
  await expect(frame(other).getByText("Other edit")).toBeVisible();
  await go(other, "Project");
  await button(other, "Run checks").click();
  await expect(other.getByText("Pass on sample data")).toHaveCount(5);
  await expect(other.getByText("Requires Azure SQL")).toBeVisible();
});

test("storage denial is visible and diagnostics exclude project data", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "indexedDB", {
      get() {
        throw new Error("Denied");
      },
    }),
  );
  await launch(page);
  await expect(page.locator(".storage-alert")).toContainText("unavailable");
  await name(page, "Private marker 438");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await page.evaluate(() => {
    for (let i = 0; i < 9; i++)
      window.dispatchEvent(
        new ErrorEvent("error", {
          message: "Private marker 439",
          filename: "https://example.org/private",
          error: new Error("Private marker 440"),
        }),
      );
  });
  await button(page, "Diagnostics").click();
  const downloading = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const diagnostics = readFileSync(await (await downloading).path(), "utf8");
  expect(diagnostics).not.toContain("Private marker");
  expect(diagnostics).not.toContain("http");
  const report = JSON.parse(diagnostics);
  expect(report.simulation).toBe(true);
  const actions = report.events.map((e: { action: string }) => e.action);
  for (const name of ["previewReady", "firstEdit", "firstEditReady", "support"])
    expect(actions.filter((a: string) => a === name)).toHaveLength(1);
  expect(actions.filter((a: string) => a === "workspaceError")).toHaveLength(5);
});

test("the simulation label stays visible beside save status and toolbar controls", async ({ page }) => {
  await launch(page);
  const header = page.getByRole("banner");
  const label = header.getByText("Simulation", { exact: true });
  await expect(label).toBeVisible();
  await expect(label).toHaveAttribute("title", /GitHub.*Azure.*browser/);
  for (const width of [1440, 1221, 861, 741, 740, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(label).toBeInViewport({ ratio: 1 });
    const boxes = await header
      .locator(".save-status, .provider-mode, button:visible")
      .evaluateAll((elements) => elements.map((e) => e.getBoundingClientRect().toJSON()));
    for (const [i, box] of boxes.entries()) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      for (const other of boxes.slice(i + 1)) {
        expect(
          box.right <= other.left ||
            other.right <= box.left ||
            box.bottom <= other.top ||
            other.bottom <= box.top,
        ).toBe(true);
      }
    }
  }
});

test("phone canvas, properties, data and project navigation fit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await launch(page);
  await button(page, "Properties").click();
  await expect(page.getByText("Fields on this card")).toBeVisible();
  await button(page, "Add field").click();
  await expect(page.getByLabel("Label", { exact: true })).toBeVisible();
  await go(page, "Project");
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("nav.phone").getByText("Preview").click();
  await expect(frame(page).getByText("Sketch the launch page")).toBeVisible();
});
