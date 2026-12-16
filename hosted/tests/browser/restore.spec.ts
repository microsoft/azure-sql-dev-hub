import { sites } from "./origins.ts";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { archive } from "../../packages/contracts/integrity.ts";
import { exportedBoard } from "../restore-fixture.ts";

const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const frame = (page: Page) => page.frameLocator("iframe[title='Sample app']");
async function choose(page: Page, bytes: Uint8Array, name = "local-report-452.zip") {
  await dialog(page)
    .getByLabel("Project ZIP", { exact: true })
    .setInputFiles({
      name,
      mimeType: "application/zip",
      buffer: Buffer.from(bytes),
    });
}
async function exportDraft(page: Page) {
  const ready = page.waitForEvent("download");
  await page.locator("footer").getByRole("button", { name: "Download project" }).click();
  return readFile(await (await ready).path());
}
async function open(page: Page) {
  await button(page, "Create separate draft").click();
  const link = dialog(page).getByRole("link", { name: "Open restored draft" });
  await expect(link).toHaveAttribute("href", /^\/\?draft=[0-9a-f-]{36}$/);
  const created = page.context().waitForEvent("page");
  await link.click();
  const copy = await created;
  await expect(copy.locator("footer")).toContainText("Running on sample data");
  await expect(copy).toHaveURL(/\/\?draft=[0-9a-f-]{36}$/);
  expect(await copy.evaluate(() => window.opener === null)).toBe(true);
  return copy;
}

test("recover an anonymous download on a second device without replacing the open draft", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  await page.getByLabel("Business name").fill("Shared workshop");
  await page.getByLabel("Business name").press("Enter");
  await button(page, "Use grape").click();
  await expect(frame(page).locator("html")).toHaveAttribute("data-theme", "grape");
  const bytes = await exportDraft(page);
  const device = await browser.newContext({ baseURL });
  const sent: string[] = [];
  device.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      (!sites.includes(r.url()) || r.method() !== "GET" || r.url().includes("/api/"))
    )
      sent.push(r.url());
  });
  try {
    const current = await device.newPage();
    await current.goto("/?template=task-board&variant=react-dab");
    await current.getByLabel("Business name").fill("Keep this draft");
    await current.getByLabel("Business name").press("Enter");
    await expect(frame(current).getByRole("heading", { name: "Keep this draft" })).toBeVisible();
    await button(current, "Open ZIP").press("Enter");
    await choose(current, bytes);
    await expect(dialog(current)).toContainText("Shared workshop");
    await dialog(current).getByText("Compare files with the starter").click();
    await expect(dialog(current).locator(".diff")).toContainText("grape");
    await current.keyboard.press("Escape");
    await expect(button(current, "Open ZIP")).toBeFocused();
    await expect(current.getByLabel("Business name")).toHaveValue("Keep this draft");
    await button(current, "Project").click();
    await button(current, "Open a project ZIP").click();
    await choose(current, bytes);
    const copy = await open(current);
    await expect(frame(copy).getByRole("heading", { name: "Shared workshop" })).toBeVisible();
    await expect(frame(copy).locator("html")).toHaveAttribute("data-theme", "grape");
    await copy.reload();
    await expect(copy.getByLabel("Business name")).toHaveValue("Shared workshop");
    expect((await exportDraft(copy)).equals(bytes)).toBe(true);
    await current.reload();
    await expect(current.getByLabel("Business name")).toHaveValue("Keep this draft");
    expect(sent).toEqual([]);
  } finally {
    await device.close();
  }
});

test("inspect a saved ZIP with a local receipt, retain only the source and keep diagnostics private", async ({
  page,
  browserName,
}) => {
  const { bytes, files } = await exportedBoard();
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await button(page, "Open ZIP").click();
  await choose(page, bytes);
  const panel = dialog(page);
  await expect(panel).toContainText("Atelier Étoile");
  await expect(panel).toContainText("Equipment");
  await expect(panel).toContainText("matches a local receipt");
  await expect(panel).toContainText("agent requests stay in the ZIP");
  await panel.getByText("Compare files with the starter").click();
  await panel.getByLabel("Changed file").selectOption("db/migrations/0002_equipment.sql");
  await expect(panel.locator(".diff")).toContainText("ALTER TABLE");
  await expect(page.locator("iframe")).toHaveCount(1);
  if (browserName === "chromium") {
    const audit = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      audit.violations.filter((v) => ["serious", "critical"].includes(v.impact || "")).map((v) => v.id),
    ).toEqual([]);
  }
  for (const width of [1024, 768, 390, 320, 1440]) {
    await page.setViewportSize({ width, height: 780 });
    expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  }
  const copy = await open(page);
  expect((await exportDraft(copy)).equals(Buffer.from(archive(files)))).toBe(true);
  await button(copy, "Publish").click();
  await expect(button(copy, "Connect demo account")).toBeVisible();
  await expect(dialog(copy)).not.toContainText("private-project");
  await copy.close();
  await button(page, "Done").click();
  await button(page, "Diagnostics").click();
  const download = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const text = await readFile(await (await download).path(), "utf8");
  expect(text).toContain("zipReview");
  expect(text).toContain("draftRestored");
  expect(text).not.toMatch(/local-report|Atelier|private-project|operation_1234|\.sql|http|rq_[0-9a-f]{32}/);
});

