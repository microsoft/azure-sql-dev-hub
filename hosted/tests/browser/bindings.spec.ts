import { sites } from "./origins.ts";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { components } from "../../apps/web/agent-context.ts";
import { downloadBoard } from "./desktop.ts";

const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const frame = (p: Page) => p.frameLocator("iframe[title='Sample app']");
const running = (p: Page) => expect(p.locator("footer")).toContainText("Running on sample data");
const text = (p: Page) => p.locator("textarea.text-editor");
const panel = (p: Page) => p.getByRole("dialog");
const warning = (p: Page) => p.locator(".binding-note");
const missing = (source: string) => source.replace(' data-slot="card"', "");
const sample = "Sketch the launch page";

async function editor(p: Page) {
  await p.goto("/");
  await running(p);
  await button(p, "Code").click();
  await expect(p.locator(".view-line").first()).toContainText("import");
  await button(p, "Text editor").click();
  return text(p).inputValue();
}

test("restore a missing marker, select the card, undo and export only the accepted source", async ({
  page,
  browserName,
}) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      (!sites.includes(r.url()) || r.method() !== "GET" || r.url().includes("/api/"))
    )
      requests.push(r.url());
  });
  const original = await editor(page);
  const custom = missing(original).replace("{task.title}", "Kept · {task.title}");
  await text(page).fill(custom);
  const card = frame(page).getByText("Kept · " + sample);
  await expect(card).toBeVisible();
  await expect(warning(page)).toContainText("Selection detached");
  await expect(page.getByRole("heading", { name: "Problems 1" })).toBeVisible();
  await button(page, "Design").click();
  const review = button(page, "Review binding");
  await review.focus();
  await review.press("Enter");
  await expect(panel(page).locator(".diff")).toContainText('data-slot="card"');
  await page.keyboard.press("Escape");
  await expect(review).toBeFocused();
  await review.click();
  if (browserName === "chromium") {
    const audit = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      audit.violations.filter((v) => ["critical", "serious"].includes(v.impact || "")).map((v) => v.id),
    ).toEqual([]);
  }
  await button(page, "Restore binding").click();
  await running(page);
  await expect(frame(page).locator('[data-slot="card"]').first()).toBeVisible();
  await button(page, "Select").click();
  await page.locator("#component").selectOption("header");
  await card.click();
  await expect(page.locator("#component")).toHaveValue("card");
  await expect(warning(page)).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(warning(page)).toContainText("Selection detached");
  await running(page);
  await expect(frame(page).locator('[data-slot="card"]')).toHaveCount(0);
  await button(page, "Redo").click();
  await running(page);
  await expect(card).toBeVisible();
  await button(page, "Project").click();
  await button(page, "Continue in VS Code").click();
  const files = await downloadBoard(page, "Download project");
  expect(files[components.card.path]).toEqual(custom.replace("<button ", '<button data-slot="card" '));
  expect(requests).toEqual([]);
});

test("a custom slot survives model regeneration and an acknowledgment lasts only in this tab", async ({
  page,
}) => {
  const original = await editor(page);
  const custom = original
    .replace('data-slot="card"', 'data-slot={"other"}')
    .replace("{task.title}", "Visible · {task.title}");
  await text(page).fill(custom);
  await expect(warning(page)).toContainText("Check selection");
  await expect(frame(page).getByText("Visible · " + sample)).toBeVisible();
  await button(page, "Review binding").click();
  await expect(button(page, "Restore binding")).toHaveCount(0);
  await button(page, "Keep custom component").click();
  await expect(warning(page)).toContainText("Custom component");
  await expect(page.getByRole("heading", { name: "Problems 0" })).toBeVisible();
  await button(page, "Data").click();
  await page.getByLabel("Label", { exact: true }).fill("Monthly reminder");
  await button(page, "Apply field").click();
  await running(page);
  await button(page, "Design").click();
  await expect(warning(page)).toContainText("Custom component");
  await expect(frame(page).getByText("Monthly reminder · Empty").first()).toBeVisible();
  await page.reload();
  await expect(warning(page)).toContainText("Check selection");
  await button(page, "Review binding").click();
  await button(page, "Open in Code").click();
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue(custom);
  await text(page).fill(missing(original));
  await expect(warning(page)).toContainText("Selection detached");
});

