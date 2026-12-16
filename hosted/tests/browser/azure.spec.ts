import AxeBuilder from "@axe-core/playwright";
import { sites } from "./origins.ts";
import { readFileSync } from "node:fs";
import { downloadBoard, verifyDesktopProject } from "./desktop.ts";
import { test, expect, type Page } from "@playwright/test";

import { button, dialog, select, target, authorize, approve } from "./workflow.ts";

const fit = async (page: Page) =>
  expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();

async function verified(page: Page, personalize = false) {
  await page.goto(personalize ? "/?template=task-board&variant=react-dab#equipment-loans" : "/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  if (personalize) {
    await expect(dialog(page)).toContainText("Review 10 changed files");
    await button(page, "Apply to draft").click();
    await expect(
      page.frameLocator("iframe[title='Sample app']").getByRole("button", { name: "Loans", exact: true }),
    ).toBeVisible();
    await page.getByLabel("Business name").fill("Desktop handoff");
    await page.getByLabel("Business name").press("Enter");
    await expect(page.locator("footer")).toContainText("Running on sample data");
  }
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  await page.getByLabel("Run verification after saving").check();
  await page.getByLabel(/Simulate accepting/).check();
  await button(page, "Save and verify").click();
  await button(page, "Continue to Azure").click();
  await button(page, "Connect demo Azure").click();
  await expect(page.locator("#subscription option")).toHaveCount(4);
}
test("a phone can check access, decline a region and review only after consenting to this target", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const outside: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith("http") && !sites.includes(r.url())) outside.push(r.url());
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

