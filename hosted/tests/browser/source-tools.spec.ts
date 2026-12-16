import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { cardPath, uiRoot } from "../../packages/compiler/model.ts";

const field = (p: Page) => p.locator("textarea.text-editor");
const file = (p: Page) => p.getByLabel("Project file", { exact: true });
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const dialog = (p: Page) => p.getByRole("dialog");
const selected = (p: Page) =>
  field(p).evaluate((e: HTMLTextAreaElement) => e.value.slice(e.selectionStart, e.selectionEnd));
async function position(p: Page, word: string) {
  return field(p).evaluate((e: HTMLTextAreaElement, word) => {
    const at = e.value.lastIndexOf(word);
    if (at < 0) throw Error("Missing test position");
    e.focus();
    e.setSelectionRange(at, at);
    return at;
  }, word);
}
async function open(p: Page, full = false) {
  await p.goto("/");
  await expect(p.locator("footer")).toContainText("Running on sample data");
  await button(p, "Code").click();
  if (!full) await button(p, "Text editor").click();
}
async function inspect(p: Page) {
  await button(p, "Diagnostics").click();
  const file = p.waitForEvent("download");
  await button(p, "Download diagnostics").click();
  const text = readFileSync(await (await file).path(), "utf8");
  expect(text).not.toMatch(/PrivateNumber|BadSource|TaskCard|displayDate|board\.ts|src\/data|https?:/);
  return JSON.parse(text).events;
}
test("navigate between source, generated declarations and the original cursor without downloading declarations", async ({
  page,
}) => {
  const loaded: string[] = [];
  page.on("request", (r) => {
    if (/\/ui-types\.json|\/workers\/format.js/.test(r.url())) loaded.push("unexpected");
  });
  await open(page);
  const initial = await position(page, "displayDate");
  await field(page).press("F12");
  await expect(file(page)).toHaveValue(uiRoot + "data/board.ts");
  await expect(field(page)).toBeFocused();
  expect(await selected(page)).toBe("displayDate");
  await button(page, "Source tools").click();
  await expect(button(page, "Format file")).toHaveCount(0);
  await page.getByRole("button", { name: /Back to TaskCard.tsx/ }).click();
  await expect(file(page)).toHaveValue(cardPath);
  await expect(field(page)).toBeFocused();
  expect(await field(page).evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe(initial);
  await position(page, "model");
  await button(page, "Source tools").click();
  await button(page, "Go to definition").click();
  await expect(file(page)).toHaveValue(uiRoot + "generated/model.ts");
  expect(await selected(page)).toBe("model");
  await file(page).selectOption(cardPath);
  await position(page, "button");
  await field(page).press("F12");
  await expect(dialog(page)).toContainText("No local definition");
  await page.keyboard.press("Escape");
  expect(loaded).toEqual([]);
  const events = await inspect(page);
  expect(events).toContainEqual(expect.objectContaining({ action: "definition", result: "pass" }));
  expect(events).toContainEqual(
    expect.objectContaining({ action: "definition", result: "blocked", cause: "unsupported" }),
  );
});
test("a full editor selection opens the declaration in the same draft", async ({ page }) => {
  await open(page, true);
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await page.keyboard.press("Control+Shift+f");
  await dialog(page).getByRole("textbox").fill("displayDate");
  await dialog(page).getByRole("textbox").press("Enter");
  await expect(page.locator(".monaco-editor.focused")).toBeVisible();
  await button(page, "Source tools").click();
  await button(page, "Go to definition").click();
  await expect(file(page)).toHaveValue(uiRoot + "data/board.ts");
  await expect(page.locator(".monaco-editor.focused")).toBeVisible();
  await button(page, "Text editor").click();
  expect(await selected(page)).toBe("displayDate");
});
test("format on demand, review the difference, keep or apply, then undo separately", async ({
  page,
  browserName,
}) => {
  const loaded: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/workers/format.js")) loaded.push(r.method() + " " + new URL(r.url()).pathname);
    if (/PrivateNumber|TaskCard|%2[fF]src/.test(decodeURIComponent(r.url())) || r.postData())
      loaded.push("unexpected");
  });
  await open(page);
  const changed = (await field(page).inputValue()) + "\nconst PrivateNumber=2";
  await field(page).fill(changed);
  expect(loaded).toEqual([]);
  await field(page).press("Alt+Shift+f");
  await expect(dialog(page).locator(".diff")).toContainText("+ const PrivateNumber = 2;");
  expect(loaded[0]).toBe("GET /workers/format.js");
  await expect(field(page)).toHaveValue(changed);
  await button(page, "Keep original").click();
  await expect(field(page)).toHaveValue(changed);
  await button(page, "Source tools").click();
  await button(page, "Format file").click();
  await expect(button(page, "Apply formatting")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 660 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await dialog(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await dialog(page).getByText("Full formatted file").click();
  await expect(page.getByLabel("Formatted source")).toHaveValue(/PrivateNumber = 2;/);
  if (browserName === "chromium") {
    const results = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      results.violations.filter((v) => ["serious", "critical"].includes(v.impact ?? "")).map((v) => v.id),
    ).toEqual([]);
  }
  await button(page, "Apply formatting").click();
  await expect(field(page)).toHaveValue(/PrivateNumber = 2;/);
  await button(page, "Undo").click();
  await expect(field(page)).toHaveValue(changed);
  await button(page, "Redo").click();
  await expect(field(page)).toHaveValue(/PrivateNumber = 2;/);
  await page.setViewportSize({ width: 1200, height: 820 });
  await button(page, "Source tools").click();
  await button(page, "Format file").click();
  await expect(dialog(page)).toContainText("already formatted");
  await page.keyboard.press("Escape");
  const events = await inspect(page);
  expect(loaded).not.toContain("unexpected");
  expect(events).toContainEqual(expect.objectContaining({ action: "formatApplied", result: "pass" }));
});
test("cancel a stalled worker, handle a missing worker and drop a review as the draft changes", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    let count = 0;
    window.Worker = class extends Native {
      constructor(url: URL | string, options?: WorkerOptions) {
        if (options?.name === "board-format" && ++count === 2) throw Error("PrivateNumber");
        super(url, options);
        if (options?.name === "board-format" && count === 1) this.postMessage = () => {};
      }
    };
  });
  await open(page);
  const original = await field(page).inputValue();
  const changed = original + "\nconst PrivateNumber=3";
  await field(page).fill(changed);
  await button(page, "Source tools").click();
  await button(page, "Format file").click();
  await expect(dialog(page)).toContainText("Formatting this file");
  await button(page, "Cancel").click();
  await expect(field(page)).toHaveValue(changed);
  await button(page, "Source tools").click();
  await button(page, "Format file").click();
  await expect(dialog(page)).toContainText("could not load");
  await button(page, "Format file").click();
  await expect(button(page, "Apply formatting")).toBeVisible();
  await field(page).evaluate((el: HTMLTextAreaElement) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      el,
      "const BadSource = <",
    );
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(dialog(page)).toHaveCount(0);
  await expect(field(page)).toHaveValue("const BadSource = <");
  await button(page, "Source tools").click();
  await button(page, "Format file").click();
  await expect(dialog(page)).toContainText("Check the syntax");
  await expect(dialog(page)).not.toContainText("BadSource");
  await page.keyboard.press("Escape");
  const events = await inspect(page);
  expect(events).toContainEqual(expect.objectContaining({ action: "format", result: "cancel" }));
  expect(events).toContainEqual(
    expect.objectContaining({ action: "format", cause: "unavailable", result: "fail" }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({ action: "format", cause: "validation", result: "fail" }),
  );
  expect(JSON.stringify(events)).not.toMatch(/formatApplied/);
});
