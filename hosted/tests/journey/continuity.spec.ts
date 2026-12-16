import assert from "node:assert/strict";
import { expect, test, type Page } from "@playwright/test";
import { starter } from "../../scripts/starter.ts";
import { compile, getModel } from "../../packages/compiler/model.ts";
import { localExample } from "../../packages/compiler/examples.ts";
import { currentRequest } from "../../packages/agent-handoff/request.ts";
import { approve, authorize, button, dialog, mark, original, target, trial } from "../browser/workflow.ts";
import { downloadBoard, verifyDesktopProject } from "../browser/desktop.ts";
import { checkContinuity } from "./continuity.ts";
import { guard, checkedExport, release } from "./saved.ts";

const business = "Cedar workshop";

async function revision(page: Page, first: boolean) {
  const click = (name: string) => button(page, name).click();
  if (first) {
    await page.goto("/");
    await expect(original(page).getByText("Sketch the launch page")).toBeVisible();
    await page.getByLabel("Business name").fill(business);
    await page.getByLabel("Business name").press("Enter");
    await expect(original(page).getByRole("heading", { name: business })).toBeVisible();
    await click("Publish");
    await click("Connect demo account");
    await page.getByLabel("Run verification after saving").check();
  }
  await page.getByLabel(/Simulate accepting/).check();
  await click(first ? "Save and verify" : "Simulate verification");
  await click("Continue to Azure");
  if (first) {
    await click("Connect demo Azure");
    await expect(page.locator("#subscription option")).toHaveCount(4);
  }
  await target(page);
  await authorize(page, first ? "Deploy test app" : "Deploy update");
  await approve(page);
  const base = starter();
  const before = compile(base, { ...getModel(base), businessName: business });
  const next = first ? before : localExample(base, before, "soon");
  const saved = await checkedExport(page, next, !first);
  assert.equal(saved.plan.mode, first ? "create" : "update");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  return saved;
}

test("an agent UI update and rollback preserve a task created through the original app", async ({
  page,
  browser,
  baseURL,
}) => {
  const clean = await guard(page, baseURL);
  const click = (name: string) => button(page, name).click();
  const first = await test.step("Check the first release and take its exact saved files", () =>
    revision(page, true));
  await test.step("Review Due soon on the released board and confirm the simulated merge", async () => {
    await click("Build with an agent");
    await page.getByLabel("Where to work").selectOption("github");
    await click("Review task");
    await expect(dialog(page).locator(".diff")).toContainText("Due soon");
    await page.getByLabel(/I reviewed the request/).check();
    await click("Commit reviewed brief");
    await page.getByLabel(/Simulate approval/).check();
    await click("Prepare handoff");
    await click("Simulate pull request");
    await expect(dialog(page)).toContainText("No database changes.");
    await click("Check proposal types");
    await expect(dialog(page)).toContainText("No type errors", { timeout: 35000 });
    await click("Try proposed app");
    await trial(page).getByRole("button", { name: "Due soon", exact: true }).click();
    await expect(trial(page).getByRole("button", { name: "Back to board", exact: true })).toBeVisible();
    await expect(original(page).getByRole("button", { name: "Due soon", exact: true })).toHaveCount(0);
    await mark(page);
    await click("Load GitHub version");
    await expect(button(page, "Simulate verification")).toBeDisabled();
    const merged = await release(page);
    assert(merged.saved && merged.environment && merged.lastProposal);
    assert.equal(merged.saved.head, merged.lastProposal.mergedSha);
    assert.deepEqual(merged.environment.release.receipt, first.receipt);
  });
  const second = await test.step("Check and publish the merge with no SQL change", () =>
    revision(page, false));
  const request = await currentRequest(second.saved);
  assert.equal(request?.provider, "github");
  assert.equal(request?.scope, "ui");
  assert.equal(request?.baseSha, first.saved.head);
  assert.equal(first.saved.repo.id, second.saved.repo.id);
  assert.notEqual(second.saved.head, first.saved.head);
  assert.notEqual(second.plan.archiveDigest, first.plan.archiveDigest);
  assert.equal(second.plan.structureDigest, first.plan.structureDigest);
  assert.equal(second.receipt.previousAppVersionId, first.receipt.activeAppVersionId);
  assert.equal(second.receipt.previousDeploymentId, first.receipt.activeDeploymentId);
  const restored =
    await test.step("Restore the original app. Keep the merged commit and omit the other revision's receipt", async () => {
      await click("Publish");
      await click("Continue to Azure");
      await target(page, true);
      await authorize(page, "Restore previous app");
      await approve(page);
      const state = await release(page);
      assert(state.environment && state.saved);
      const { plan, receipt, evidence } = state.environment.release;
      assert.equal(plan.mode, "rollback");
      assert.equal(plan.sha, second.saved.head);
      assert.equal(state.saved.head, second.saved.head);
      assert.equal(evidence.archiveDigest, first.plan.archiveDigest);
      assert.equal(receipt.sha, first.saved.head);
      assert.equal(receipt.digest, first.saved.digest);
      assert.equal(receipt.activeAppVersionId, first.receipt.activeAppVersionId);
      assert.equal(receipt.previousAppVersionId, second.receipt.activeAppVersionId);
      await click("Back to workspace");
      await click("Project");
      await expect(page.getByText(/differs from the last recorded deployment/)).toBeVisible();
      await click("Continue in VS Code");
      await expect(dialog(page)).toContainText("belongs to another revision");
      await expect(dialog(page).getByLabel(/Include the simulated deployment receipt/)).toHaveCount(0);
      assert.deepEqual(await downloadBoard(page, "Download saved revision"), second.files);
      await dialog(page).getByRole("button", { name: "Compare with recorded app" }).click();
      await expect(dialog(page)).toContainText("selected an earlier app");
      await click("Read recorded commit");
      await expect(dialog(page)).toContainText("Files match the deployment receipt");
      const include = dialog(page).getByLabel(/Include the simulated receipt/);
      await expect(include).not.toBeChecked();
      await include.check();
      const source = await downloadBoard(page, "Download recorded app");
      assert.deepEqual(source, {
        ...first.files,
        ".azuresql/receipt.json": JSON.stringify(receipt, null, 2) + "\n",
      });
      assert.deepEqual(await release(page), state);
      return { source, receipt };
    });
  await page.close();
  clean();
  await checkContinuity(browser, first, second, business);
  const updateDir = test.info().outputPath("update");
  const restoredDir = test.info().outputPath("restored");
  const update = await verifyDesktopProject(
    { ...second.files, ".azuresql/receipt.json": second.raw },
    updateDir,
    "soon",
  );
  const rollback = await verifyDesktopProject(restored.source, restoredDir, "restored");
  assert.deepEqual(update, second.receipt);
  assert.deepEqual(rollback, restored.receipt);
  assert.equal(update.repoId, rollback.repoId);
  assert.notEqual(update.runId, rollback.runId);
  assert.notEqual(update.sha, rollback.sha);
  assert.notEqual(update.digest, rollback.digest);
  console.log("SQLAPP_UPDATE_FIXTURE=" + updateDir);
  console.log("SQLAPP_RESTORED_FIXTURE=" + restoredDir);
});
