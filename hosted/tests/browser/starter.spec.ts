import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { archive } from "../../packages/contracts/integrity.ts";
import { starter } from "../../scripts/starter.ts";
import { sites } from "./origins.ts";

test("a native ZIP download works without JavaScript and reopens beside an existing draft", async ({
  page,
  browser,
  baseURL,
}) => {
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/?$/);
  const offline = await browser.newContext({
    javaScriptEnabled: false,
    acceptDownloads: true,
    baseURL,
    viewport: { width: 340, height: 720 },
  });
  try {
    const tab = await offline.newPage();
    const requests: string[] = [];
    tab.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await tab.goto("/?draft=11111111-2222-4333-8444-555555555555");
    await tab.getByRole("link", { name: "Get the original task board" }).click();
    const link = tab.getByRole("link", { name: "Download starter ZIP" });
    const path = await link.getAttribute("href");
    expect(path).toMatch(/^\/task-board-[a-f0-9]{64}\.zip$/);
    expect(requests).not.toContain(path);
    const transfer = tab.waitForEvent("download");
    await link.click();
    const file = await transfer;
    expect(file.suggestedFilename()).toBe("task-board.zip");
    const buffer = readFileSync(await file.path());
    const digest = createHash("sha256").update(buffer).digest("hex");
    expect(path).toBe("/task-board-" + digest + ".zip");
    await expect(tab.locator("code[data-digest]")).toHaveText(digest);
    expect(buffer.equals(archive(starter()))).toBe(true);
    expect(
      requests.filter((name) => !["/", "/app.css", "/starter.css", "/starter.html", path].includes(name)),
    ).toEqual([]);
    const headers = (await offline.request.head(path!)).headers();
    expect(headers["content-type"]).toBe("application/zip");
    expect(headers["cache-control"]).toBe("no-store");
    expect((await offline.request.get(sites.preview + path)).status()).toBe(404);
    await page.goto("/");
    await page.getByLabel("Business name").fill("Existing design");
    await page.getByLabel("Business name").press("Enter");
    await expect(page.locator(".save-status")).toContainText("Saved in this browser");
    await page.getByRole("button", { name: "Open ZIP", exact: true }).click();
    const modal = page.getByRole("dialog");
    await modal
      .getByLabel("Project ZIP", { exact: true })
      .setInputFiles({ name: "task-board.zip", buffer, mimeType: "application/zip" });
    await modal.getByRole("button", { name: "Create separate draft" }).click();
    const created = page.context().waitForEvent("page");
    await modal.getByRole("link", { name: "Open restored draft" }).click();
    const copy = await created;
    await expect(copy.getByLabel("Business name")).toHaveValue("Contoso");
    await expect(copy.locator("footer")).toContainText("Running on sample data");
    await expect(page.getByLabel("Business name")).toHaveValue("Existing design");
  } finally {
    await offline.close();
  }
});

test("read the checksum guide at phone width with the editor bundle unavailable", async ({
  page,
  browserName,
}) => {
  await page.route("**/app.js", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("link", { name: "Get the original task board" }).click();
  await expect(page.locator("script,form,iframe")).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 660 });
  await page.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Get-FileHash/)).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    if (browserName === "chromium")
      expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual(
        [],
      );
  }
});
