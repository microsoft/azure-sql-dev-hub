import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";

test("preview an exact decimal, block rounding, edit and clear it without reporting private amounts", async ({
  page,
}) => {
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const frame = page.frameLocator("iframe[title='Sample app']");
  const task = frame.getByText("Sketch the launch page", { exact: true });
  await page.goto("/");
  await expect(task).toBeVisible();
  await page.locator("nav.tabs").getByRole("button", { name: "Data", exact: true }).click();
  await page.getByLabel("Label", { exact: true }).fill("Estimate");
  await page.getByRole("combobox", { name: "Type", exact: true }).selectOption("decimal");
  await expect(page.locator("#decimal-help")).toContainText("decimal(18,2)");
  await click("Apply field");
  await expect(page.getByRole("row", { name: /^Estimate estimate / })).toContainText("decimal(18,2)");
  await click("Design");
  await expect(frame.getByText("Estimate · Empty").first()).toBeVisible();
  await task.click();
  const input = frame.getByRole("textbox", { name: "Estimate", exact: true });
  const save = frame.getByRole("button", { name: "Save task", exact: true });
  const exact = "-9999999999999999.99";
  await input.fill(exact + "5");
  await expect(input).toHaveValue(exact + "5");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAccessibleDescription(/at most 2 decimal places/);
  await expect(save).toBeDisabled();
  await input.press("Enter");
  await expect(input).toBeVisible();
  await input.fill("10000000000000000.00");
  await expect(input).toHaveAccessibleDescription(/16 digits before the point/);
  await input.fill("01.00");
  await expect(input).toHaveAccessibleDescription(/leading zeros/);
  await input.fill(".50");
  await expect(input).toHaveAccessibleDescription(/zero before/);
  await input.fill("1,50");
  await expect(input).toHaveAccessibleDescription(/digits and a period/);
  await input.fill(exact);
  await save.click();
  await expect(frame.getByText("Estimate · " + exact, { exact: true })).toBeVisible();
  await task.click();
  await expect(input).toHaveValue(exact);
  await input.fill("6.1");
  await save.click();
  await expect(frame.getByText("Estimate · 6.10", { exact: true })).toBeVisible();
  await task.click();
  await input.fill("");
  await save.click();
  await expect(frame.getByText("Estimate · 6.10", { exact: true })).toHaveCount(0);
  await task.click();
  await expect(input).toHaveValue("");
  await frame.getByRole("button", { name: "Cancel", exact: true }).click();
  await click("Diagnostics");
  const pending = page.waitForEvent("download");
  await click("Download diagnostics");
  const log = readFileSync(await (await pending).path(), "utf8");
  expect(log).not.toContain(exact);
  expect(log).not.toMatch(/estimate/i);
});

test("read fixed decimal storage and the JSON contract on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.locator("nav.phone").getByRole("button", { name: "Data", exact: true }).click();
  await page.getByLabel("Label", { exact: true }).fill("Amount");
  const kind = page.getByRole("combobox", { name: "Type", exact: true });
  await kind.selectOption("decimal");
  await expect(kind).toHaveAccessibleDescription(/"12.50"/);
  await expect(page.locator("#decimal-help")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const audit = await new AxeBuilder({ page }).exclude("iframe").analyze();
  expect(
    audit.violations.filter((v) => ["serious", "critical"].includes(v.impact || "")).map((v) => v.id),
  ).toEqual([]);
});
