import { test, expect, type Page } from "@playwright/test";
import { sites } from "./origins.ts";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";

const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const modal = (page: Page) => page.getByRole("dialog", { name: "Try a write" });
const choice = (p: Page, name: string) => modal(p).getByRole("combobox", { name, exact: true });
const field = (p: Page, name: string) => modal(p).getByRole("textbox", { name, exact: true });
const summary = (p: Page) => modal(p).locator(".sample-result h3");
const receipts = (p: Page) => modal(p).locator("article .line code");
const activity = (p: Page) => p.getByRole("region", { name: "Preview activity" }).getByRole("listitem");
async function open(p: Page) {
  const requests: string[] = [];
  p.on("request", (r) => {
    if (
      (r.url().startsWith("http") && !sites.includes(r.url())) ||
      r.method() !== "GET" ||
      /\/api\/|sentinel/.test(r.url())
    )
      requests.push(r.method());
  });
  await p.goto("/");
  await expect(p.locator("footer")).toContainText("Running on sample data");
  return requests;
}
async function tab(p: Page, name: string) {
  const small = (p.viewportSize()?.width ?? 1000) < 600;
  await p
    .locator(small && name === "Data" ? "nav.phone" : "nav.tabs")
    .getByRole("button", { name, exact: true })
    .click();
}
async function add(p: Page, label: string, kind: string) {
  await p.getByLabel("Label", { exact: true }).fill(label);
  await p.getByRole("combobox", { name: "Type", exact: true }).selectOption(kind);
  await btn(p, "Apply field").click();
}
async function fits(p: Page) {
  expect(await modal(p).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
test("send a local write through the typed client twice, inspect the real payload shape and leave the preview alone", async ({
  page,
}) => {
  const requests = await open(page);
  await tab(page, "Data");
  await add(page, "Customer reference", "shortText");
  await add(page, "Verified", "boolean");
  await add(page, "Score", "integer");
  await add(page, "Renewal", "date");
  await add(page, "Estimate", "decimal");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await tab(page, "API");
  await expect(activity(page)).toHaveCount(3);
  await btn(page, "POST /api/task-commands").click();
  const trigger = btn(page, "Build a sample command");
  await trigger.focus();
  await trigger.press("Enter");
  await choice(page, "Sample task").selectOption("2");
  await field(page, "Task title").fill("Private sentinel");
  await field(page, "Customer reference").fill("Référence sentinel");
  await choice(page, "Verified").selectOption("false");
  await field(page, "Score").fill("0");
  await field(page, "Renewal").fill("2028-02-29");
  await field(page, "Estimate").fill("9007199254740993.019");
  await expect(field(page, "Estimate")).toHaveAttribute("aria-invalid", "true");
  await expect(btn(page, "Run sample")).toBeDisabled();
  await field(page, "Estimate").fill("9007199254740993.1");
  await modal(page).getByText("Project, member and due date").click();
  await choice(page, "Project").selectOption("3");
  await choice(page, "Assigned to").selectOption("");
  await field(page, "Due date").fill("");
  await choice(page, "Scenario").selectOption("replay");
  await modal(page).getByText("Request headers and body").click();
  await expect(modal(page)).toContainText("X-Board-Command: 1");
  const read = async (i: number) =>
    JSON.parse(
      await modal(page)
        .getByLabel("Request " + i, { exact: true })
        .innerText(),
    );
  const first = await read(1);
  expect(first).toEqual(await read(2));
  expect(first.action).toBe("update");
  expect(first.requestId).toMatch(/^[a-f0-9-]{36}$/);
  const body = JSON.parse(first.payload);
  expect(body).toEqual({
    id: 2,
    version: 1,
    title: "Private sentinel",
    priority: "normal",
    status: "done",
    projectId: 3,
    memberId: null,
    dueDate: null,
    customerReference: "Référence sentinel",
    verified: false,
    score: 0,
    renewal: "2028-02-29",
    estimate: "9007199254740993.10",
  });
  await btn(page, "Run sample").click();
  await expect(summary(page)).toHaveText("Two requests · One change");
  await expect(summary(page)).toBeFocused();
  await expect(receipts(page)).toHaveText(["applied", "applied"]);
  await expect(modal(page).getByRole("table")).toHaveCount(1);
  await expect(modal(page).locator("article").last()).toContainText("No row change.");
  expect(await read(1)).toEqual(first);
  for (const i of [1, 2]) {
    await modal(page)
      .getByText("Response and row")
      .nth(i - 1)
      .click();
    expect(
      JSON.parse(
        await modal(page)
          .getByLabel("Response " + i, { exact: true })
          .innerText(),
      ),
    ).toEqual({ value: [{ code: "applied", id: 2, version: 2 }] });
    expect(
      JSON.parse(
        await modal(page)
          .getByLabel("Row " + i, { exact: true })
          .innerText(),
      ),
    ).toEqual({ ...body, version: 2 });
  }
  await fits(page);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(activity(page)).toHaveCount(3);
  await tab(page, "Design");
  const frame = page.frameLocator("iframe[title='Sample app']");
  await expect(frame.getByText("Review the release notes")).toBeVisible();
  await expect(frame.getByText(/sentinel/)).toHaveCount(0);
  await btn(page, "Diagnostics").click();
  const download = page.waitForEvent("download");
  await btn(page, "Download diagnostics").click();
  const raw = readFileSync(await (await download).path(), "utf8");
  expect(raw).not.toMatch(
    /sentinel|9007199254740993|requestId|customerReference|2028-02-29|payload|X-Board-Command/i,
  );
  expect(raw).not.toContain(first.requestId);
  expect(
    JSON.parse(raw).events.filter((e: { action: string }) => e.action === "sampleCommand"),
  ).toMatchObject([{ result: "pass" }]);
  expect(requests).toEqual([]);
});

test("inspect conflicting writes, a failed create and a fresh delete without keeping stale results", async ({
  page,
}) => {
  const requests = await open(page);
  await tab(page, "API");
  await btn(page, "Try a write").click();
  await choice(page, "Scenario").selectOption("stale");
  await btn(page, "Run sample").click();
  await expect(receipts(page)).toHaveText(["applied", "version_conflict"]);
  await expect(summary(page)).toContainText("Newer version saved");
  await expect(modal(page).getByRole("table")).toContainText("Changed by another editor");
  await field(page, "Task title").fill(" ");
  await expect(summary(page)).toHaveCount(0);
  await expect(btn(page, "Run sample")).toBeDisabled();
  await choice(page, "Action").selectOption("create");
  await expect(choice(page, "Scenario")).toHaveValue("once");
  await expect(choice(page, "Sample task")).toHaveCount(0);
  await choice(page, "Scenario").selectOption("invalid");
  await btn(page, "Run sample").click();
  await expect(receipts(page)).toHaveText(["invalid_request"]);
  await expect(modal(page).getByRole("table")).toHaveCount(0);
  await choice(page, "Scenario").selectOption("reuse");
  await btn(page, "Run sample").click();
  await expect(receipts(page)).toHaveText(["applied", "request_id_conflict"]);
  await expect(modal(page)).toContainText("Task #31 saved at version 1");
  await choice(page, "Action").selectOption("delete");
  await choice(page, "Scenario").selectOption("replay");
  await choice(page, "Sample task").selectOption("30");
  await btn(page, "Run sample").click();
  await expect(receipts(page)).toHaveText(["applied", "applied"]);
  await expect(modal(page)).toContainText("Task #30 removed");
  await btn(page, "Reset values").click();
  await expect(summary(page)).toHaveCount(0);
  await btn(page, "Done").click();
  await btn(page, "Try a write").click();
  await expect(choice(page, "Action")).toHaveValue("update");
  await expect(summary(page)).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("validate typed values and review a private command on a narrow dark screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 690 });
  await page.emulateMedia({ colorScheme: "dark" });
  const requests = await open(page);
  await tab(page, "Data");
  const long = "a".repeat(60);
  await add(page, long, "integer");
  await add(page, "Review date", "date");
  await tab(page, "API");
  await btn(page, "Try a write").click();
  await field(page, long).fill("2147483648");
  await expect(field(page, long)).toHaveAttribute("aria-invalid", "true");
  await expect(btn(page, "Run sample")).toBeDisabled();
  await field(page, long).fill("-2147483648");
  await field(page, "Review date").fill("2027-02-29");
  await expect(btn(page, "Run sample")).toBeDisabled();
  await field(page, "Review date").fill("2028-02-29");
  await field(page, "Task title").fill("x".repeat(120));
  await choice(page, "Scenario").selectOption("replay");
  await modal(page).getByText("Request headers and body").click();
  await fits(page);
  await btn(page, "Run sample").click();
  await expect(summary(page)).toBeFocused();
  await expect(summary(page)).toBeInViewport();
  await expect(modal(page).getByRole("table")).toContainText("-2147483648");
  await modal(page).getByText("Response and row").first().click();
  await fits(page);
  const results = await new AxeBuilder({ page })
    .include("dialog")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(results.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  expect(requests).toEqual([]);
});

test("project exercises custom fields and stale writes without sending a check to GitHub", async ({
  page,
}) => {
  const requests = await open(page);
  await tab(page, "Data");
  await add(page, "Boolean sentinel", "boolean");
  await add(page, "Numeric sentinel", "integer");
  await tab(page, "Project");
  await btn(page, "Run checks").click();
  await expect(page.getByText("Pass on sample data")).toHaveCount(5);
  await expect(page.getByText(/Sample checks passed/)).toBeVisible();
  await expect(page.getByText("Requires Azure SQL")).toBeVisible();
  await btn(page, "Explore task commands").click();
  await expect(page.getByLabel("Path and query")).toHaveValue("/api/task-commands");
  await btn(page, "Build a sample command").click();
  await expect(choice(page, "Boolean sentinel")).toHaveValue("");
  await expect(field(page, "Numeric sentinel")).toHaveValue("");
  await btn(page, "Done").click();
  await btn(page, "Diagnostics").click();
  const download = page.waitForEvent("download");
  await btn(page, "Download diagnostics").click();
  const raw = readFileSync(await (await download).path(), "utf8");
  expect(raw).not.toMatch(/sentinel|verificationJob|\"verify\"|checksPassed/);
  expect(JSON.parse(raw).events.filter((e: { action: string }) => e.action === "sampleCheck")).toMatchObject([
    { result: "pass" },
  ]);
  expect(requests).toEqual([]);
});

test("sample failure stays local, clears a previous success, keeps the inputs and permits retry", async ({
  page,
}) => {
  const requests = await open(page);
  await tab(page, "API");
  await btn(page, "Try a write").click();
  await field(page, "Task title").fill("Keep my edit");
  await btn(page, "Run sample").click();
  await expect(summary(page)).toContainText("One change");
  await page.evaluate(() => {
    const original = Response.json;
    Response.json = () => {
      Response.json = original;
      throw Error("unavailable");
    };
  });
  await btn(page, "Run sample").click();
  await expect(modal(page).getByRole("alert")).toContainText("could not finish");
  await expect(summary(page)).toHaveCount(0);
  await expect(field(page, "Task title")).toHaveValue("Keep my edit");
  await btn(page, "Run sample").click();
  await expect(summary(page)).toContainText("One change");
  await expect(modal(page).getByRole("alert")).toHaveCount(0);
  expect(requests).toEqual([]);
});