async function proof(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const req = indexedDB.open("azure-sql-work-v1");
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const records = await new Promise<any[]>((res, rej) => {
      const req = db.transaction("projects").objectStore("projects").getAll();
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    db.close();
    const project = records.find((x) => x.data.saved).data;
    const account = records.find((x) => x.data.resources).data;
    const repo = records.find((x) => x.data.repos).data.repos[0];
    return {
      head: repo.head,
      runs: repo.runs.length,
      ledger: repo.ledger,
      private: repo.meta.private,
      columnCount: project.environment?.release.evidence.columnCount,
      receipt: project.environment?.release.receipt,
      mode: project.environment?.release.plan.mode,
      manual: !!project.environment?.manualAt,
      grants: Object.keys(account.resources).filter(
        (k) => k.includes("federatedIdentityCredentials/") || k.includes("/roleAssignments/"),
      ).length,
      secret: /demo-azure"|local-placeholder|Bearer demo/.test(JSON.stringify(records)),
    };
  });
}
async function reconnect(page: Page) {
  await page.reload();
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  await button(page, "Connect demo Azure").click();
}
test("recover protected approval after reload and download a version receipt without recording a SQL claim", async ({
  page,
}) => {
  await verified(page);
  await target(page);
  await authorize(page);
  const state = await proof(page);
  expect(state).toMatchObject({ runs: 2, private: true, grants: 2, secret: false, manual: false });
  const hash = await dialog(page).locator(".review-digest").innerText();
  await reconnect(page);
  await expect(dialog(page).locator(".review-digest")).toHaveText(hash);
  await button(page, "Inspect workflow steps").click();
  const steps = dialog(page).getByRole("region", { name: "Workflow steps" });
  await expect(steps).toContainText("Review plan · Succeeded");
  await expect(steps).toContainText("Publish test app · Waiting");
  await expect(steps.getByRole("link")).toHaveCount(0);
  await expect(dialog(page).locator(".review-digest")).toHaveText(hash);
  expect(await proof(page)).toMatchObject({ runs: 2, grants: 2 });
  await approve(page);
  const result = await proof(page);
  expect(result).toMatchObject({
    head: state.head,
    runs: 2,
    mode: "create",
    manual: false,
    grants: 0,
    secret: false,
  });
  expect(result.ledger).not.toBe(state.ledger);
  const available = page.waitForEvent("download");
  await button(page, "Download receipt").click();
  const exportFile = await available;
  expect(exportFile.suggestedFilename()).toBe("receipt.json");
  const chunks: Buffer[] = [];
  for await (const chunk of await exportFile.createReadStream()) chunks.push(chunk);
  const record = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  expect(record).toEqual(result.receipt);
  expect(record).toMatchObject({ environment: "simulation", sha: state.head });
  const event = page.waitForEvent("download");
  await button(page, "Download calendar event").click();
  const calendar = await event;
  expect(calendar.suggestedFilename()).toBe("sql-test-review.ics");
  const text = readFileSync(await calendar.path(), "utf8");
  expect(text).toContain("SUMMARY:Simulation - Review SQL test resources");
  const day = await dialog(page).locator("time").getAttribute("datetime");
  expect(day).toMatch(/^\d{4}-\d\d-\d\d$/);
  expect(text).toContain("DTSTART;VALUE=DATE:" + day!.replaceAll("-", ""));
  expect(text).not.toContain(state.head);
  expect(text).not.toMatch(/demo-owner|rg-board|https?:|@/);
  await expect(dialog(page)).toContainText("Import the .ics file once");
  await button(page, "Simulate app check").click();
  await expect(dialog(page)).toContainText("Simulated check ·");
  expect((await proof(page)).manual).toBeTruthy();
  await button(page, "Back to workspace").click();
  await button(page, "Diagnostics").click();
  const report = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const data = readFileSync(await (await report).path(), "utf8");
  expect(data).not.toContain(state.head);
  expect(data).not.toContain("demo-owner");
  const events = JSON.parse(data).events;
  const samples = events.filter(
    (e: { action: string; result: string }) =>
      ["activate", "probe", "receipt"].includes(e.action) && e.result === "simulated",
  );
  expect(samples.map((e: { action: string }) => e.action)).toEqual(["activate", "probe", "receipt"]);
  expect(
    samples.every((e: { durationMs: number }) => Number.isInteger(e.durationMs) && e.durationMs >= 0),
  ).toBe(true);
  for (const name of ["deploymentJob", "activeRelease", "reviewEvent"]) {
    const records = events.filter((e: { action: string }) => e.action === name);
    expect(records).toHaveLength(1);
    expect(records[0].result).toBe("simulated");
    if (name !== "reviewEvent") expect(records[0].durationMs).toBeGreaterThan(0);
  }
});
test("cancel before approval, confirm the grant was removed and keep the saved revision", async ({
  page,
}) => {
  await verified(page);
  await target(page);
  await authorize(page);
  const initial = await proof(page);
  await button(page, "Stop deployment").click();
  await expect(dialog(page)).toContainText("Anything already created remains");
  await button(page, "Request cancellation").click();
  await expect(dialog(page)).toContainText("Workflow cancelled");
  await button(page, "Close deployment").click();
  await button(page, "Confirm close").click();
  await expect(button(page, "Continue to Azure")).toBeEnabled();
  expect(await proof(page)).toMatchObject({ head: initial.head, runs: 2, grants: 0, secret: false });
});

test("an additive migration retains newer columns when the previous app is restored", async ({ page }) => {
  test.setTimeout(105000);
  await verified(page);
  await target(page);
  await authorize(page);
  await approve(page);
  const before = await proof(page);
  const originalReview = await dialog(page).locator("time").innerText();
  await button(page, "Simulate app check").click();
  await expect(dialog(page)).toContainText("Simulated check ·");
  await button(page, "Back to workspace").click();
  await page.locator("nav.tabs>button").filter({ hasText: "Data" }).click();
  await page.getByLabel("Label", { exact: true }).fill("Customer reference");
  await button(page, "Apply field").click();
  await button(page, "Publish").click();
  await page.getByLabel("Run verification after saving").check();
  await page.getByLabel(/Simulate accepting/).check();
  await button(page, "Save and verify").click();
  await button(page, "Continue to Azure").click();
  await target(page);
  await expect(dialog(page)).toContainText("Add 1 nullable field");
  await authorize(page, "Apply migration and deploy");
  await approve(page);
  const after = await proof(page);
  await expect(dialog(page).locator("time")).toHaveText(originalReview);
  expect(after).toMatchObject({
    mode: "migrate",
    columnCount: before.columnCount + 1,
    runs: 4,
    grants: 0,
    manual: false,
  });
  expect(after.head).not.toBe(before.head);
  expect(after.receipt.previousAppVersionId).toBe(before.receipt.activeAppVersionId);
  await button(page, "Back to workspace").click();
  await button(page, "Publish").click();
  await button(page, "Continue to Azure").click();
  await target(page, true);
  await authorize(page, "Restore previous app");
  await approve(page);
  const restored = await proof(page);
  await expect(dialog(page).locator("time")).toHaveText(originalReview);
  expect(restored).toMatchObject({
    head: after.head,
    mode: "rollback",
    columnCount: after.columnCount,
    runs: 5,
    grants: 0,
    manual: false,
  });
  expect(restored.receipt).toMatchObject({
    sha: before.head,
    activeAppVersionId: before.receipt.activeAppVersionId,
    previousAppVersionId: after.receipt.activeAppVersionId,
  });
});

