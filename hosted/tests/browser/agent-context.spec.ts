import { sites } from "./origins.ts";
import { expect, test, type Page } from "@playwright/test";
const dialog = (page: Page) => page.locator("dialog[open]");
const go = (page: Page, name: string) => page.locator("nav.tabs>button").filter({ hasText: name }).click();
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const goal = (page: Page) => dialog(page).getByLabel("Task for the agent");
const close = (page: Page) => dialog(page).getByRole("button", { name: "Close", exact: true }).click();
async function start(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      (!sites.includes(r.url()) || r.method() !== "GET" || r.url().includes("/api/"))
    )
      sent.push(r.url());
  });
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  return sent;
}

test("select an app part, preserve the user's draft across tools and replace it only on request", async ({
  page,
}) => {
  const sent = await start(page);
  await page.locator("#component").selectOption("editor");
  await button(page, "Ask an agent about this").click();
  await expect(goal(page)).toHaveValue(/components\/TaskEditor\.tsx/);
  await expect(dialog(page)).toContainText("Selected · Task form");
  const original = "Keep my custom instructions in this tab";
  await goal(page).fill(original);
  await dialog(page).getByLabel("Where to work").selectOption("codex");
  await close(page);
  await page.locator("#component").selectOption("header");
  await button(page, "Ask an agent about this").click();
  await expect(goal(page)).toHaveValue(original);
  await button(page, "Use this suggestion").click();
  await expect(goal(page)).toHaveValue(/screens\/Board\.tsx/);
  await expect(dialog(page).getByLabel("Where to work")).toHaveValue("codex");
  await button(page, "Undo example").click();
  await expect(goal(page)).toHaveValue(original);
  await close(page);
  await page.reload();
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await button(page, "Ask an agent about this").click();
  await expect(goal(page)).toHaveValue(/components\/TaskCard\.tsx/);
  expect(sent).toEqual([]);
});

test("suggest the selected field and endpoint without copying display values, sample rows or queries", async ({
  page,
}) => {
  const sent = await start(page);
  await go(page, "Data");
  await page.getByLabel("Label", { exact: true }).fill("Private label");
  await page.getByLabel("Column name", { exact: true }).fill("customerRef");
  await button(page, "Apply field").click();
  await page.getByLabel("Field for the agent").selectOption("customerRef");
  await button(page, "Ask an agent about this field").click();
  await expect(goal(page)).toHaveValue(/tasks\.customerRef/);
  await expect(goal(page)).not.toHaveValue(/Private label|Sketch the launch page/);
  await close(page);
  await button(page, "Members").click();
  await expect(page.getByLabel("Field for the agent")).toHaveValue("");
  await button(page, "Ask an agent about this table").click();
  await expect(goal(page)).toHaveValue(/members/);
  await close(page);
  await go(page, "API");
  await page.getByRole("row").filter({ hasText: "GET /api/projects" }).getByRole("button").click();
  await page.getByLabel("Path and query").fill("/api/projects?$filter=name eq 'Confidential'");
  await button(page, "Ask an agent about this API").click();
  await expect(goal(page)).toHaveValue(/GET \/api\/projects/);
  await expect(goal(page)).not.toHaveValue(/filter|Confidential/);
  await close(page);
  await button(page, "POST /api/task-commands").click();
  await button(page, "Ask an agent about this").click();
  await expect(goal(page)).toHaveValue(/POST \/api\/task-commands/);
  await expect(dialog(page).getByLabel("Acceptance examples")).toHaveValue(/conflict/);
  expect(sent).toEqual([]);
});

test("the repair request names a reviewed file without copying the compiler diagnostic", async ({ page }) => {
  const sent = await start(page);
  await go(page, "Code");
  await button(page, "Ask about this file").click();
  await expect(goal(page)).toHaveValue(/TaskCard\.tsx/);
  await close(page);
  await button(page, "Text editor").click();
  const editor = page.locator("textarea.text-editor");
  await editor.fill((await editor.inputValue()) + "\nconst privateDraftValue = ;");
  await button(page, "Ask agent to fix").click();
  await expect(dialog(page)).toContainText("including errors");
  await expect(goal(page)).toHaveValue(/Fix .*TaskCard\.tsx near line \d+/);
  await expect(goal(page)).not.toHaveValue(/privateDraftValue|Unexpected|error:/i);
  expect(sent).toEqual([]);
});
