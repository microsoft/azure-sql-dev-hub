import { sites } from "./origins.ts";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";

const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const running = (p: Page) => expect(p.locator("footer")).toContainText("Running on sample data");
const modal = (p: Page) => p.getByRole("dialog");
const text = (p: Page) => p.locator("textarea.text-editor");
const types = "**/ui-types.json";
const checkTime = { timeout: 35000 };
test.setTimeout(90000);
async function editor(p: Page) {
  await p.goto("/");
  await running(p);
  await button(p, "Code").click();
  await expect(p.locator(".view-line").first()).toContainText("import");
  await button(p, "Text editor").click();
  return text(p).inputValue();
}
async function events(p: Page) {
  await p.locator("footer").getByRole("button", { name: "Diagnostics", exact: true }).click();
  const downloading = p.waitForEvent("download");
  await button(p, "Download diagnostics").click();
  const output = readFileSync(await (await downloading).path(), "utf8");
  expect(output).not.toMatch(/unrecognizedSetting|TS2339|TaskCard|private-marker|http|column/);
  return JSON.parse(output).events.filter((e: { action: string }) => e.action === "typeCheck") as {
    result: string;
    cause: string;
    durationMs: number;
  }[];
}

test("opt-in source check finds a type error behind a healthy preview and jumps to the exact edit on a phone", async ({
  page,
  browserName,
}) => {
  const loads: string[] = [];
  const unexpected: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http")) return;
    if (r.url().includes("ui-types")) loads.push(r.url());
    if (
      !sites.includes(r.url()) ||
      r.method() !== "GET" ||
      r.postData() ||
      r.url().includes("/api/") ||
      r.url().includes("unrecognizedSetting")
    )
      unexpected.push(r.url());
  });
  const original = await editor(page);
  const broken = original.replace("{task.title}", "{model.unrecognizedSetting}");
  await text(page).fill(broken);
  await expect(
    page.frameLocator("iframe[title='Sample app']").getByText("Sketch the launch page"),
  ).toHaveCount(0);
  await running(page);
  expect(loads).toEqual([]);
  await button(page, "Check types").click();
  const issue = modal(page).locator(".type-jump");
  await expect(issue).toContainText("TS2339", checkTime);
  await expect(issue).toContainText("TaskCard.tsx");
  await expect(issue).toContainText("unrecognizedSetting");
  expect(loads).toEqual([sites.workspace + "/ui-types.json"]);
  await page.setViewportSize({ width: 320, height: 675 });
  expect(await modal(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (browserName === "chromium") {
    const report = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      report.violations.filter((v) => ["critical", "serious"].includes(v.impact || "")).map((v) => v.id),
    ).toEqual([]);
  }
  await issue.focus();
  await issue.press("Enter");
  await expect(text(page)).toBeFocused();
  expect(await text(page).evaluate((node) => (node as HTMLTextAreaElement).selectionStart)).toBe(
    broken.indexOf("unrecognizedSetting"),
  );
  await expect(page.locator(".problems")).toContainText("TS2339");
  await page.setViewportSize({ width: 1440, height: 940 });
  await button(page, "Publish").click();
  await expect(modal(page)).toContainText("browser found type errors");
  await page.keyboard.press("Escape");
  await text(page).fill(original);
  await expect(button(page, "Check types")).toBeVisible();
  await expect(page.locator(".problems")).not.toContainText("TS2339");
  await button(page, "Project").click();
  await button(page, "Run checks").click();
  await expect(button(page, "Types passed")).toBeVisible(checkTime);
  await expect(page.getByText("Pass on sample data")).toHaveCount(5);
  const checks = await events(page);
  expect(checks.map((x) => [x.result, x.cause])).toEqual([
    ["fail", "validation"],
    ["pass", "none"],
  ]);
  expect(checks.every((x) => x.durationMs > 0)).toBe(true);
  expect(unexpected).toEqual([]);
});

test("dynamic field hints open Data, then regenerated task types clear the advice", async ({ page }) => {
  const initial = await editor(page);
  await text(page).fill(initial.replace("{task.title}", "{task.ticketRef}"));
  await button(page, "Check types").click();
  await expect(modal(page)).toContainText("No type errors", checkTime);
  await expect(modal(page).getByRole("list", { name: "Task fields to review" })).toContainText("ticketRef");
  await button(page, "Done").click();
  await button(page, "Review field names").click();
  await button(page, "Open Data").click();
  await page.getByLabel("Label", { exact: true }).fill("Ticket ref");
  await expect(page.getByLabel("Column name", { exact: true })).toHaveValue("ticketRef");
  await button(page, "Apply field").click();
  await button(page, "Code").click();
  await button(page, "Check types").click();
  await expect(modal(page)).toContainText("No type errors", checkTime);
  await expect(modal(page).getByText("Check task fields")).toHaveCount(0);
  await button(page, "Done").click();
  await expect(button(page, "Types passed")).toBeVisible();
});