test("replace a selection on the phone, refuse malformed and altered files and allow a retry", async ({
  page,
}) => {
  const { base, bytes } = await exportedBoard();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await button(page, "Workspace tools").click();
  await button(page, "Open ZIP").click();
  const panel = dialog(page);
  await choose(page, bytes);
  await expect(panel).toContainText("Atelier Étoile");
  await choose(page, bytes.slice(0, -10), "broken.zip");
  await expect(panel.getByRole("alert")).toContainText("original project ZIP");
  await expect(button(page, "Create separate draft")).toHaveCount(0);
  await expect(panel).not.toContainText("Atelier Étoile");
  await choose(page, archive({ ...base, "db/grants.sql": "edited" }), "edited.zip");
  await expect(panel.getByRole("alert")).toContainText("could not be verified");
  await expect(button(page, "Create separate draft")).toHaveCount(0);
  await choose(
    page,
    archive({ ...base, "dab/ui/src/theme.css": "/* Password=examplevalue */" }),
    "private.zip",
  );
  await expect(panel.getByRole("alert")).toContainText("may contain credentials");
  await expect(panel).not.toContainText("examplevalue");
  await expect(button(page, "Create separate draft")).toHaveCount(0);
  await choose(page, bytes);
  await expect(button(page, "Create separate draft")).toBeEnabled();
  await button(page, "Cancel").click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByLabel("Business name")).not.toHaveValue("Atelier Étoile");
});

for (const reason of ["no storage", "draft ID collision"] as const) {
  test("refuse to replace existing work with " + reason, async ({ page }) => {
    const id = "11111111-2222-4333-8444-555555555555";
    const { bytes } = await exportedBoard();
    await page.goto("/?draft=" + id);
    await page.getByLabel("Business name").fill("Local original");
    await page.getByLabel("Business name").press("Enter");
    await expect(page.locator(".save-status")).toContainText("Saved in this browser");
    await page.evaluate(
      ({ id, reason }) => {
        if (reason === "no storage")
          Object.defineProperty(window, "indexedDB", {
            get() {
              throw new Error("Denied");
            },
          });
        else Object.defineProperty(crypto, "randomUUID", { value: () => id });
      },
      { id, reason },
    );
    await button(page, "Open ZIP").click();
    await choose(page, bytes);
    await button(page, "Create separate draft").click();
    await expect(dialog(page).getByRole("alert")).toContainText("Couldn’t store");
    await expect(dialog(page).getByRole("link")).toHaveCount(0);
    await button(page, "Cancel").click();
    await page.reload();
    await expect(page.getByLabel("Business name")).toHaveValue("Local original");
  });
}

test("a stopped reader cannot apply a stale selection or run its contents", async ({ page }) => {
  const { bytes } = await exportedBoard();
  await page.addInitScript(() => {
    const native = window.Worker;
    let blocked = true;
    Object.defineProperty(window, "Worker", {
      value: class extends native {
        constructor(url: string, opts?: WorkerOptions) {
          super(url, opts);
          if (!url.includes("/restore.js") || !blocked) return;
          blocked = false;
          this.postMessage = () => queueMicrotask(() => this.dispatchEvent(new Event("error")));
        }
      },
    });
  });
  await page.goto("/");
  await button(page, "Open ZIP").click();
  await choose(page, bytes);
  await expect(dialog(page).getByRole("alert")).toContainText("local ZIP reader");
  await expect(button(page, "Create separate draft")).toHaveCount(0);
  await choose(page, bytes, "retry.zip");
  await expect(button(page, "Create separate draft")).toBeEnabled();
  await button(page, "Cancel").click();
  await expect(frame(page).getByText("Sketch the launch page")).toBeVisible();
});
