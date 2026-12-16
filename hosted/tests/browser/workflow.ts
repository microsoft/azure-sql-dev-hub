import { expect, type Page } from "@playwright/test";

export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
export const dialog = (page: Page) => page.locator("dialog[open]");
export const trial = (page: Page) => page.frameLocator("iframe[title='Proposed app']");
export const original = (page: Page) => page.frameLocator("iframe[title='Sample app']");
export async function prepare(page: Page, provider = "github", field: boolean | "loans" | "problem" = false) {
  if (field === "problem") {
    await page.goto("/");
    await button(page, "Project").click();
    await button(page, "Ask an agent").click();
  } else await page.goto("/?intent=agent");
  await expect(dialog(page)).toContainText("Build with an agent");
  if (field && field !== "problem")
    await button(page, field === "loans" ? "Use equipment loans example" : "Use field example").click();
  await page.getByLabel("Where to work").selectOption(provider);
  await button(page, "Review GitHub save").click();
  await button(page, "Connect demo account").click();
  await button(page, "Save and review task").click();
  const commit = button(page, "Commit reviewed brief");
  await expect(commit).toBeDisabled();
  await expect(dialog(page).locator(".diff")).toContainText("rq_");
  await expect(dialog(page).locator(".diff")).toContainText(
    field === "problem"
      ? "Report a problem"
      : field === "loans"
        ? "Track equipment loans"
        : field
          ? "Add a nullable Reference"
          : "Due soon",
  );
  await page.getByLabel(/I reviewed the request/).check();
  await commit.click();
  await expect(dialog(page)).toContainText("Ready for approval");
  const start = button(page, provider === "github-copilot" ? "Simulate Copilot task" : "Prepare handoff");
  await expect(start).toBeDisabled();
  await page.getByLabel(/Simulate approval/).check();
  await start.click();
  await expect(button(page, "Simulate pull request")).toBeEnabled();
}
export async function mark(page: Page) {
  const mark = button(page, "Record my review");
  await expect(mark).toBeDisabled();
  await page.getByLabel(/I tried this version/).check();
  await mark.click();
  await expect(button(page, "Simulate owner merge")).toBeEnabled();
  await button(page, "Simulate owner merge").click();
  await button(page, "Confirm simulated squash merge").click();
  await expect(dialog(page)).toContainText("Reviewed files found in the merged commit");
}

export async function select(page: Page, index = 1) {
  await page.locator("#subscription").selectOption({ index });
  await button(page, "Check subscription").click();
}

export async function target(page: Page, rollback = false) {
  await select(page);
  await page.getByLabel(/I accept the public SQL/).check();
  await button(page, "Review deployment").click();
  if (rollback) await page.getByLabel(/Restore the previous app/).check();
}
export async function authorize(page: Page, buttonName = "Deploy test app") {
  await expect(button(page, buttonName)).toBeDisabled();
  await page.getByLabel(/I reviewed the code/).check();
  await expect(button(page, buttonName)).toBeDisabled();
  await page.getByLabel(/Simulate cost approval/).check();
  await button(page, buttonName).click();
  await expect(button(page, "Simulate reviewer approval")).toBeEnabled();
  await expect(dialog(page).locator(".review-digest")).toHaveText(/^Deploy sha256:[a-f0-9]{64}$/);
}
export async function approve(page: Page) {
  await button(page, "Simulate reviewer approval").click();
  await expect(dialog(page)).toContainText("Deployment rehearsal complete");
  await expect(dialog(page)).toContainText("Temporary role and trust removed");
  await expect(dialog(page)).toContainText("No app was hosted");
  await expect(dialog(page).locator("a[href*='.invalid']")).toHaveCount(0);
  await expect(button(page, "Simulate app check")).toBeEnabled();
}
