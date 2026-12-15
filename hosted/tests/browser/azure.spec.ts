import { test, expect, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.locator("dialog[open]");
const fit = async (page: Page) =>
  expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();

async function verified(page: Page) {
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  await page.getByLabel("Run verification after saving").check();
  await page.getByLabel(/Simulate accepting/).check();
  await button(page, "Save and verify").click();
  await button(page, "Continue to Azure").click();
  await button(page, "Connect demo Azure").click();
  await expect(page.locator("#subscription option")).toHaveCount(4);
}
async function select(page: Page, index = 1) {
  await page.locator("#subscription").selectOption({ index });
  await button(page, "Check subscription").click();
}
test("a phone can check access, decline a region and review only after consenting to this target", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const outside: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith("http") && !r.url().startsWith("http://127.0.0.1:")) outside.push(r.url());
  });
  await verified(page);
  await expect(button(page, "Check subscription")).toBeDisabled();
  await select(page, 3);
  await expect(dialog(page).getByRole("alert")).toContainText("cannot manage role assignments");
  await expect(button(page, "Review deployment")).toHaveCount(0);
  await select(page, 2);
  await expect(dialog(page)).toContainText("East US");
  const review = button(page, "Review deployment");
  const firewall = page.getByLabel(/I accept the public SQL/);
  await expect(review).toBeDisabled();
  await firewall.check();
  await expect(review).toBeDisabled();
  await page.getByLabel(/I accept traffic/).check();
  await expect(review).toBeEnabled();
  await fit(page);
  await select(page);
  await expect(firewall).not.toBeChecked();
  await expect(page.getByLabel(/I accept traffic/)).toHaveCount(0);
  await expect(review).toBeDisabled();
  await firewall.check();
  await review.click();
  await expect(dialog(page).locator("[aria-current=step]")).toContainText("Review and deploy");
  await expect(dialog(page)).toContainText("rg-board-");
  await fit(page);
  await button(page, "Back to subscription").click();
  await expect(page.locator("#subscription")).toHaveValue("");
  await button(page, "Disconnect Azure").click();
  await button(page, "Back to GitHub").click();
  await expect(dialog(page)).toContainText("Connected as demo-owner");
  expect(outside).toEqual([]);
});
