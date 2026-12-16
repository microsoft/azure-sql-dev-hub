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
  await button(app, "Check out").press("Enter");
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
