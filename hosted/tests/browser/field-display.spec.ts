import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import AxeBuilder from "@axe-core/playwright";
import { modelPath, getModel, uiRoot } from "../../packages/compiler/model.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";

const btn = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const dialog = (p: Page) => p.getByRole("dialog");
const name = (p: Page) => dialog(p).getByLabel("Display label");
const card = (p: Page) => dialog(p).getByLabel("Show on the task card");
async function download(p: Page) {
  const pending = p.waitForEvent("download");
  await p.locator("footer").getByRole("button", { name: "Download project", exact: true }).click();
  const files = unzipSync(readFileSync(await (await pending).path()));
  return Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strFromU8(content)]));
}
test("change a custom display label and card in one edit, keeping the SQL contract and every other file", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await page.locator("nav.tabs").getByRole("button", { name: "Data", exact: true }).click();
  await page.getByLabel("Label", { exact: true }).fill("Project reference");
  await btn(page, "Apply field").click();
  const before = await download(page);
  await btn(page, "Project reference").click();
  await btn(page, "Edit display").click();
  await expect(name(page)).toBeFocused();
  await expect(btn(page, "Apply display changes")).toBeDisabled();
  await name(page).fill("Title");
  await expect(name(page)).toHaveAttribute("aria-invalid", "true");
  await expect(btn(page, "Apply display changes")).toBeDisabled();
  await name(page).fill("Private label");
  await btn(page, "Back to field").click();
  await expect(btn(page, "Edit display")).toBeFocused();
  await btn(page, "Edit display").click();
  await expect(name(page)).toHaveValue("Project reference");
  await name(page).fill("  Re\u0301fe\u0301rence client  ");
  await card(page).uncheck();
  await expect(dialog(page)).toContainText("No SQL changes");
  await dialog(page).getByText("Review file changes").click();
  await expect(dialog(page).locator(".diff")).toHaveCount(2);
  await expect(dialog(page)).not.toContainText("ALTER TABLE");
  await btn(page, "Apply display changes").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: "Référence client" })).toContainText(
    "projectReference",
  );
  const after = await download(page);
  expect(changedPaths(before, after)).toEqual([uiRoot + "generated/model.ts", modelPath]);
  expect(getModel(after).fields).toEqual([
    { id: "projectReference", label: "Référence client", kind: "shortText", card: false },
  ]);
  await btn(page, "Undo").click();
  await expect(btn(page, "Project reference")).toBeVisible();
  expect(changedPaths(before, await download(page))).toEqual([]);
  await btn(page, "Redo").click();
  await expect(btn(page, "Référence client")).toBeVisible();
  await expect(page.locator(".save-status")).toHaveText("Saved in this browser");
  await btn(page, "Diagnostics").click();
  const file = page.waitForEvent("download");
  await btn(page, "Download diagnostics").click();
  const raw = readFileSync(await (await file).path(), "utf8");
  expect(raw).not.toMatch(/Project reference|projectReference|Référence client|Private label/i);
  expect(JSON.parse(raw).events.filter((e: { action: string }) => e.action === "fieldDisplay")).toHaveLength(
    1,
  );
  await page.keyboard.press("Escape");
  await page.reload();
  const frame = page.frameLocator("iframe[title='Sample app']");
  const checkbox = page.locator(".inspector").getByLabel("Référence client", { exact: true });
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await frame.getByText("Sketch the launch page").click();
  await expect(frame.getByLabel("Référence client")).toBeVisible();
});

test("review a long display change on a phone and dismiss it without changing the field", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await page.locator("nav.phone").getByRole("button", { name: "Data" }).click();
  const long = "a".repeat(60);
  await page.getByLabel("Label", { exact: true }).fill(long);
  await btn(page, "Apply field").click();
  const trigger = btn(page, "Inspect " + long);
  await trigger.click();
  await btn(page, "Edit display").click();
  await name(page).fill("β".repeat(60));
  await card(page).uncheck();
  await dialog(page).getByText("Review file changes").click();
  await expect(dialog(page).locator(".diff")).toHaveCount(2);
  expect(await dialog(page).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    (await new AxeBuilder({ page }).include("dialog").withTags(["wcag2a", "wcag2aa"]).analyze()).violations,
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await btn(page, "Edit display").click();
  await expect(name(page)).toHaveValue(long);
  await expect(card(page)).toBeChecked();
});