test("restore the header and form independently on a narrow screen", async ({ page }) => {
  await editor(page);
  const file = page.getByLabel("Project file");
  await file.selectOption(components.header.path);
  const header = await text(page).inputValue();
  await text(page).fill(header.replace(' data-slot="header"', ""));
  await expect(warning(page)).toContainText("App header");
  await file.selectOption(components.editor.path);
  const form = await text(page).inputValue();
  await text(page).fill(form.replace('data-slot="editor"', ""));
  await expect(warning(page)).toContainText("Task form");
  await page.setViewportSize({ width: 320, height: 680 });
  await button(page, "Review binding").click();
  await expect(panel(page)).toContainText("Review binding · Task form");
  expect(await panel(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await button(page, "Restore binding").click();
  await expect(text(page)).toHaveValue(/<dialog data-slot="editor"/);
  await file.selectOption(components.header.path);
  await expect(warning(page)).toContainText("App header");
  await button(page, "Review binding").click();
  await button(page, "Restore binding").click();
  await expect(text(page)).toHaveValue(header);
  await running(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await button(page, "Design").click();
  await expect(frame(page).locator("header[data-slot=header]")).toBeVisible();
  await frame(page).getByRole("button", { name: "New task" }).click();
  await expect(frame(page).locator("dialog[data-slot=editor]")).toBeVisible();
});

test("a blocked parser can retry without losing edits or exporting private source to diagnostics", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    let first = true;
    Object.defineProperty(window, "Worker", {
      value: class extends Native {
        constructor(url: string | URL, options?: WorkerOptions) {
          if (options?.name === "board-bindings" && first) {
            first = false;
            throw new Error("privateParserError");
          }
          super(url, options);
        }
      },
    });
  });
  const original = await editor(page);
  const value = missing(original).replace("{task.title}", "PrivateMarker · {task.title}");
  await text(page).fill(value);
  await expect(warning(page)).toContainText("unavailable");
  await running(page);
  await expect(frame(page).getByText("PrivateMarker · " + sample)).toBeVisible();
  await expect(text(page)).toHaveValue(value);
  await button(page, "Try again").click();
  await expect(warning(page)).toContainText("Selection detached");
  await button(page, "Review binding").click();
  await button(page, "Keep custom component").click();
  await button(page, "Review binding").click();
  await button(page, "Restore binding").click();
  await running(page);
  await button(page, "Diagnostics").click();
  const ready = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const report = readFileSync(await (await ready).path(), "utf8");
  expect(report).not.toMatch(/PrivateMarker|privateParserError|data-slot|TaskCard|\\.tsx/);
  const events = JSON.parse(report).events;
  expect(events).toContainEqual(
    expect.objectContaining({ action: "bindingCheck", result: "fail", cause: "unavailable" }),
  );
  for (const action of ["bindingCustom", "bindingRestore"])
    expect(events).toContainEqual(expect.objectContaining({ action, result: "pass" }));
});

test("an earlier worker response cannot offer a patch against newer source", async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    Object.defineProperty(window, "Worker", {
      value: class extends Native {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          if (options?.name !== "board-bindings") return;
          this.addEventListener(
            "message",
            (event: MessageEvent) => {
              event.stopImmediatePropagation();
              document.body.dataset.inspection = "held";
              document.addEventListener(
                "test:deliver",
                () => {
                  this.dispatchEvent(new MessageEvent("message", { data: event.data }));
                  document.body.dataset.inspection = "released";
                },
                { once: true },
              );
            },
            { once: true },
          );
        }
      },
    });
  });
  const original = await editor(page);
  await text(page).fill(missing(original));
  await expect(page.locator("body")).toHaveAttribute("data-inspection", "held");
  const newer = original.replace('data-slot="card"', 'data-slot={"custom"}');
  await text(page).fill(newer);
  await expect(warning(page)).toContainText("Check selection");
  await page.evaluate(() => document.dispatchEvent(new Event("test:deliver")));
  await expect(page.locator("body")).toHaveAttribute("data-inspection", "released");
  await button(page, "Review binding").click();
  await expect(button(page, "Restore binding")).toHaveCount(0);
  await button(page, "Cancel").click();
  await expect(text(page)).toHaveValue(newer);
});
