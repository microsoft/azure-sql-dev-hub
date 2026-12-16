import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { cardPath } from "../../packages/compiler/model.ts";
const dlg = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const go = (p: Page, name: string) =>
  p.locator("nav.tabs").getByRole("button", { name, exact: true }).click();
const choice = (p: Page) => p.getByRole("combobox", { name: "Task field to trace", exact: true });
const file = (p: Page) => p.getByLabel("Project file", { exact: true });
const editor = (p: Page) => p.locator("textarea.text-editor");
const selected = (p: Page) =>
  editor(p).evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
const query = (p: Page) => p.getByLabel("Path and query");
const label = (p: Page) => p.getByLabel("Label", { exact: true });
async function open(p: Page) {
  const writes: string[] = [];
  p.on("request", (request) => {
    if (request.method() !== "GET" || /\/api\//.test(request.url())) writes.push(request.method());
  });
  await p.goto("/");
  await expect(p.locator("footer")).toContainText("Running on sample data");
  return writes;
}
async function checkModal(p: Page) {
  await expect(dlg(p)).toBeVisible();
  expect(await dlg(p).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    (await new AxeBuilder({ page: p }).include("dialog").withTags(["wcag2a", "wcag2aa"]).analyze())
      .violations,
  ).toEqual([]);
}
async function diagnosticActions(page: Page) {
  await button(page, "Diagnostics").click();
  const done = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const text = readFileSync(await (await done).path(), "utf8");
  expect(text).not.toMatch(
    /equipmentTag|Private desk|Sketch the launch page|app\.v_|ALTER TABLE|views\.sql|TaskEditor|\$select/,
  );
  return (JSON.parse(text).events as { action: string }[]).map((e) => e.action);
}
test("review exact additive SQL, inspect the field and try a projected read without sending any data", async ({
  page,
}) => {
  const writes = await open(page);
  await go(page, "Data");
  await label(page).fill("Private desk");
  await page.getByLabel("Column name", { exact: true }).fill("equipmentTag");
  await page.getByLabel("Task card", { exact: true }).uncheck();
  await button(page, "Review SQL changes").click();
  await expect(dlg(page)).toContainText("ALTER TABLE dbo.Tasks ADD [equipmentTag] nvarchar(80) NULL;");
  await dlg(page).getByText("Read changes in app.v_tasks").click();
  await dlg(page).getByText("Write changes in app.task_command").click();
  await expect(dlg(page).locator(".diff")).toHaveCount(3);
  for (const item of await dlg(page).locator(".diff").all())
    await expect(item.locator("pre")).toContainText("equipmentTag");
  await dlg(page).getByRole("button", { name: "Back to field" }).click();
  await expect(button(page, "Review SQL changes")).toBeFocused();
  await expect(page.getByRole("table", { name: "Tasks fields" })).not.toContainText("Private desk");
  await button(page, "Review SQL changes").click();
  await dlg(page).getByRole("button", { name: "Apply field" }).click();
  await expect(dlg(page)).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Tasks sample rows" })).toContainText("equipmentTag");
  await button(page, "Inspect equipmentTag").click();
  await checkModal(page);
  await expect(dlg(page)).toContainText("dbo.Tasks.equipmentTag");
  await expect(dlg(page)).toContainText("0002_equipmentTag.sql");
  await expect(dlg(page)).toContainText("Empty allowed · Form");
  await expect(dlg(page).getByRole("button", { name: "Task card" })).toHaveCount(0);
  await button(page, "Try sample query").click();
  await expect(query(page)).toHaveValue("/api/tasks?$select=id,equipmentTag&$first=3");
  expect(JSON.parse(await page.locator(".response").innerText()).value).toEqual(
    [1, 2, 3].map((id) => ({ id, equipmentTag: null })),
  );
  await expect(choice(page)).toHaveValue("equipmentTag");
  await page.locator(".trace").getByRole("button", { name: "dbo.Tasks.equipmentTag" }).click();
  await button(page, "Add column").click();
  await expect(file(page)).toHaveValue("db/migrations/0002_equipmentTag.sql");
  await expect(page.locator(".monaco-editor.focused")).toBeVisible();
  await button(page, "Text editor").click();
  expect(await selected(page)).toBe("[equipmentTag]");
  await expect(editor(page)).not.toBeEditable();
  await button(page, "Undo").click();
  await go(page, "Data");
  await expect(page.getByRole("table", { name: "Tasks fields" })).not.toContainText("Private desk");
  await button(page, "Redo").click();
  await button(page, "Private desk").click();
  await button(page, "Ask about this field").click();
  await expect(dlg(page).getByLabel("Task for the agent")).toHaveValue(/tasks\.equipmentTag/);
  await expect(dlg(page).getByLabel("Task for the agent")).not.toHaveValue(/Private desk/);
  await page.keyboard.press("Escape");
  const actions = await diagnosticActions(page);
  for (const action of ["fieldImpact", "fieldTrace", "fieldSource", "fieldQuery"])
    expect(actions).toContain(action);
  expect(writes).toEqual([]);
});

test("follow the selected task field from design to API, SQL and customized app source", async ({ page }) => {
  const writes = await open(page);
  await choice(page).selectOption("memberId");
  await page.locator(".trace").getByRole("button", { name: "GET /api/tasks", exact: true }).click();
  await expect(query(page)).toHaveValue("/api/tasks?$select=id,memberId&$first=3");
  await choice(page).selectOption("version");
  await page.locator(".trace").getByRole("button", { name: "GET /api/tasks", exact: true }).click();
  await expect(query(page)).toHaveValue("/api/tasks?$select=id,version&$first=3");
  await page.locator(".trace").getByRole("button", { name: "app.v_tasks", exact: true }).click();
  await expect(page.locator(".monaco-editor.focused")).toBeVisible();
  await button(page, "Text editor").click();
  expect(await selected(page)).toBe("version");
  await file(page).selectOption(cardPath);
  await editor(page).fill("export const TaskCard = () => null;");
  await go(page, "Data");
  await button(page, "title").click();
  await expect(dlg(page)).toContainText("no matching line");
  await dlg(page).getByRole("button", { name: "Task card" }).click();
  await expect(file(page)).toHaveValue(cardPath);
  await button(page, "Text editor").click();
  await expect(editor(page)).toHaveValue("export const TaskCard = () => null;");
  await go(page, "Data");
  await button(page, "version").click();
  await expect(dlg(page)).toContainText("must match the saved version");
  await button(page, "Procedure input").click();
  await expect(file(page)).toHaveValue("db/generated/task-command.sql");
  await button(page, "Text editor").click();
  expect(await selected(page)).toBe("'$.version'");
  expect(writes).toEqual([]);
});

test("inspect the two foreign keys, reference tables and a long field on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ colorScheme: "dark" });
  const writes = await open(page);
  await page.locator("nav.phone").getByRole("button", { name: "Data" }).click();
  await button(page, "Open diagram").click();
  await button(page, "Members · inspect task member").click();
  await expect(dlg(page)).toContainText("Empty allowed");
  await expect(dlg(page)).toContainText("unassigned");
  await page.keyboard.press("Escape");
  await button(page, "Projects · inspect task project").click();
  await expect(dlg(page)).toContainText("Required");
  await page.keyboard.press("Escape");
  await button(page, "Members").click();
  await button(page, "name").click();
  await expect(dlg(page)).toContainText("Read-only API");
  await expect(dlg(page).getByRole("button", { name: "Procedure input" })).toHaveCount(0);
  await button(page, "Create table").click();
  await expect(file(page)).toHaveValue("db/migrations/0001_init.sql");
  expect(await selected(page)).toBe("name");
  const active = await editor(page).evaluate((e: HTMLTextAreaElement) =>
    e.value.slice(0, e.selectionStart).split("\n").at(-1),
  );
  expect(active).toContain("dbo.Members");
  await go(page, "Data");
  const long = "a".repeat(60);
  await label(page).fill(long);
  await page.getByRole("combobox", { name: "Type", exact: true }).selectOption("date");
  await button(page, "Review SQL changes").click();
  await checkModal(page);
  expect(
    await dlg(page)
      .locator(".diff pre")
      .first()
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBe(true);
  await dlg(page).getByRole("button", { name: "Apply field" }).click();
  await button(page, "Inspect " + long).click();
  await checkModal(page);
  await expect(dlg(page)).toContainText("[" + long + "] date NULL");
  await button(page, "Edit form").click();
  expect(await selected(page)).toBe("task[f.id]");
  expect(writes).toEqual([]);
});
