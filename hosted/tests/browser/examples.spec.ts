import { sites } from "./origins.ts";
import { expect, test, type Page, type FrameLocator } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";

const button = (p: Page | FrameLocator, name: string) => p.getByRole("button", { name, exact: true });
const original = (p: Page) => p.frameLocator("iframe[title='Sample app']");
const proposed = (p: Page) => p.frameLocator("iframe[title='Proposed app']");
const modal = (p: Page) => p.locator("dialog[open]");

async function examples(page: Page) {
  await button(page, "Project").click();
  const opener = button(page, "Try an example");
  await opener.focus();
  await opener.press("Enter");
  await expect(modal(page)).toContainText("cannot reserve items");
}

test("try a loan in isolation, compare SQL, undo, reapply and reload only source", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      (!sites.includes(r.url()) || r.method() !== "GET" || r.url().includes("/api/"))
    )
      sent.push(r.url());
  });
  await page.goto("/");
  const current = original(page);
  const app = proposed(page);
  await page.getByLabel("Business name").fill("Contoso makers");
  await page.getByLabel("Business name").press("Enter");
  await examples(page);
  await expect(modal(page)).toContainText("Review 10 changed files");
  const file = modal(page).locator("details").filter({ hasText: "0002_equipment.sql" });
  await file.locator("summary").click();
  await expect(file.locator("pre")).toContainText("ADD [equipment] nvarchar(80) NULL");
  await expect(app.getByRole("heading", { name: "Contoso makers" })).toBeVisible();
  await button(app, "Loans").click();
  await expect(button(current, "Loans")).toHaveCount(0);
  await button(app, "Check out").click();
  await expect(button(app, "Save loan")).toBeDisabled();
  await button(app, "Fill sample loan").click();
  await app.getByLabel("Equipment", { exact: true }).fill("Local-only projector");
  await button(app, "Save loan").click();
  await expect(app.getByText("Overdue · 1")).toBeVisible();
  await expect(app.locator(".loan-row")).toContainText("Maya Chen");
  await expect(app.locator(".loan-row")).toContainText("Due 2027-03-14");
  await button(app, "Return Local-only projector").click();
  await button(app, "Cancel").click();
  await expect(app.getByText("Overdue · 1")).toBeVisible();
  await button(app, "Return Local-only projector").click();
  await button(app, "Mark returned").click();
  await expect(app.getByText("Returned · 1")).toBeVisible();
  await expect(button(app, "Return Local-only projector")).toHaveCount(0);
  await button(page, "Apply to draft").click();
  await button(current, "Loans").click();
  await expect(current.getByText(/No equipment is out/)).toBeVisible();
  await button(page, "Undo").click();
  await expect(button(current, "Loans")).toHaveCount(0);
  await expect(current.getByRole("heading", { name: "Contoso makers" })).toBeVisible();
  await button(page, "Redo").click();
  await expect(button(current, "Loans")).toBeVisible();
  await expect(page.getByText("Saved in this browser", { exact: true })).toBeVisible();
  await page.reload();
  await expect(button(original(page), "Loans")).toBeVisible();
  await expect(original(page).getByText("Equipment · Empty")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.locator("footer").getByRole("button", { name: "Download project" }).click();
  const zip = unzipSync(readFileSync(await (await download).path()));
  expect(
    Object.values(zip)
      .map((v) => strFromU8(v))
      .join(""),
  ).not.toContain("Local-only projector");
  expect(strFromU8(zip["db/migrations/0002_equipment.sql"])).toContain("nvarchar(80) NULL");
  expect(strFromU8(zip["tests/agent-loans.test.ts"])).toContain("stale edits fail");
  expect(sent).toEqual([]);
});

