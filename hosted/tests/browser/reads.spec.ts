import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { sites } from "./origins.ts";
import { button, dialog } from "./workflow.ts";

const path = (page: Page) => page.getByLabel("Path and query");
const panel = (page: Page) => page.locator(".inspector").filter({ has: path(page) });
const build = (page: Page) => button(page, "Build a sample query");
const choose = (page: Page, field: string) =>
  dialog(page).getByRole("combobox", { name: field, exact: true });
const rows = (page: Page) => dialog(page).getByRole("textbox", { name: "Rows per page" });
const turn = (page: Page, name: "Next" | "Previous") => button(page, name + " sample page");
const response = async (page: Page) => JSON.parse(await panel(page).locator(".response").innerText());
const tab = (page: Page, name: string) =>
  page.locator("nav.tabs").getByRole("button", { name, exact: true }).click();
async function open(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      (!sites.includes(r.url()) ||
        r.method() !== "GET" ||
        r.url().includes("/api/") ||
        r.postData() ||
        /sample-private|\$filter|\$select/.test(r.url()))
    )
      sent.push(r.method());
  });
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await tab(page, "API");
  return sent;
}
async function audit(page: Page) {
  const report = await new AxeBuilder({ page })
    .setLegacyMode()
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(report.violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
}
async function diagnosticActions(page: Page) {
  await page.locator("footer").getByRole("button", { name: "Diagnostics" }).click();
  const ready = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const raw = readFileSync(await (await ready).path(), "utf8");
  expect(raw).not.toMatch(
    /sample-private|Order name badges|Choose a venue|dueDate|Sketch the launch page|\$select|\$filter|api\/tasks|projectId/i,
  );
  const { events } = JSON.parse(raw);
  return events
    .filter((e: { action: string }) => e.action === "samplePage" || e.action === "sampleQuery")
    .map((e: { action: string }) => e.action);
}
test("build a filtered projection, page without losing keyboard focus and return to the first row on edit", async ({
  page,
  browserName,
}) => {
  const sent = await open(page);
  await expect(panel(page)).toContainText("Rows 1–2 of 9");
  await build(page).click();
  await expect(choose(page, "Filter field")).toHaveValue("status");
  await expect(choose(page, "Equals").locator("option:checked")).toHaveText("doing");
  await choose(page, "Filter field").selectOption("dueDate");
  await choose(page, "Equals").selectOption({ label: "Empty (null)" });
  await expect(choose(page, "Order by").locator("option[value=dueDate]")).toHaveCount(0);
  await choose(page, "Order by").selectOption("id");
  await choose(page, "Direction").selectOption("desc");
  await button(page, "Clear selection").click();
  const use = button(page, "Use query");
  await expect(use).toBeDisabled();
  for (const name of ["ID", "Title", "Due date · dueDate"])
    await dialog(page).getByRole("checkbox", { name, exact: true }).check();
  const expected = "/api/tasks?$filter=dueDate eq null&$orderby=id desc&$select=id,title,dueDate&$first=2";
  await expect(dialog(page).locator(".query-path")).toHaveText(expected);
  await expect(dialog(page).getByLabel("First matching row")).toContainText("Order name badges");
  if (browserName === "chromium") await audit(page);
  await use.click();
  await expect(build(page)).toBeFocused();
  await expect(path(page)).toHaveValue(expected);
  expect((await response(page)).value).toEqual([
    { id: 30, title: "Order name badges", dueDate: null },
    { id: 20, title: "Choose a venue", dueDate: null },
  ]);
  const next = turn(page, "Next"),
    previous = turn(page, "Previous");
  await expect(previous).toBeDisabled();
  await next.focus();
  await next.press("Enter");
  await expect(panel(page)).toContainText("Rows 3–4 of 4");
  await expect(next).toBeDisabled();
  await expect(next).toBeFocused();
  await next.press("Enter");
  await expect(panel(page)).toContainText("Page 2 of 2");
  expect((await response(page)).value.map((r: { id: number }) => r.id)).toEqual([10, 6]);
  await previous.focus();
  await previous.press("Space");
  await expect(previous).toBeFocused();
  await expect(previous).toBeDisabled();
  await next.click();
  await path(page).fill("/api/tasks?$first=2");
  await expect(panel(page)).toContainText("Rows 1–2 of 30");
  await expect(panel(page).locator(".response")).toContainText("Sketch the launch page");
  await button(page, "Cold start").click();
  await expect(next).toHaveCount(0);
  await expect(panel(page).locator(".response")).toContainText("Waking");
  await button(page, "Success").click();
  await expect(panel(page)).toContainText("Page 1 of 15");
  expect(await diagnosticActions(page)).toEqual(["sampleQuery", "samplePage", "samplePage", "samplePage"]);
  expect(sent).toEqual([]);
});

test("keep the original input on cancel, explain bad types and guide nullable ordering to a supported query", async ({
  page,
}) => {
  const sent = await open(page);
  const invalid = "/api/tasks?$filter=id eq 'sample-private'";
  await path(page).fill(invalid);
  await expect(panel(page)).toContainText("400");
  await expect(panel(page).locator(".response")).toContainText("unquoted whole number");
  await expect(panel(page).locator(".response")).not.toContainText("sample-private");
  await build(page).click();
  await expect(dialog(page)).toContainText("unsupported options");
  await button(page, "Reset query").click();
  await button(page, "Cancel").click();
  await expect(path(page)).toHaveValue(invalid);
  await path(page).fill("/api/tasks?$select=id,dueDate&$orderby=dueDate desc&$first=3");
  await expect(panel(page)).toContainText("skip rows between DAB pages");
  await build(page).click();
  await expect(dialog(page)).toContainText("starts with ID order");
  await expect(dialog(page).locator(".query-path")).toHaveText("/api/tasks?$select=id,dueDate&$first=3");
  await page.keyboard.press("Escape");
  await expect(path(page)).toHaveValue(/dueDate desc/);
  await path(page).fill("/api/tasks?$filter=title eq 'sample-private'");
  await expect(panel(page)).toContainText("No matching rows");
  await expect(turn(page, "Next")).toHaveCount(0);
  await build(page).click();
  await expect(dialog(page)).toContainText("No matching rows");
  await expect(choose(page, "Equals").locator("option:checked")).toHaveText("sample-private");
  await choose(page, "Equals").selectOption({ label: "Check the 50% offer" });
  await rows(page).fill("0");
  await expect(button(page, "Use query")).toBeDisabled();
  await rows(page).fill("101");
  await expect(dialog(page)).toContainText("Use 1 to 100");
  await rows(page).fill("2");
  await button(page, "Use query").click();
  await expect(path(page)).toHaveValue("/api/tasks?$filter=title eq 'Check the 50%25 offer'&$first=2");
  expect((await response(page)).value[0].id).toBe(13);
  await button(page, "GET /api/members").click();
  await expect(path(page)).toHaveValue("/api/members");
  await build(page).click();
  await expect(choose(page, "Filter field").locator("option")).toHaveCount(3);
  await choose(page, "Filter field").selectOption("name");
  await choose(page, "Equals").selectOption({ label: "Maya Chen" });
  await button(page, "Use query").click();
  expect((await response(page)).value).toEqual([{ name: "Maya Chen", id: 1 }]);
  await button(page, "POST /api/task-commands").click();
  await expect(build(page)).toHaveCount(0);
  await expect(turn(page, "Next")).toHaveCount(0);
  await expect(path(page)).toHaveAttribute("readonly", "");
  expect(await diagnosticActions(page)).toEqual(["sampleQuery", "sampleQuery"]);
  expect(sent).toEqual([]);
});

test("the query editor fits a phone with long new field names and a Boolean with no values", async ({
  page,
  browserName,
}) => {
  const sent = await open(page);
  const long = "a".repeat(60);
  await tab(page, "Data");
  for (const [name, kind] of [
    [long, "date"],
    ["Review approved", "boolean"],
  ]) {
    await page.getByLabel("Label", { exact: true }).fill(name);
    await page.getByRole("combobox", { name: "Type", exact: true }).selectOption(kind);
    await button(page, "Apply field").click();
  }
  await tab(page, "API");
  await page.setViewportSize({ width: 320, height: 665 });
  await page.emulateMedia({ colorScheme: "dark" });
  await build(page).click();
  await choose(page, "Filter field").selectOption(long);
  await expect(choose(page, "Equals").locator("option:checked")).toHaveText("Empty (null)");
  await expect(choose(page, "Order by").locator("option[value='" + long + "']")).toHaveCount(0);
  await choose(page, "Filter field").selectOption("reviewApproved");
  await choose(page, "Equals").selectOption({ label: "true" });
  await expect(dialog(page)).toContainText("No matching rows");
  await expect(dialog(page).locator(".query-path")).toContainText("reviewApproved eq true");
  await choose(page, "Equals").selectOption({ label: "Empty (null)" });
  await button(page, "Clear selection").click();
  await dialog(page).getByRole("checkbox", { name: long, exact: true }).check();
  await dialog(page)
    .getByRole("checkbox", { name: /Review approved/ })
    .check();
  await expect(dialog(page).locator(".query-path")).toContainText(long);
  expect(await dialog(page).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBeTruthy();
  if (browserName === "chromium") await audit(page);
  await button(page, "Use query").click();
  expect((await response(page)).value).toEqual(Array(2).fill({ [long]: null, reviewApproved: null }));
  expect(await panel(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await turn(page, "Next").click();
  await expect(panel(page)).toContainText("Rows 3–4 of 30");
  await button(page, "GET /api/projects").click();
  await expect(path(page)).toHaveValue("/api/projects");
  expect((await response(page)).value).toHaveLength(3);
  expect(sent).toEqual([]);
});
