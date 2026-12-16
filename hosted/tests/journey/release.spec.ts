import assert from "node:assert/strict";
import { exercise } from "./runtime.ts";
import { test, expect, type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import type { ProjectState } from "../../apps/web/journal.ts";
import { starter } from "../../scripts/starter.ts";
import { payload } from "../../packages/azure/plan.ts";
import { parse, sha256 } from "../../packages/contracts/index.ts";
import { compile, getModel } from "../../packages/compiler/model.ts";
import { localExample } from "../../packages/compiler/examples.ts";
import { withoutTask, requestPath } from "../../packages/github/source.ts";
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
import { downloadBoard, verifyDesktopProject } from "../browser/desktop.ts";
import { currentRequest } from "../../packages/agent-handoff/request.ts";

const business = "Hilltop equipment";
async function release(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("azure-sql-work-v1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<ProjectState>((resolve, reject) => {
        const get = db.transaction("projects").objectStore("projects").getAll();
        get.onsuccess = () => resolve(get.result.find((record) => record.data.saved)?.data);
        get.onerror = () => reject(get.error);
      });
    } finally {
      db.close();
    }
  });
}

test("follow one reviewed equipment loan change from a browser save to a real SQL write", async ({
  page,
  browser,
  baseURL,
}) => {
  const unexpected: string[] = [];
  assert(baseURL);
  const preview = new URL(baseURL);
  preview.port = String(Number(preview.port) + 1);
  await page.context().route("**/*", (route) => {
    const { origin } = new URL(route.request().url());
    if (origin === baseURL || origin === preview.origin) return route.continue();
    unexpected.push("external");
    return route.abort();
  });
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
    await click("Back to workspace");
    await click("Project");
    await click("Open in Codespaces");
    await dialog(page).getByRole("button", { name: "Continue in VS Code" }).click();
    await dialog(page)
      .getByLabel(/Include the simulated deployment receipt/)
      .check();
  });
  const { [".azuresql/receipt.json"]: raw, ...files } = await downloadBoard(page, "Download saved revision");
  const state = await release(page);
  await page.close();
  assert.deepEqual(unexpected, []);
  assert(state.saved && state.environment);
  const { saved, environment } = state;
  const { plan, receipt, evidence } = environment.release;
  assert.equal(environment.manualAt, undefined);
  assert.equal(receipt.environment, "simulation");
  assert.deepEqual(parse("Receipt", JSON.parse(raw)), receipt);
  assert.deepEqual(files, saved.files);
  assert.equal(saved.head, plan.sha);
  assert.equal(saved.head, receipt.sha);
  assert.equal(saved.digest, plan.digest);
  assert.equal(saved.digest, receipt.digest);
  assert.equal(Object.keys(files).filter((k) => requestPath.test(k)).length, 1);
  const request = await currentRequest(saved);
  assert.equal(request?.provider, "github");
  assert.equal(request?.scope, "add-field");
  const base = starter();
  const loans = localExample(base, base, "loans");
  const expected = compile(loans, { ...getModel(loans), businessName: business });
  // Never execute scripts or UI from an arbitrary project. Check every
  // executable byte against this checkout's known example before extraction.
  assert.deepEqual(withoutTask(files, base), expected);
  const bundle = await payload(base, { ...saved, files });
  assert.equal(bundle.archiveDigest, plan.archiveDigest);
  assert.equal(await sha256(bundle.bytes), evidence.archiveDigest);
  const runtime = Object.fromEntries(
    Object.entries(unzipSync(bundle.bytes)).map(([name, data]) => [name, strFromU8(data)]),
  );
  assert.deepEqual(
    runtime,
    Object.fromEntries(
      Object.entries(expected).filter(([name]) => name === "builder.yaml" || name.startsWith("dab/")),
    ),
  );
  assert.deepEqual(bundle.columns, [{ id: "equipment", kind: "shortText" }]);
  assert.equal(bundle.trusted["db/migrations/0002_equipment.sql"], files["db/migrations/0002_equipment.sql"]);
  await exercise(browser, runtime, bundle.trusted, saved.head, business);
  // The extension opens these same bytes without running the project.
  const folder = test.info().outputPath("project");
  const desktop = await verifyDesktopProject({ ...files, ".azuresql/receipt.json": raw }, folder);
  assert.deepEqual(desktop, receipt);
  console.log("SQLAPP_AGENT_FIXTURE=" + folder);
});