test("custom requests stay separate from local examples and closing a preview keeps the task", async ({
  page,
}) => {
  await page.goto("/?intent=agent");
  await page.getByLabel("Task for the agent").fill("Add a separate asset reservation service");
  await button(page, "Use equipment loans example").click();
  await page.getByLabel("Where to work").selectOption("codex");
  await button(page, "Try example in browser").click();
  await expect(button(proposed(page), "Loans")).toBeVisible();
  await button(page, "Back to task").click();
  await expect(page.getByLabel("Where to work")).toHaveValue("codex");
  await expect(page.getByLabel("Task for the agent")).toHaveValue(/Track equipment loans/);
  await button(page, "Undo example").click();
  await expect(page.getByLabel("Task for the agent")).toHaveValue("Add a separate asset reservation service");
  await expect(page.getByLabel("Where to work")).toHaveValue("codex");
  await expect(button(page, "Try example in browser")).toHaveCount(0);
  await button(page, "Close").click();
  await expect(button(original(page), "Loans")).toHaveCount(0);
  await examples(page);
  await page.getByRole("combobox", { name: "Example", exact: true }).selectOption("soon");
  await expect(button(proposed(page), "Due soon")).toBeVisible();
  await expect(button(proposed(page), "Loans")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Example", exact: true }).selectOption("reference");
  await proposed(page).getByText("Sketch the launch page").click();
  await expect(proposed(page).getByLabel("Reference")).toBeVisible();
  await button(page, "Apply to draft").click();
  await examples(page);
  await page.getByRole("combobox", { name: "Example", exact: true }).selectOption("reference");
  await expect(modal(page).getByRole("alert")).toContainText("Your files are unchanged");
  await expect(button(page, "Apply to draft")).toHaveCount(0);
});

test("the form card prepares a private draft and reports one filtered task on a phone", async ({
  page,
  browserName,
}) => {
  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "GET") writes.push(req.method());
  });
  await page.goto("/");
  await button(page, "Project").click();
  await button(page, "Ask an agent").press("Enter");
  await expect(page.getByLabel("Task for the agent")).toHaveValue(/Report a problem/);
  await expect(page.getByLabel("Acceptance examples")).toHaveValue(/120 characters/);
  await button(page, "Try example in browser").click();
  await expect(modal(page)).toContainText("Review 4 changed files");
  await expect(modal(page)).toContainText("No database changes.");
  await page.setViewportSize({ width: 320, height: 760 });
  const app = proposed(page);
  const report = button(app, "Report a problem");
  const summary = app.getByLabel("What went wrong?");
  const create = button(app, "Create task");
  await page.locator(".trial").scrollIntoViewIfNeeded();
  await report.press("Enter");
  await expect(summary).toBeFocused();
  await summary.fill("Only in the trial");
  await summary.press("Escape");
  await expect(summary).toHaveCount(0);
  await expect(report).toBeFocused();
  await app.getByLabel("Search tasks").fill("Hide the new task");
  await report.click();
  await expect(summary).toHaveValue("");
  await summary.fill(" ");
  await expect(create).toBeDisabled();
  await summary.fill("X".repeat(112));
  await expect(create).toBeDisabled();
  await expect(app.getByText(/Title too long/)).toBeVisible();
  await summary.fill("X".repeat(111));
  await expect(create).toBeEnabled();
  await app.getByRole("combobox", { name: "Area", exact: true }).selectOption("Navigation");
  await expect(create).toBeDisabled();
  await summary.fill("Link for the sample is missing");
  await app.getByRole("combobox", { name: "Impact", exact: true }).selectOption("blocked");
  for (const el of [modal(page), app.locator("html"), app.getByRole("dialog")]) {
    expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  }
  if (browserName === "chromium") {
    const result = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      result.violations
        .filter((v) => v.impact === "critical" || v.impact === "serious")
        .map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
  }
  await create.click();
  await expect(app.getByText(/Task created in Spring launch/)).toBeVisible();
  await expect(app.getByLabel("Search tasks")).toHaveValue("Hide the new task");
  await button(app, "Open task").click();
  await expect(app.getByLabel("Title", { exact: true })).toHaveValue(
    "[Navigation] Link for the sample is missing",
  );
  await expect(app.getByRole("combobox", { name: "Priority", exact: true })).toHaveValue("high");
  await button(app, "Cancel").click();
  await button(app, "Clear filters").click();
  await expect(app.getByText("[Navigation] Link for the sample is missing", { exact: true })).toHaveCount(1);
  await expect(button(original(page), "Report a problem")).toHaveCount(0);
  await page.setViewportSize({ width: 1200, height: 850 });
  await button(page, "Apply to draft").click();
  await expect(button(original(page), "Report a problem")).toBeVisible();
  await expect(original(page).getByText(/Link for the sample/)).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(button(original(page), "Report a problem")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("the form suggestion leaves an unfinished request untouched", async ({ page }) => {
  await page.goto("/?intent=agent");
  const goal = page.getByLabel("Task for the agent");
  await goal.fill("Group my tasks by project and due date");
  await page.getByLabel("Where to work").selectOption("codex");
  await goal.press("Escape");
  await button(page, "Project").click();
  await button(page, "Ask an agent").click();
  await expect(goal).toHaveValue("Group my tasks by project and due date");
  await button(page, "Use this suggestion").click();
  await expect(goal).toHaveValue(/Report a problem/);
  await button(page, "Undo example").click();
  await expect(goal).toHaveValue("Group my tasks by project and due date");
  await expect(page.getByLabel("Where to work")).toHaveValue("codex");
});

test("the example review and loan form fit a phone and support keyboard interaction", async ({
  page,
  browserName,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await examples(page);
  await page.setViewportSize({ width: 320, height: 760 });
  const app = proposed(page);
  await button(app, "Loans").press("Enter");
  const checkout = button(app, "Check out");
  await checkout.press("Enter");
  const item = app.getByLabel("Equipment", { exact: true });
  await expect(item).toBeFocused();
  await item.press("Escape");
  await expect(checkout).toBeFocused();
  await checkout.press("Enter");
  await app.getByLabel("Equipment", { exact: true }).fill("A".repeat(80));
  await app.getByLabel("Borrower").selectOption("2");
  await app.getByLabel("Due date").fill("2027-03-16");
  await button(app, "Save loan").press("Enter");
  await expect(app.getByText("Checked out · 1", { exact: true })).toBeVisible();
  await expect(app.locator(".loan-row")).toContainText("Liam Ortiz");
  for (const el of [modal(page), app.locator("html"), app.locator("nav"), app.locator(".loan-row")]) {
    expect(await el.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  }
  if (browserName === "chromium") {
    const result = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      result.violations
        .filter((v) => v.impact === "critical" || v.impact === "serious")
        .map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
  }
  await button(page, "Go back").click();
  await expect(button(page, "Try an example")).toBeFocused();
});
