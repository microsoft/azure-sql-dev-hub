import assert from "node:assert/strict";
import { guard, checkedExport } from "./saved.ts";
import { exercise } from "./runtime.ts";
import { test, expect } from "@playwright/test";
import { starter } from "../../scripts/starter.ts";
import { compile, getModel } from "../../packages/compiler/model.ts";
import { localExample } from "../../packages/compiler/examples.ts";
import {
  approve,
  authorize,
  button,
  dialog,
  mark,
  original,
  prepare,
  target,
  trial,
} from "../browser/workflow.ts";

import { verifyDesktopProject } from "../browser/desktop.ts";
import { currentRequest } from "../../packages/agent-handoff/request.ts";

const business = "Hilltop equipment";
test("follow one reviewed equipment loan change from a browser save to a real SQL write", async ({
  page,
  browser,
  baseURL,
}) => {
  const checkRequests = await guard(page, baseURL);
  const click = (name: string) => button(page, name).click();
  await test.step("Simulate a task and a concurrent edit. Regenerate and review the exact proposal.", async () => {
    await prepare(page, "github", "loans");
    await click("Keep working in the browser");
    await page.getByLabel("Business name").fill(business);
    await page.getByLabel("Business name").press("Enter");
    await expect(original(page).getByRole("heading", { name: business })).toBeVisible();
    await click("Project");
    await click("Open agent work");
    await click("Simulate pull request");
    await expect(dialog(page)).toContainText("6 proposed · 4 pending regeneration");
    await click("Commit generated files to PR");
    await click("Check proposal types");
    await expect(dialog(page)).toContainText("No type errors", { timeout: 35000 });
    await click("Try proposed app");
    await trial(page).getByRole("button", { name: "Loans", exact: true }).click();
    await expect(trial(page).getByText(/No equipment is out/)).toBeVisible();
    await mark(page);
    await expect(button(page, "Combine in draft")).toBeDisabled();
    await dialog(page).getByLabel("Keep version").selectOption("combined");
    await click("Combine in draft");
    await click("Save changes to GitHub");
  });
  await test.step("Simulate verification and approval. Download only the saved revision and receipt.", async () => {
    await page.getByLabel(/Simulate accepting/).check();
    await click("Simulate verification");
    await click("Continue to Azure");
    await click("Connect demo Azure");
    await expect(page.locator("#subscription option")).toHaveCount(4);
    await target(page);
    await authorize(page);
    await approve(page);
  });
  const base = starter();
  const loans = localExample(base, base, "loans");
  const expected = compile(loans, { ...getModel(loans), businessName: business });

  const { raw, files, saved, receipt, bundle, runtime } =
    await test.step("Verify all saved source, receipt and runtime bytes", () =>
      checkedExport(page, expected, true));
  await page.close();
  checkRequests();
  const request = await currentRequest(saved);
  assert.equal(request?.provider, "github");
  assert.equal(request?.scope, "add-field");

  assert.deepEqual(bundle.columns, [{ id: "equipment", kind: "shortText" }]);
  assert.equal(bundle.trusted["db/migrations/0002_equipment.sql"], files["db/migrations/0002_equipment.sql"]);
  await exercise(browser, runtime, bundle.trusted, saved.head, business);
  // The extension opens these same bytes without running the project.
  const folder = test.info().outputPath("project");
  const desktop = await verifyDesktopProject({ ...files, ".azuresql/receipt.json": raw }, folder);
  assert.deepEqual(desktop, receipt);
  console.log("SQLAPP_AGENT_FIXTURE=" + folder);
});