test("a stale, oversize or missing library fails closed and can be retried", async ({ page }) => {
  let attempt = 0;
  await page.route(types, (route) => {
    attempt++;
    if (attempt === 1) return route.fulfill({ contentType: "application/json", body: "{}" });
    if (attempt === 2)
      return route.fulfill({ contentType: "application/json", body: " ".repeat(2 * 1024 * 1024 + 1) });
    return route.abort("failed");
  });
  await editor(page);
  await button(page, "Check types").click();
  for (let i = 1; i <= 3; i++) {
    await expect(modal(page)).toContainText(i === 3 ? "Couldn’t load" : "does not match", checkTime);
    expect(attempt).toBe(i);
    if (i === 3) await page.unroute(types);
    await button(page, "Run again").click();
  }
  await expect(modal(page)).toContainText("No type errors", checkTime);
  await button(page, "Done").click();
  expect((await events(page)).map((e) => e.cause)).toEqual(["integrity", "integrity", "network", "none"]);
});

test("stop a busy worker and drop old findings immediately when the draft changes", async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name === "board-types") this.postMessage = () => {};
      }
    };
  });
  const original = await editor(page);
  await button(page, "Check types").click();
  await button(page, "Cancel check").click();
  await expect(modal(page)).toContainText("Type check stopped.");
  await button(page, "Run again").click();
  await button(page, "Continue editing").click();
  await text(page).fill(original + "\n// private-marker");
  await expect(button(page, "Check types")).toBeVisible();
  expect((await events(page)).map((e) => e.result)).toEqual(["cancel", "cancel"]);
});

test("a damaged model routes directly to repair before a type worker can run", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("ui-types.json")) requests.push(r.url());
  });
  await editor(page);
  await page.getByLabel("Project file").selectOption("model/app.json");
  const model = await text(page).inputValue();
  await text(page).fill("{");
  await button(page, "Project").click();
  await button(page, "Run checks").click();
  await expect(page.getByText("Pass on sample data")).toHaveCount(0);
  await expect(page.getByText("Repair the model to run the sample checks.")).toBeVisible();
  await button(page, "Model needs repair").click();
  await button(page, "Open model").click();
  await expect(page.getByLabel("Project file")).toHaveValue("model/app.json");
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue("{");
  await text(page).fill(model);
  await expect(button(page, "Check types")).toBeVisible();
  expect(requests).toEqual([]);
});

test("worker startup failure or timeout allows a retry without a false pass", async ({ page }) => {
  await editor(page);
  await page.evaluate(() => {
    const Native = window.Worker;
    let calls = 0;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== "board-types") return;
        if (++calls === 1)
          this.postMessage = () => {
            throw new Error("private-marker");
          };
        else this.postMessage = () => {};
      }
    };
    // The preview also has a 30s deadline. Shorten only the next deadline
    // scheduled by the type worker, after the preview is ready.
    const timer = window.setTimeout.bind(window);
    window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (!calls || delay !== 30000) return timer(fn, delay, ...args);
      return timer(fn, 50, ...args);
    }) as typeof window.setTimeout;
  });
  await button(page, "Check types").click();
  await expect(modal(page)).toContainText("worker stopped");
  await button(page, "Run again").click();
  await expect(modal(page)).toContainText("took too long");
  await button(page, "Done").click();
  await expect(button(page, "Type check unavailable")).toBeVisible();
  expect((await events(page)).map((e) => e.cause)).toEqual(["unavailable", "timeout"]);
});

test("a result opened from Project locates the property in the full editor", async ({ page }) => {
  const initial = await editor(page);
  await text(page).fill(initial.replace("{task.title}", "{model.unrecognizedSetting}"));
  await button(page, "Project").click();
  await button(page, "Run checks").click();
  await expect(button(page, "1 type error")).toBeVisible(checkTime);
  await button(page, "1 type error").click();
  await modal(page).locator(".type-jump").click();
  await expect(page.locator(".monaco-editor.focused")).toBeVisible();
  await page.keyboard.type("custom");
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue(initial.replace("{task.title}", "{model.customunrecognizedSetting}"));
  await expect(button(page, "Check types")).toBeVisible();
});
