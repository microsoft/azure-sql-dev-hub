import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { cardPath } from "../../packages/compiler/model.ts";

const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const text = (p: Page) => p.locator("textarea.text-editor");
const full = (p: Page) => p.locator(".monaco-editor");
const warning = (p: Page) => p.getByText("The full editor is unavailable.", { exact: false });
const file = (p: Page) => p.getByLabel("Project file", { exact: true });
async function open(p: Page) {
  await p.goto("/");
  await expect(p.locator("footer")).toContainText("Running on sample data");
}
async function report(p: Page) {
  if (await button(p, "Workspace tools").isVisible()) {
    await button(p, "Workspace tools").click();
    await button(p, "Diagnostics and privacy").click();
  } else await button(p, "Diagnostics").click();
  const download = p.waitForEvent("download");
  await button(p, "Download diagnostics").click();
  const body = readFileSync(await (await download).path(), "utf8");
  expect(body).not.toMatch(/ReservedDraft|AcceptedEdit|PrivateWorker|oversized|https?:|TaskCard|Monaco-/);
  return JSON.parse(body).events as { action: string; result: string; cause: string }[];
}
async function startLine(p: Page, column = 1) {
  await expect(full(p)).toBeVisible();
  await button(p, "Find in project").click();
  const input = p.getByRole("dialog").getByRole("textbox");
  await input.fill(":1:" + column);
  await input.press("Enter");
  await expect(p.locator(".monaco-editor.focused")).toBeVisible();
}
test("a blocked editor chunk leaves the draft, preview, source tools and saved edits usable", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  let loads = 0;
  await page.route("**/chunks/Monaco-*.js", (route) => {
    loads++;
    return route.abort();
  });
  await open(page);
  const name = page.getByLabel("Business name");
  await name.fill("ReservedDraft");
  await name.press("Enter");
  await button(page, "Code").click();
  await expect(warning(page)).toBeVisible();
  await expect(text(page)).toBeEditable();
  await expect(file(page)).toHaveValue(cardPath);
  const source = await text(page).inputValue();
  await text(page).fill(source.replace("{task.title}", "AcceptedEdit {task.title}"));
  await expect(page.frameLocator("iframe").getByText("AcceptedEdit Sketch the launch page")).toBeVisible();
  await button(page, "Source tools").click();
  await expect(button(page, "Format file")).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "Data").click();
  await button(page, "Code").click();
  await expect(warning(page)).toBeVisible();
  await expect(text(page)).toHaveValue(/AcceptedEdit/);
  expect(loads).toBe(1);
  await expect(page.locator(".save-status")).toHaveText("Saved in this browser");
  const events = await report(page);
  expect(events.filter((e) => e.action === "editorLoad").map((e) => [e.result, e.cause])).toEqual([
    ["fail", "unavailable"],
  ]);
  expect(events.some((e) => e.action === "workspaceError")).toBe(false);
  await page.unroute("**/chunks/Monaco-*.js");
  await page.reload();
  await expect(name).toHaveValue("ReservedDraft");
  await button(page, "Code").click();
  await expect(full(page)).toBeVisible();
  await expect(warning(page)).toHaveCount(0);
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue(/AcceptedEdit/);
  expect(errors).toEqual([]);
});
test("a delayed chunk cannot take the editor back after timeout on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.emulateMedia({ colorScheme: "dark" });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/chunks/Monaco-*.js", async (route) => {
    await hold;
    await route.continue();
  });
  await open(page);
  await button(page, "Workspace tools").click();
  await button(page, "Code").click();
  await text(page).fill("// AcceptedEdit\n" + (await text(page).inputValue()));
  const loaded = page.waitForResponse("**/chunks/Monaco-*.js", { timeout: 30000 });
  await button(page, "Full editor").click();
  await expect(page.getByText("Loading the editor…")).toBeVisible();
  try {
    await expect(warning(page)).toBeVisible({ timeout: 23000 });
  } finally {
    release();
  }
  await loaded;
  await expect(text(page)).toHaveValue(/^\/\/ AcceptedEdit/);
  await expect(full(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    (await new AxeBuilder({ page }).include(".source").withTags(["wcag2a", "wcag2aa"]).analyze()).violations,
  ).toEqual([]);
  await button(page, "Full editor").click();
  await expect(full(page)).toBeVisible();
  await expect(warning(page)).toHaveCount(0);
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue(/^\/\/ AcceptedEdit/);
  const events = await report(page);
  expect(events.filter((e) => e.action === "editorLoad").map((e) => e.cause)).toEqual(["timeout", "none"]);
});

