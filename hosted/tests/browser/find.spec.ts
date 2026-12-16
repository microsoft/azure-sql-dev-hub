import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { cardPath, modelPath } from "../../packages/compiler/model.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dlg = (page: Page) => page.getByRole("dialog");
const text = (page: Page) => page.locator("textarea.text-editor");
const search = (page: Page) => dlg(page).getByRole("textbox");
const file = (page: Page) => page.getByLabel("Project file", { exact: true });
const results = (page: Page) => dlg(page).getByRole("list", { name: "Search results" }).getByRole("button");
const selected = (page: Page) =>
  text(page).evaluate((field: HTMLTextAreaElement) =>
    field.value.slice(field.selectionStart, field.selectionEnd),
  );
async function open(page: Page) {
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  if (!(await button(page, "Code").isVisible())) await button(page, "Workspace tools").click();
  await button(page, "Code").click();
}

test("find a generated file, jump to a line, return to a recent path and navigate the file list from the keyboard", async ({
  page,
}) => {
  await open(page);
  await button(page, "Text editor").click();
  const rail = page.getByRole("complementary", { name: "File explorer" });
  const rows = rail.getByRole("button");
  await rows.first().press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await expect(rows.nth(1)).toHaveAttribute("tabindex", "0");
  await expect(rail.locator('button[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("End");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("Control+p");
  await expect(search(page)).toBeFocused();
  await search(page).fill("views.sql:8:3");
  await expect(results(page)).toHaveCount(1);
  await search(page).press("ArrowDown");
  await expect(results(page).first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(file(page)).toHaveValue("db/generated/views.sql");
  await expect(text(page)).toBeFocused();
  expect(
    await text(page).evaluate((e: HTMLTextAreaElement) => {
      const lines = e.value.slice(0, e.selectionStart).split("\n");
      return [e.readOnly, lines.length, lines.at(-1)!.length + 1];
    }),
  ).toEqual([true, 8, 3]);
  await page.locator(".problems").getByRole("button", { name: modelPath }).click();
  await expect(file(page)).toHaveValue(modelPath);
  await button(page, "Find in project").click();
  await expect(results(page).first()).toContainText("Current");
  await expect(results(page).nth(1)).toContainText("db/generated/views.sql");
  await search(page).fill(":3");
  await search(page).press("Enter");
  await expect(text(page)).toBeFocused();
  expect(
    await text(page).evaluate(
      (e: HTMLTextAreaElement) => e.value.slice(0, e.selectionStart).split("\n").length,
    ),
  ).toBe(3);
  await button(page, "Find in project").click();
  await search(page).press("Escape");
  await expect(button(page, "Find in project")).toBeFocused();
});

test("find exact local draft matches on a phone without recording queries, source or paths", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page);
  await expect(text(page)).toBeVisible();
  const source = await text(page).inputValue();
  await text(page).fill(source + "\n// PrivateMatch[1] PrivateMatch[1]");
  await text(page).press("Control+f");
  await expect(button(page, "This file")).toHaveAttribute("aria-pressed", "true");
  await search(page).fill("privatematch[1]");
  await expect(results(page)).toHaveCount(2);
  await dlg(page).getByLabel("Match case").check();
  await expect(dlg(page)).toContainText("No matches");
  await dlg(page).getByLabel("Match case").uncheck();
  await expect(results(page).first()).toContainText("Ln ");
  await results(page).nth(1).click();
  await expect(text(page)).toBeFocused();
  expect(await selected(page)).toBe("PrivateMatch[1]");
  expect(
    await text(page).evaluate(
      (e: HTMLTextAreaElement) => e.selectionStart === e.value.lastIndexOf("PrivateMatch"),
    ),
  ).toBeTruthy();
  await button(page, "Find in project").click();
  await button(page, "All text").click();
  await search(page).fill("task.title");
  await expect(results(page).first().locator("mark")).toHaveText("task.title");
  expect(await dlg(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(
    await dlg(page)
      .locator("ol")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  if (browserName === "chromium") {
    const report = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      report.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? "")).map((v) => v.id),
    ).toEqual([]);
  }
  await results(page).filter({ hasText: "TaskEditor.tsx" }).first().click();
  await expect(file(page)).toHaveValue(/TaskEditor\.tsx$/);
  await expect(text(page)).toBeFocused();
  expect(await selected(page)).toBe("task.title");
  await page.setViewportSize({ width: 1200, height: 820 });
  await button(page, "Diagnostics").click();
  const got = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const report = readFileSync(await (await got).path(), "utf8");
  expect(report).toContain("findText");
  expect(report).not.toMatch(/PrivateMatch|TaskEditor|TaskCard|task\.title|dab\/ui/i);
});

test("a text match in the full editor selects the token and supports immediate replacement", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await page.keyboard.press("Control+Shift+f");
  await expect(button(page, "All text")).toHaveAttribute("aria-pressed", "true");
  await search(page).fill("task.title");
  await search(page).press("Enter");
  await expect(page.locator(".monaco-editor.focused")).toBeVisible();
  await page.keyboard.type("member");
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue(/<strong>\{member\}<\/strong>/);
});

test("copy the project-relative path on request and select it for manual copy when access is blocked", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let block = false;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (path: string) => {
          if (block) throw Error("Copy denied");
          document.documentElement.dataset.received = path;
          block = true;
        },
      },
    });
  });
  await open(page);
  await expect(page.locator("html")).not.toHaveAttribute("data-received", /.+/);
  await button(page, "Copy file path").click();
  await expect(page.locator("html")).toHaveAttribute("data-received", cardPath);
  await file(page).selectOption(modelPath);
  await button(page, "Copy file path").click();
  await expect(search(page)).toHaveValue(modelPath);
  await expect(search(page)).toBeFocused();
  expect(await search(page).evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd])).toEqual([
    0,
    modelPath.length,
  ]);
  await page.keyboard.press("Escape");
  await expect(button(page, "Copy file path")).toBeFocused();
});
