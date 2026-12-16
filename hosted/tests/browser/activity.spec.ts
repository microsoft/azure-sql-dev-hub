import { sites } from "./origins.ts";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const tab = (p: Page, name: string) =>
  p.locator("nav.tabs").getByRole("button", { name, exact: true }).click();
const frame = (p: Page) => p.frameLocator("iframe[title='Sample app']");
const panel = (p: Page) => p.getByRole("region", { name: "Preview activity" });
const events = (p: Page) => panel(p).getByRole("listitem");
const query = (p: Page) => p.getByLabel("Path and query");
const sample = "Sketch the launch page";
const running = (p: Page) => expect(p.locator("footer")).toContainText("Running on sample data");
async function open(p: Page) {
  await p.goto("/");
  await expect(frame(p).getByText(sample)).toBeVisible();
  await running(p);
}

test("follow a preview save to its equivalent reads, review the seed example and leave no private trace", async ({
  page,
}) => {
  const unexpected: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http")) return;
    if (
      !sites.includes(r.url()) ||
      r.method() !== "GET" ||
      r.url().includes("/api/") ||
      r.url().includes("sentinel")
    )
      unexpected.push(r.url());
  });
  await open(page);
  const app = frame(page);
  await app.getByText(sample).click();
  await app.getByLabel("Title", { exact: true }).fill("edited-row-sentinel");
  await app.getByRole("button", { name: "Save task" }).click();
  await expect(app.getByText("Task saved.")).toBeVisible();
  await tab(page, "API");
  await expect(events(page)).toHaveCount(7);
  await expect(events(page).locator("code")).toHaveText([
    "GET /api/tasks",
    "GET /api/members",
    "GET /api/projects",
    "POST /api/task-commands",
    "GET /api/tasks",
    "GET /api/members",
    "GET /api/projects",
  ]);
  await expect(panel(page)).not.toContainText("sentinel");
  await expect(events(page).nth(3)).toContainText("Receipt · Success");
  const write = panel(page).getByRole("button", { name: /Show example for POST/ });
  await write.focus();
  await write.press("Enter");
  await expect(page.getByRole("heading", { name: "Try request" })).toBeFocused();
  await expect(query(page)).toHaveValue("/api/task-commands");
  await expect(page.getByLabel("Response", { exact: true })).toContainText('"applied"');
  await panel(page)
    .getByRole("button", { name: /Show example for GET/ })
    .first()
    .click();
  await query(page).fill("/api/tasks?$first=3");
  await expect(page.locator(".response")).toContainText(sample);
  await expect(page.locator(".response")).not.toContainText("sentinel");
  await query(page).fill("/api/tasks?$filter=title eq 'query-sentinel'");
  await expect(events(page)).toHaveCount(7);
  await button(page, "Clear activity").click();
  await expect(events(page)).toHaveCount(0);
  await button(page, "Go to preview").click();
  await expect(app.getByText("edited-row-sentinel")).toBeVisible();
  await app.getByRole("button", { name: "Refresh board" }).click();
  await expect(app.getByText("Board refreshed.")).toBeVisible();
  await tab(page, "API");
  await expect(events(page)).toHaveCount(3);
  await page.locator("footer").getByRole("button", { name: "Diagnostics" }).click();
  const download = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  expect(readFileSync(await (await download).path(), "utf8")).not.toMatch(/sentinel|task saved|\/api\//i);
  expect(unexpected).toEqual([]);
});

test("a stale fixture edit shows a conflict without claiming a successful sample change", async ({
  page,
}) => {
  await open(page);
  const app = frame(page);
  await app.getByText(sample).click();
  // Simulate another editor updating the task while this form is open.
  await app.locator("body").evaluate(() => {
    const w = window as Window & { boardSample?: { board: { tasks: { version: number }[] } } };
    if (!w.boardSample) throw Error("Missing fixture");
    for (const task of w.boardSample.board.tasks) task.version++;
  });
  await app.getByRole("button", { name: "Save task" }).click();
  await expect(app.getByText(/This task changed/)).toBeVisible();
  await app.getByRole("button", { name: "Close", exact: true }).click();
  await tab(page, "API");
  await expect(events(page)).toHaveCount(4);
  await expect(events(page).first()).toContainText("Receipt · Conflict");
  await events(page).first().getByRole("button").click();
  await expect(page.locator(".response")).toContainText("version_conflict");
  await expect(page.locator(".api-page .inspector")).toContainText("201 · Simulated response");
  await expect(page.locator(".api-page .inspector")).toContainText("The task changed");
  await button(page, "Validation").click();
  await expect(page.locator(".response")).toContainText("invalid_request");
  await expect(page.locator(".api-page .inspector")).toContainText("201 · Simulated response");
  await tab(page, "Changes");
  await expect(page.getByText(/0 changes to sample rows/)).toBeVisible();
  await tab(page, "Design");
  await button(page, "Reset sample data").click();
  await tab(page, "API");
  await expect(events(page)).toHaveCount(3);
  await expect(panel(page)).not.toContainText("POST");
  await button(page, "Go to preview").click();
  await button(page, "Pause preview").click();
  await tab(page, "API");
  await expect(events(page)).toHaveCount(0);
  await expect(panel(page)).toContainText("Resume the preview");
});

