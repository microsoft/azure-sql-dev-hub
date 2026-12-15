import { expect, test, type Page } from "@playwright/test";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function launch(page: Page) {
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  const name = page.getByLabel("Business name");
  await name.fill("Saved changes");
  await name.press("Enter");
  await expect(page.locator(".save-status")).toContainText("Saved in this browser");
}
async function manage(page: Page) {
  await page.locator("nav.tabs>button").filter({ hasText: "Project" }).click();
  await button(page, "Manage resources").click();
}
test("replace stale demo connections after a starter change and preserve draft edits", async ({ page }) => {
  await launch(page);
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  await button(page, "Save to GitHub only").click();
  await expect(page.getByRole("dialog")).toContainText("Simulated private save");
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = indexedDB.open("azure-sql-work-v1");
      open.onsuccess = () => resolve(open.result);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("projects", "readwrite");
      const cursor = transaction.objectStore("projects").openCursor();
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) return;
        const value = current.value;
        if (value.data.saved) {
          value.data.saved.files["README.md"] += "earlier build";
          current.update(value);
        }
        current.continue();
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
  });
  await page.reload();
  await button(page, "Publish").click();
  await button(page, "Review local data").click();
  await button(page, "Reset project links").click();
  await page.getByLabel("Type RESET to confirm").fill("RESET");
  await expect(button(page, "Confirm reset")).toBeDisabled();
  await page.getByLabel(/I checked any pending/).check();
  await expect(page.getByLabel(/Also delete the simulated/)).toBeChecked();
  await Promise.all([page.waitForEvent("load"), button(page, "Confirm reset").click()]);
  await expect(page.getByLabel("Business name")).toHaveValue("Saved changes");
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  await button(page, "Save to GitHub only").click();
  await expect(page.getByRole("dialog")).toContainText("Simulated private save");
});
test("removing a local draft cannot overwrite a different tab or discard a separate draft", async ({
  page,
  context,
}) => {
  await launch(page);
  const other = await context.newPage();
  await other.goto("/?draft=11111111-2222-3333-4444-555555555555");
  await other.getByLabel("Business name").fill("Keep this draft");
  await other.getByLabel("Business name").press("Enter");
  await expect(other.locator(".save-status")).toContainText("Saved in this browser");
  const stale = await context.newPage();
  await stale.goto("/");
  await expect(stale.getByLabel("Business name")).toHaveValue("Saved changes");
  await manage(page);
  await button(page, "Remove local copy").click();
  await expect(button(page, "Confirm removal")).toBeDisabled();
  await page.getByLabel("Type REMOVE to confirm").fill("REMOVE");
  await Promise.all([page.waitForEvent("load"), button(page, "Confirm removal").click()]);
  await expect(page.getByLabel("Business name")).toHaveValue("Contoso");
  await expect(page.locator(".save-status")).toContainText("Saved in this browser");
  await other.reload();
  await expect(other.getByLabel("Business name")).toHaveValue("Keep this draft");
  await stale.getByLabel("Business name").fill("Separate edits");
  await stale.getByLabel("Business name").press("Enter");
  await expect(stale).toHaveURL(/draft=/);
  await page.reload();
  await expect(page.getByLabel("Business name")).toHaveValue("Contoso");
});