test("an editor worker fault keeps the latest text and starts fresh language workers on retry", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const Native = window.Worker;
    let calls = 0;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name || !String(url).endsWith("/workers/typescript.js")) return;
        document.documentElement.dataset.editorWorkers = String(++calls);
        document.addEventListener(
          "test-editor-worker",
          () => this.dispatchEvent(new ErrorEvent("error", { message: "PrivateWorker", cancelable: true })),
          { once: true },
        );
      }
    };
  });
  await open(page);
  await button(page, "Code").click();
  await expect(page.locator("html")).toHaveAttribute("data-editor-workers", "1");
  await startLine(page);
  await page.keyboard.insertText("// AcceptedEdit\n");
  await page.evaluate(() => document.dispatchEvent(new Event("test-editor-worker")));
  await expect(warning(page)).toBeVisible();
  await expect(text(page)).toHaveValue(/^\/\/ AcceptedEdit/);
  await button(page, "Full editor").click();
  await expect(full(page)).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-editor-workers", "2");
  await expect(warning(page)).toHaveCount(0);
  const events = await report(page);
  expect(events.filter((e) => e.action === "editorWorker").map((e) => e.cause)).toEqual(["unavailable"]);
  expect(events.some((e) => e.action === "workspaceError")).toBe(false);
  expect(errors).toEqual([]);
});

test("a rejected paste is removed from the full editor before another edit or download", async ({ page }) => {
  await open(page);
  await button(page, "Code").click();
  await startLine(page);
  await page.keyboard.insertText("// AcceptedEdit");
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "oversized" + "x".repeat(524288));
    // Firefox does not attach the supplied data to a synthetic clipboard event.
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.activeElement!.dispatchEvent(event);
  });
  await expect(page.getByText("Edit rejected. Keep the file", { exact: false })).toBeVisible();
  await page.keyboard.type(" preserved");
  await page.keyboard.press("Enter");
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue(/^\/\/ AcceptedEdit preserved\nimport/);
  const before = await text(page).inputValue();
  await text(page).fill("x".repeat(524289));
  await expect(text(page)).toHaveValue(before);
  await expect(page.locator(".save-status")).toHaveText("Saved in this browser");
  const events = await report(page);
  expect(events.filter((e) => e.action === "edit" && e.cause === "capacity").length).toBe(2);
  await page.reload();
  await button(page, "Code").click();
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue(before);
});

test("after a rejected edit Monaco restores the accepted selection and respects the UTF-8 byte limit", async ({
  page,
}) => {
  await open(page);
  await button(page, "Code").click();
  await button(page, "Text editor").click();
  const original = await text(page).inputValue();
  const prefix = "//é\n";
  const room = 524288 - Buffer.byteLength(original + "\n/**/" + prefix);
  const near = original + "\n/*" + "a".repeat(room) + "*/";
  await text(page).fill("//\n" + near);
  await button(page, "Full editor").click();
  await startLine(page, 3);
  const prevented = await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "a界");
    const event = new Event("paste", { cancelable: true, bubbles: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    return !document.activeElement!.dispatchEvent(event);
  });
  expect(prevented).toBe(true);
  // Each insertion is small enough to pass the paste guard. Only checking
  // the complete document distinguishes the rejected and accepted edits.
  await page.keyboard.insertText("界");
  await expect(page.getByText("Edit rejected. Keep the file", { exact: false })).toBeVisible();
  await page.keyboard.insertText("é");
  await button(page, "Text editor").click();
  const actual = await text(page).inputValue();
  expect(actual.slice(0, 16)).toBe((prefix + near).slice(0, 16));
  expect(Buffer.byteLength(actual)).toBe(524288);
  expect(actual === prefix + near).toBe(true);
  const events = await report(page);
  expect(events.filter((e) => e.action === "edit" && e.cause === "capacity").length).toBe(2);
  await expect(page.locator(".save-status")).toHaveText("Saved in this browser");
});

test("a failing editor component cannot unlock generated files or disable the draft", async ({ page }) => {
  await page.route("**/chunks/Monaco-*.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: 'export default function Broken() { throw new Error("PrivateWorker"); }',
    }),
  );
  await open(page);
  await button(page, "Code").click();
  await expect(warning(page)).toBeVisible();
  await file(page).selectOption("db/generated/views.sql");
  await expect(text(page)).not.toBeEditable();
  await expect(text(page)).toHaveValue(/CREATE OR ALTER VIEW/);
  await file(page).selectOption(cardPath);
  await expect(text(page)).toBeEditable();
  const original = await text(page).inputValue();
  const invalid = await text(page).evaluate((el: HTMLTextAreaElement) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(el, "//PrivateWorker\0");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return el.value.includes("\0");
  });
  expect(invalid).toBe(false);
  await expect(page.getByText("Edit rejected. Use valid text", { exact: false })).toBeVisible();
  await expect(text(page)).toHaveValue(original);
  const events = await report(page);
  expect(events.some((e) => e.action === "editorLoad" && e.cause === "runtime")).toBe(true);
  expect(events.some((e) => e.action === "edit" && e.cause === "validation")).toBe(true);
});