test("exclude extra payloads and commands even from the genuine frame and bound the activity window", async ({
  page,
}) => {
  await open(page);
  const app = frame(page);
  await app.locator("body").evaluate(() => {
    const event = { v: 1, type: "request", method: "GET", path: "/api/tasks", status: 200 };
    for (const detail of [
      { ...event, payload: "private" },
      { ...event, path: "/api/tasks?$first=5" },
      { ...event, path: "/api/task-commands" },
      { ...event, type: "fixture.changed", entity: "tasks", id: 123 },
      { ...event, type: "load", buildId: 8, js: "dummy", css: "" },
      { ...event, type: "error", message: "bad" },
      null,
    ])
      window.dispatchEvent(new CustomEvent("board:request", { detail }));
  });
  await app.getByRole("button", { name: "Refresh board" }).click();
  await expect(app.getByText("Board refreshed.")).toBeVisible();
  await tab(page, "API");
  await expect(events(page)).toHaveCount(6);
  await expect(events(page).first()).toContainText("#6");
  await running(page);
  await tab(page, "Design");
  for (let i = 0; i < 7; i++) await app.getByRole("button", { name: "Refresh board" }).click();
  await tab(page, "API");
  await expect(events(page).first()).toContainText("#27");
  await expect(events(page)).toHaveCount(24);
  await expect(events(page).last()).toContainText("#4");
  await tab(page, "Design");
  await button(page, "Use grape").click();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "grape");
  await tab(page, "API");
  await expect(events(page)).toHaveCount(3);
});

test("from Data, match the selected API and its SQL definition in both editors at small and large widths", async ({
  page,
  browserName,
}) => {
  await open(page);
  await tab(page, "Data");
  await button(page, "Members").click();
  await button(page, "app.v_members").click();
  await expect(query(page)).toHaveValue("/api/members");
  await button(page, "View SQL for app.v_members").click();
  await expect(page.getByLabel("Project file")).toHaveValue("db/generated/views.sql");
  await expect(page.locator(".monaco-editor.focused")).toBeVisible();
  await button(page, "Text editor").click();
  const editor = page.locator("textarea.text-editor");
  await expect(editor).toBeFocused();
  const selected = () =>
    editor.evaluate((el) => {
      const t = el as HTMLTextAreaElement;
      return t.value.slice(t.selectionStart).split("\n")[0];
    });
  expect(await selected()).toContain("VIEW app.v_members");
  await tab(page, "Data");
  await button(page, "Projects").click();
  await button(page, "app.v_projects").click();
  await expect(query(page)).toHaveValue("/api/projects");
  await page.locator(".trace").getByRole("button", { name: "GET /api/tasks" }).click();
  await expect(query(page)).toHaveValue(/^\/api\/tasks/);
  await page.emulateMedia({ colorScheme: "dark" });
  for (const width of [1024, 861, 741, 520, 320]) {
    await page.setViewportSize({ width, height: 711 });
    for (const css of [".endpoint-table", ".api-activity", ".activity-list", ".api-page"])
      expect(
        await page.locator(css).evaluate((el) => el.scrollWidth <= el.clientWidth),
        css + " at " + width,
      ).toBe(true);
  }
  if (browserName === "chromium") {
    const report = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      report.violations.filter((v) => ["serious", "critical"].includes(v.impact || "")).map((v) => v.id),
    ).toEqual([]);
  }
  await button(page, "POST /api/task-commands").click();
  await button(page, "View SQL for app.task_command").click();
  await expect(editor).toBeFocused();
  expect(await selected()).toContain("PROCEDURE app.task_command");
});