test("compare a previous release, recover an offline read and export only its verified source", async ({
  page,
}) => {
  await verified(page);
  await target(page);
  await authorize(page);
  await approve(page);
  const initial = await proof(page);
  await button(page, "Back to workspace").click();
  await button(page, "Design").click();
  const business = page.getByLabel("Business name");
  await business.fill("Next saved board");
  await business.press("Enter");
  await button(page, "Publish").click();
  await expect(dialog(page)).toContainText("The saved revision is unchanged");
  await button(page, "Save changes to GitHub").click();
  await expect(dialog(page)).toContainText("This draft matches the saved source.");
  await button(page, "Back to workspace").click();
  const newer = await proof(page);
  expect(newer.head).not.toEqual(initial.head);
  expect(newer.receipt).toEqual(initial.receipt);
  await page.reload();
  await expect(business).toHaveValue("Next saved board");
  await business.fill("More local changes");
  await business.press("Enter");
  await button(page, "Project").click();
  await button(page, "Compare with recorded app").click();
  const compare = dialog(page);
  const read = compare.getByRole("button", { name: "Read recorded commit" });
  await expect(read).toBeDisabled();
  await expect(compare).toContainText(initial.head.slice(0, 12));
  await expect(compare).toContainText(newer.head.slice(0, 12));
  await expect(compare).not.toContainText("More local changes");
  await button(page, "Connect demo account").click();
  await expect(read).toBeEnabled();
  await page.route("**/controls.json", (route) => route.abort(), { times: 1 });
  await read.click();
  await expect(compare.getByRole("alert")).toContainText("Couldn’t check whether");
  await expect(button(page, "Download recorded app")).toHaveCount(0);
  await read.click();
  await expect(compare.getByRole("heading", { name: "Files match the deployment receipt" })).toBeFocused();
  await expect(compare.locator(".diff")).toContainText("Next saved board");
  await expect(compare).not.toContainText("More local changes");
  await compare.getByLabel("Changed file").selectOption("dab/ui/src/generated/model.ts");
  await expect(compare.locator(".diff")).toContainText("dab");
  const include = compare.getByLabel(/Include the simulated receipt/);
  await expect(include).not.toBeChecked();
  const original = await downloadBoard(page, "Download recorded app");
  expect(original["model/app.json"]).not.toContain("Next saved board");
  expect(original[".azuresql/receipt.json"]).toBeUndefined();
  await include.check();
  const receipt = await downloadBoard(page, "Download recorded app");
  expect(receipt).toEqual({
    ...original,
    ".azuresql/receipt.json": JSON.stringify(initial.receipt, null, 2) + "\n",
  });

  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ colorScheme: "dark" });
  await fit(page);
  if (page.context().browser()?.browserType().name() === "chromium") {
    const results = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
  }
  await page.keyboard.press("Escape");
  await button(page, "Compare with recorded app").click();
  await expect(read).toBeEnabled();
  await expect(button(page, "Download recorded app")).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(await proof(page)).toEqual(newer);
  await button(page, "Design").click();
  await expect(business).toHaveValue("More local changes");
  await button(page, "Workspace tools").click();
  await button(page, "Diagnostics and privacy").click();
  const ready = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const report = readFileSync(await (await ready).path(), "utf8");
  expect(report).toContain("releaseSource");
  expect(report).toContain("releaseExport");
  for (const text of [
    initial.head,
    newer.head,
    "More local changes",
    "Next saved board",
    "demo-owner",
    ".azuresql/receipt.json",
  ])
    expect(report).not.toContain(text);
});

