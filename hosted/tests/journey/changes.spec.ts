import assert from "node:assert/strict";
import { expect, test, type Page } from "@playwright/test";
import { starter } from "../../scripts/starter.ts";
import { compile, getModel, type Field } from "../../packages/compiler/model.ts";
import { approve, authorize, button, dialog, original, target } from "../browser/workflow.ts";
import { guard, checkedExport, release } from "./saved.ts";
import { verifyDesktopProject } from "../browser/desktop.ts";
import { exerciseChanges } from "./updates.ts";

const business = "Northwind Launch";
const sample = "LOCAL-ONLY-ROW";
const customer: Field = {
  id: "customerReference",
  label: "Customer reference",
  kind: "shortText",
  card: true,
};
const date: Field = { id: "renewalDate", label: "Renewal date", kind: "date", card: true };
const amount: Field = { id: "estimate", label: "Estimate", kind: "decimal", card: true };
const task = "Sketch the launch page";

async function add(page: Page, field: Field) {
  await button(page, "Data").click();
  await page.getByLabel("Label", { exact: true }).fill(field.label);
  await page.getByRole("combobox", { name: "Type", exact: true }).selectOption(field.kind);
  await button(page, "Apply field").click();
  await expect(button(page, "Inspect " + field.id)).toBeVisible();
  await button(page, "Design").click();
}

async function save(page: Page, initial: boolean) {
  const click = (name: string) => button(page, name).click();
  await click("Publish");
  if (initial) await click("Connect demo account");
  await page.getByLabel("Run verification after saving").check();
  await page.getByLabel(/Simulate accepting/).check();
  await click("Save and verify");
  await click("Continue to Azure");
  if (initial) {
    await click("Connect demo Azure");
    await expect(page.locator("#subscription option")).toHaveCount(4);
  }
  await target(page);
  if (!initial) await expect(dialog(page)).toContainText("Add 2 nullable fields");
  await authorize(page, initial ? "Deploy test app" : "Apply migration and deploy");
  await approve(page);
  const base = starter();
  const expected = compile(base, {
    ...getModel(base),
    businessName: business,
    theme: initial ? "ocean" : "forest",
    fields: initial ? [customer] : [customer, date, amount],
  });
  const revision = await checkedExport(page, expected);
  assert.equal(revision.plan.mode, initial ? "create" : "migrate");
  assert.deepEqual(revision.bundle.trusted, expected);
  assert(!JSON.stringify(revision.files).includes(sample));
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  return revision;
}

test("add date and decimal columns from the browser and restore the earlier app without losing newer SQL data", async ({
  page,
  browser,
  baseURL,
}) => {
  const checkRequests = await guard(page, baseURL);
  const app = original(page);
  const first =
    await test.step("Change the model and edit synthetic data. Simulate the first release and check its download.", async () => {
      await page.goto("/");
      await expect(app.getByText(task)).toBeVisible();
      const name = page.getByLabel("Business name");
      await name.fill(business);
      await name.press("Enter");
      await expect(app.getByRole("heading", { name: business })).toBeVisible();
      await add(page, customer);
      await expect(app.getByText(customer.label + " · Empty").first()).toBeVisible();
      await app.getByText(task).click();
      await app.getByLabel(customer.label).fill(sample);
      await app.getByLabel(customer.label).press("Enter");
      await expect(app.getByText(new RegExp(sample))).toBeVisible();
      return save(page, true);
    });
  const second =
    await test.step("Add a date and estimate and change the theme. Simulate a migration and check the new download.", async () => {
      await button(page, "Design").click();
      await button(page, "Use forest").click();
      await expect(app.locator("html")).toHaveAttribute("data-theme", "forest");
      await add(page, date);
      await expect(app.getByText(date.label + " · Empty").first()).toBeVisible();
      await add(page, amount);
      await expect(app.getByText(amount.label + " · Empty").first()).toBeVisible();
      const second = await save(page, false);
      assert.notEqual(first.saved.head, second.saved.head);
      assert.notEqual(first.plan.archiveDigest, second.plan.archiveDigest);
      assert.notEqual(first.plan.structureDigest, second.plan.structureDigest);
      assert.equal(second.receipt.previousAppVersionId, first.receipt.activeAppVersionId);
      assert.equal(second.receipt.previousDeploymentId, first.receipt.activeDeploymentId);
      const prior = "db/migrations/0002_customerReference.sql";
      assert.match(first.files[prior], /nvarchar\(80\) NULL/);
      assert.equal(second.files[prior], first.files[prior]);
      assert.match(second.files["db/migrations/0003_renewalDate.sql"], /ADD \[renewalDate\] date NULL/);
      assert.match(second.files["db/migrations/0004_estimate.sql"], /ADD \[estimate\] decimal\(18,2\) NULL/);
      return second;
    });
  await test.step("Simulate restoring the earlier app while keeping the new commit and schema", async () => {
    await button(page, "Publish").click();
    await button(page, "Continue to Azure").click();
    await target(page, true);
    await authorize(page, "Restore previous app");
    await approve(page);
    const state = await release(page);
    assert(state.environment);
    const { plan, receipt, evidence } = state.environment.release;
    assert.equal(state.environment.manualAt, undefined);
    assert.equal(plan.mode, "rollback");
    assert.equal(plan.sha, second.saved.head);
    assert.equal(state.saved?.head, second.saved.head);
    assert.equal(plan.structureDigest, second.plan.structureDigest);
    assert.equal(evidence.columnCount, 3);
    assert.equal(plan.archiveDigest, first.plan.archiveDigest);
    assert.equal(evidence.archiveDigest, first.plan.archiveDigest);
    assert.equal(receipt.environment, "simulation");
    assert.equal(receipt.sha, first.saved.head);
    assert.equal(receipt.digest, first.saved.digest);
    assert.equal(receipt.activeAppVersionId, first.receipt.activeAppVersionId);
    assert.equal(receipt.previousAppVersionId, second.receipt.activeAppVersionId);
    await page.close();
    checkRequests();
  });
  await exerciseChanges(browser, first, second, business, task);
  const folder = test.info().outputPath("project");
  const desktop = await verifyDesktopProject(
    { ...second.files, ".azuresql/receipt.json": second.raw },
    folder,
    "migration",
  );
  assert.deepEqual(desktop, second.receipt);
  console.log("SQLAPP_MIGRATION_FIXTURE=" + folder);
});
