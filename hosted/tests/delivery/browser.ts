import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { readFileSync } from "node:fs";
import { chromium, expect, type Locator } from "@playwright/test";
import type { Published } from "../../packages/azure/plan.ts";
import { pilotName, simulatedOrg } from "../../packages/rehearsal/github.ts";
import { interceptSite, web } from "../stage/intercept-site.ts";
import { button, dialog, target as choose } from "../browser/workflow.ts";
import { verification, type Checks } from "./verify.ts";
import type { Launch } from "./run.ts";

export async function workspace(t: TestContext, root: string, checks: Checks) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1440, height: 950 },
  });
  context.setDefaultTimeout(15000);
  let page = await context.newPage();
  const click = (text: string) => button(page, text).click();
  let modal = dialog(page);
  const issues: string[] = [];
  context.on("weberror", (error) => issues.push(error.error().name));
  let network: Awaited<ReturnType<typeof interceptSite>>;
  async function launch({ github, azure, target }: Launch) {
    const check = verification(t, github, checks);
    network = await interceptSite(context, root, check.transport, false, { azure, target });
    const { identity } = network;
    t.after(() => {
      assert.deepEqual([...issues, ...network.failures], []);
    });
    await page.goto(web);
    await expect(page.locator("footer")).toContainText("Running on sample data");
    assert.equal(network.metrics, 0);
    await click("Diagnostics");
    await page.getByLabel("Share these measurements").check();
    await click("Close");
    await page.locator("nav.tabs").getByRole("button", { name: "Data", exact: true }).click();
    await page.getByLabel("Label", { exact: true }).fill("Reference");
    await page.getByLabel("Column name", { exact: true }).fill("reference");
    await click("Review SQL changes");
    await expect(modal).toContainText("ALTER TABLE dbo.Tasks ADD [reference] nvarchar(80) NULL;");
    await modal.getByRole("button", { name: "Apply field", exact: true }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.locator(".save-status")).toContainText("Saved in this browser");
    await click("Publish");
    await expect(modal).not.toContainText("Simulation");
    await click("Connect GitHub");
    await expect(modal).toContainText("Connected as demo-owner");
    assert.equal(network.exchanges, 1);
    await modal.getByText("Use an organization repository", { exact: true }).click();
    await page.getByLabel("GitHub organization", { exact: true }).fill(simulatedOrg.login);
    await click("Check organization access");
    await expect(modal).toContainText("App access · " + simulatedOrg.login);
    await page.getByLabel("Repository name", { exact: true }).fill(pilotName);
    await click("Inspect initialized repository");
    await expect(modal).toContainText(simulatedOrg.login + "/" + pilotName + " · ID");
    await click("Replace README and save");
    await expect(modal).toContainText("Saved on GitHub");
    await page.getByLabel(/I agree to the SQL Server/).check();
    await click("Run verification");
    await expect(button(page, "Refresh checks")).toBeEnabled();
    await expect(button(page, "Continue to Azure")).toHaveCount(0);
    await check.complete();
    await click("Refresh checks");
    await expect(modal).toContainText("Actions · Checks passed");
    await click("Continue to Azure");
    await click("Connect Azure");
    await expect(modal).toContainText("Microsoft Entra member");
    await expect(page.locator("#subscription option")).toHaveCount(4);
    await choose(page);
    await expect(modal).toContainText(target.group);
    assert.equal(identity.state.exchanges, 1);
    assert.ok(identity.state.requests > 7);
    assert.equal(identity.state.writes, 0);
    const deploy = button(page, "Deploy test app");
    await expect(deploy).toBeDisabled();
    await page.getByLabel(/I reviewed the code/).check();
    await expect(deploy).toBeDisabled();
    await page.getByLabel(/I authorize this use/).check();
    await deploy.click();
    await expect(modal).toContainText("A separate reviewer must approve", { timeout: 20000 });
    await expect(modal).toContainText("Deploy access · Granted");
    await expect(button(page, "Simulate reviewer approval")).toHaveCount(0);
    assert.equal(identity.state.writes, 4);
    const digest = modal.locator(".review-digest");
    await expect(digest).toHaveText(/^Deploy sha256:[a-f0-9]{64}$/);
    return digest.innerText();
  }
  async function leave() {
    await expect.poll(() => network.sent.map((m) => m.action)).toContain("deployApproved");
    const url = page.url();
    assert.equal(new URL(url).origin, web);
    await page.close();
    return async (digest: string) => {
      page = await context.newPage();
      modal = dialog(page);
      await page.goto(url);
      await click("Diagnostics");
      const consent = page.getByLabel("Share these measurements");
      await expect(consent).not.toBeChecked();
      await consent.check();
      await click("Close");
      await click("Publish");
      await expect(button(page, "Check deployment")).toBeDisabled();
      await expect(button(page, "Download receipt")).toHaveCount(0);
      await click("Connect GitHub");
      await expect(button(page, "Check deployment")).toBeDisabled();
      await click("Connect Azure");
      await expect(button(page, "Check deployment")).toBeEnabled();
      await expect(modal.locator(".review-digest")).toHaveText(digest);
      assert.equal(network.identity.state.writes, 4);
      assert.equal(network.exchanges, 2);
      assert.equal(network.identity.state.exchanges, 2);
    };
  }
  async function failed() {
    await click("Check deployment");
    await expect(modal).toContainText("Deployment needs attention");
    await expect(modal).toContainText("Removal confirmed");
    await expect(button(page, "Download receipt")).toHaveCount(0);
    await expect(modal.getByRole("link", { name: "Open test app check" })).toHaveCount(0);
    await click("Close deployment");
    await click("Confirm close");
    await expect(button(page, "Continue to Azure")).toBeEnabled();
    await expect
      .poll(() => network.sent.filter((m) => m.action === "deploymentJob").map((m) => m.result))
      .toEqual(["fail"]);
    assert.ok(!network.sent.some((m) => m.action === "activeRelease"));
    assert.equal(network.identity.state.writes, 6);
  }
  async function finish({ receipt, evidence, plan }: Published) {
    const check = button(page, "Check deployment");
    if (await check.isVisible()) await check.click();
    await expect(modal).toContainText("Deployment confirmed", { timeout: 30000 });
    await expect(modal).toContainText("Release recorded. Temporary role and trust removed.");
    await expect(modal).toContainText(receipt.sha.slice(0, 10));
    await expect(modal.getByRole("link", { name: "Open test app check" })).toHaveAttribute(
      "href",
      evidence.origin + "/verify/",
    );
    await expect(button(page, "Record my confirmation")).toBeDisabled();
    assert.equal(network.identity.state.writes, 6);
    const download = page.waitForEvent("download");
    await click("Download receipt");
    const file = await download;
    assert.equal(file.suggestedFilename(), "receipt.json");
    assert.deepEqual(JSON.parse(readFileSync(await file.path(), "utf8")), receipt);
    const actions = () => network.sent.map((m) => m.action);
    await expect
      .poll(actions)
      .toEqual(expect.arrayContaining(["deployApproved", "deploymentJob", "activeRelease", "export"]));
    assert.ok(!actions().includes("visitorCheck"));
    const metrics = JSON.stringify([network.events, network.sent]);
    for (const privateValue of [
      network.code,
      network.token,
      network.secret,
      ...network.identity.privateValues,
      plan.sha,
      plan.operationId,
      plan.group,
      simulatedOrg.login,
      pilotName,
      evidence.origin,
      "reference",
    ])
      assert.ok(!metrics.includes(privateValue));
    assert.deepEqual(network.failures, []);
  }
  async function checkApp(run: (link: Locator) => Promise<void>) {
    await run(modal.getByRole("link", { name: "Open test app check" }));
    // The application has no channel to report a success to the editor.
    await expect(button(page, "Record my confirmation")).toBeDisabled();
    await modal.getByLabel(/I saw the read, save, reload/).check();
    await click("Record my confirmation");
    await expect(modal).toContainText("App check recorded");
    await expect
      .poll(() => network.sent.filter((m) => m.action === "visitorCheck").map((m) => m.result))
      .toEqual(["manual"]);
    assert.deepEqual(network.failures, []);
  }
  return { launch, leave, failed, finish, checkApp };
}