async function resource(page: Page, name: string, typed = false) {
  await button(page, name).click();
  const confirmation = button(page, "Confirm " + name.toLowerCase());
  if (typed) {
    const phrase = await page.locator(".resource-confirm strong").innerText();
    const field = page.locator(".resource-confirm input");
    await expect(confirmation).toBeDisabled();
    await field.fill(phrase + "-other");
    await expect(confirmation).toBeDisabled();
    await field.fill(phrase);
  }
  await confirmation.click();
  await expect(page.locator(".management-state")).toContainText(name + " · Change confirmed");
}
test("manage a test app on a phone, recheck its inventory and require individual resource confirmations", async ({
  page,
}) => {
  test.setTimeout(105000);
  await verified(page);
  await target(page);
  await authorize(page);
  await approve(page);
  await button(page, "Open project").click();
  await expect(page.locator(".project-release")).toContainText("Simulated test environment");
  await button(page, "Manage resources").click();
  await button(page, "Find release on GitHub").click();
  await button(page, "Load release record").click();
  await expect(dialog(page)).toContainText("Release record loaded");
  await button(page, "Refresh resources").click();
  await expect(button(page, "Stop app")).toBeEnabled();
  await button(page, "Verify active release").click();
  await button(page, "Simulate app check").click();
  await expect(dialog(page)).toContainText("Simulated check ·");
  await button(page, "Back to resources").click();
  await page.setViewportSize({ width: 360, height: 780 });
  await fit(page);
  await expect(button(page, "Download calendar event")).toBeVisible();
  await expect(button(page, "Remove empty group")).toBeDisabled();
  await expect(button(page, "Delete database")).toBeDisabled();
  await resource(page, "Stop app");
  await resource(page, "Start app");
  await resource(page, "Stop app");
  await resource(page, "Close network rule", true);
  await expect(button(page, "Start app")).toBeDisabled();
  await resource(page, "Remove app", true);
  await button(page, "Delete database").click();
  await fit(page);
  await button(page, "Cancel").click();
  await expect(page.locator(".resource-rows")).toContainText("online");
  await resource(page, "Delete database", true);
  await resource(page, "Remove SQL server", true);
  await resource(page, "Remove app identity", true);
  await resource(page, "Remove deploy identity", true);
  await resource(page, "Remove empty group", true);
  await expect(dialog(page)).toContainText("dedicated group is absent");
  await expect(button(page, "Download calendar event")).toHaveCount(0);
  await button(page, "Back to workspace").click();
  await expect(page.locator("section.project")).toContainText("Group removed");
  await expect(button(page, "Publish update")).toBeDisabled();
  expect(await proof(page)).toMatchObject({ private: true, runs: 2, grants: 0, secret: false });
  await page.reload();
  await button(page, "Publish").click();
  await expect(dialog(page)).toContainText("Simulated private save");
  await button(page, "Connect demo account").click();
  // The local save appears before reconnecting. Wait for actual account
  // access and the resulting layout before leaving this phone dialog.
  await expect(dialog(page)).toContainText("Connected as demo-owner");
  await expect(button(page, "Compare with GitHub")).toBeEnabled();
  await button(page, "Back to workspace").click();
  await expect(dialog(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.locator("nav.tabs>button").filter({ hasText: "Project" }).click();
  await button(page, "Manage resources").click();
  await button(page, "Connect demo Azure").click();
  await button(page, "Refresh resources").click();
  const previous = await proof(page);
  await button(page, "Archive removed environment").click();
  await button(page, "Confirm archive").click();
  await expect(dialog(page)).toContainText("Environment archived");
  await button(page, "Back to workspace").click();
  await button(page, "Publish").click();
  await button(page, "Continue to Azure").click();
  await target(page);
  await authorize(page);
  await approve(page);
  const fresh = await proof(page);
  expect(fresh.head).toBe(previous.head);
  expect(fresh.receipt.operationId).not.toBe(previous.receipt.operationId);
  expect(fresh.receipt.previousAppVersionId).toBeUndefined();
  expect(fresh.mode).toBe("create");
});

test("visitor consent can be blocked on an active app and cleared by a later check", async ({ page }) => {
  test.setTimeout(90000);
  await verified(page);
  await target(page);
  await authorize(page);
  await approve(page);
  const before = await proof(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await button(page, "Trouble checking the app?").click();
  await expect(dialog(page)).toContainText("Request for your administrator");
  await expect(dialog(page)).toContainText("https://app.example.invalid");
  await expect(dialog(page)).toContainText("Nothing is sent from here");
  await fit(page);
  await button(page, "Record problem on this device").click();
  await expect(dialog(page)).toContainText("Simulated issue · Administrator approval required");
  await expect(dialog(page)).toContainText("Deployment rehearsal complete");
  await button(page, "Open project").click();
  await expect(page.locator(".project-release")).toContainText("Administrator approval required");
  expect(await proof(page)).toMatchObject({ runs: 2, manual: false, grants: 0, ledger: before.ledger });
  await page.reload();
  await page.setViewportSize({ width: 1350, height: 900 });
  await page.locator("nav.tabs>button").filter({ hasText: "Project" }).click();
  await expect(page.locator(".project-release")).toContainText("Administrator approval required");
  await button(page, "Check deployment").click();
  await button(page, "Connect demo account").click();
  await button(page, "Connect demo Azure").click();
  await button(page, "Refresh resources").click();
  await button(page, "Verify active release").click();
  await expect(dialog(page)).toContainText("Simulated issue · Administrator approval required");
  const choice = page.getByLabel("What happened?");
  for (const [value, advice] of [
    ["access", "Keep anonymous access disabled"],
    ["waking", "90 seconds"],
    ["allowance", "pause at limit"],
    ["version", "displayed commit"],
    ["data", "remove it if present"],
  ]) {
    await choice.selectOption(value);
    await expect(dialog(page)).toContainText(advice);
  }
  await button(page, "Record problem on this device").click();
  await expect(dialog(page)).toContainText("Simulated issue · Read, write or cleanup failed");
  await button(page, "Simulate app check").click();
  await expect(dialog(page)).toContainText("Simulated check ·");
  await expect(dialog(page)).not.toContainText("Simulated issue ·");
  expect(await proof(page)).toMatchObject({ runs: 2, manual: true, grants: 0, ledger: before.ledger });
});

test("desktop handoff downloads the matching saved project and opt-in receipt separately from the draft", async ({
  page,
}, info) => {
  await verified(page, true);
  await target(page);
  await authorize(page);
  await approve(page);
  const result = await proof(page);
  await button(page, "Back to workspace").click();
  await button(page, "Design").click();
  await page.getByLabel("Business name").fill("Newer local draft");
  await page.getByLabel("Business name").press("Enter");
  await button(page, "Project").click();
  await button(page, "Open in Codespaces").click();
  await expect(dialog(page)).toContainText("missing from your last save");
  await expect(dialog(page)).toContainText("no Codespace");
  await expect(dialog(page).locator("a")).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Continue in VS Code" }).click();
  await expect(dialog(page)).toContainText("Your newer draft edits will stay here");
  const check = dialog(page).getByLabel(/Include the simulated deployment receipt/);
  await expect(check).not.toBeChecked();
  const draft = await downloadBoard(page, "Download project");
  expect(draft["model/app.json"]).toContain("Newer local draft");
  expect(draft[".azuresql/receipt.json"]).toBeUndefined();
  const saved = await downloadBoard(page, "Download saved revision");
  expect(saved["model/app.json"]).toContain("Desktop handoff");
  expect(saved[".azuresql/receipt.json"]).toBeUndefined();
  await check.check();
  const files = await downloadBoard(page, "Download saved revision");
  const output = info.outputPath("project");
  const receipt = await verifyDesktopProject(files, output);
  expect(receipt).toEqual(result.receipt);
  expect(files).toEqual({ ...saved, ".azuresql/receipt.json": JSON.stringify(receipt, null, 2) + "\n" });
  await page.setViewportSize({ width: 320, height: 660 });
  await fit(page);
  if (info.project.name === "chromium") console.log("SQLAPP_BOARD_FIXTURE=" + output);
});
