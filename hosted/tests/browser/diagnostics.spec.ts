import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const unexpected = (page: Page) =>
  page.evaluate(() =>
    window.dispatchEvent(
      new ErrorEvent("error", {
        message: "PrivateErrorMarker",
        filename: "https://example.org/private-data",
      }),
    ),
  );
const accessible = async (page: Page) => {
  const results = await new AxeBuilder({ page })
    .setLegacyMode()
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    results.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
};
test("filter failures, inspect an error without source text and keep the complete diagnostic download", async ({
  page,
  browserName,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/metrics")) sent.push("metric");
  });
  await page.goto("/");
  await expect(page.frameLocator("iframe").getByText("Sketch the launch page")).toBeVisible();
  await button(page, "Code").click();
  await button(page, "Text editor").click();
  await page.locator("textarea.text-editor").fill("const PrivateDraftMarker = <");
  await expect(page.locator(".problems .error")).toBeVisible();
  await unexpected(page);
  await page.locator("footer").getByRole("button", { name: "Diagnostics" }).click();
  const log = page.getByRole("region", { name: "Recent activity" });
  const filter = log.getByLabel("Show events");
  await expect(log).toContainText("Simulation");
  await expect(log.locator("summary")).toHaveCount(6);
  await button(page, "Older events").click();
  await expect(log).toContainText("Check starter");
  await button(page, "Newer events").click();
  await filter.selectOption("problems");
  await expect(log.locator("summary")).toHaveCount(2);
  await expect(log).not.toContainText(/PrivateDraftMarker|PrivateErrorMarker|private-data|https?:/);
  const first = log.locator("summary").first();
  await first.press("Enter");
  await expect(log).toContainText("workspaceError");
  await expect(log.getByText(/Download a copy before reloading/)).toBeVisible();
  await first.press("Space");
  const last = log.locator("summary").last();
  await last.click();
  await expect(log.getByText(/Review Problems in Code/)).toBeVisible();
  await expect(log.getByText(/compile · fail · syntax/)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 668 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await page.getByRole("dialog").evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  if (browserName === "chromium") await accessible(page);
  await unexpected(page);
  await expect(log.locator("summary")).toHaveCount(2);
  await button(page, "Refresh events").click();
  await expect(log.locator("summary")).toHaveCount(3);
  await filter.selectOption("azure");
  await expect(log.getByRole("status")).toHaveText("No matching events");
  const pending = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const raw = readFileSync(await (await pending).path(), "utf8");
  expect(raw).not.toMatch(
    /PrivateDraftMarker|PrivateErrorMarker|private-data|https?:|Review Problems|components\//,
  );
  expect(JSON.parse(raw).events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ action: "package", result: "pass" }),
      expect.objectContaining({ action: "compile", result: "fail", cause: "syntax" }),
      expect.objectContaining({ action: "workspaceError", result: "fail" }),
    ]),
  );
  expect(sent).toEqual([]);
});

test("a brief uses the same in-memory history, keeps the idea private and restores focus", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto("/?intent=brief&template=custom");
  await page.getByLabel("What should it do?").fill("PrivateTestMarker. Build a roster for workshops.");
  await button(page, "Review files").click();
  await expect(page.locator("pre:visible")).toContainText("PrivateTestMarker");
  await page.getByText("Diagnostics and local data").click();
  const open = button(page, "Inspect recent events");
  await open.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Brief diagnostics" });
  await expect(dialog).toContainText("Review project brief");
  await expect(dialog).not.toContainText("PrivateTestMarker");
  await dialog.getByLabel("Show events").selectOption("problems");
  await expect(dialog.getByRole("status")).toHaveText("No matching events");
  expect(await dialog.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  if (browserName === "chromium") await accessible(page);
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await expect(page.locator("pre:visible")).toContainText("PrivateTestMarker");
});
