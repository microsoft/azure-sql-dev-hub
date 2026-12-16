import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { cardPath, modelPath } from "../../packages/compiler/model.ts";
import { downloadBoard } from "./desktop.ts";

const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const dlg = (p: Page) => p.getByRole("dialog");
const frame = (p: Page) => p.frameLocator("iframe[title='Sample app']");
const text = (p: Page) => p.locator("textarea.text-editor");
const saved = (p: Page) => expect(p.locator(".save-status")).toHaveText("Saved in this browser");
const running = (p: Page) => expect(p.locator("footer")).toContainText("Running on sample data");
const sample = "Sketch the launch page";

async function diagnostics(page: Page) {
  await button(page, "Diagnostics").click();
  const got = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const report = readFileSync(await (await got).path(), "utf8");
  expect(report).not.toMatch(
    /Mount failed|Stable ·|TaskCard|const bad|No space for a spare|Sketch the launch page/,
  );
  return JSON.parse(report).events;
}

async function editor(page: Page) {
  await page.goto("/");
  await running(page);
  await button(page, "Code").click();
  await button(page, "Text editor").click();
  return text(page).inputValue();
}
async function pauseForEdits(page: Page) {
  await button(page, "Design").click();
  await button(page, "Pause preview").click();
  await button(page, "Code").click();
  await button(page, "Text editor").click();
}
async function backup(page: Page, change?: "tamper" | "starter") {
  return page.evaluate(
    async ({ change, cardPath }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("azure-sql-board-v1", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise<{ present: boolean; revision: number; old?: string; current?: string }>(
          (resolve, reject) => {
            const tx = db.transaction("drafts", change ? "readwrite" : "readonly");
            const table = tx.objectStore("drafts");
            const read = table.get("task-board");
            tx.onabort = () => reject(tx.error);
            read.onsuccess = () => {
              const record = read.result;
              if (change && record?.recovery) {
                if (change === "tamper") record.recovery.edits["db/grants.sql"] = "changed";
                else record.recovery.starterHash = "sha256:" + "0".repeat(64);
                table.put(record, "task-board");
              }
              tx.oncomplete = () =>
                resolve({
                  present: !!record?.recovery,
                  revision: record?.revision,
                  old: record?.recovery?.edits[cardPath],
                  current: record?.edits[cardPath],
                });
            };
          },
        );
      } finally {
        db.close();
      }
    },
    { change, cardPath },
  );
}

test("repair one component after reload, preserve later work and support undo and redo", async ({
  page,
  browserName,
}) => {
  const original = await editor(page);
  const revised = original.replace("{task.title}", "Earlier · {task.title}");
  await text(page).fill(revised);
  await expect(frame(page).getByText("Earlier · " + sample)).toBeVisible();
  await running(page);
  await saved(page);
  await expect.poll(async () => (await backup(page)).present).toBe(false);
  const broken = original + "\nconst privateBroken = ;";
  await text(page).fill(broken);
  await expect(button(page, "Recover source")).toBeVisible();
  await saved(page);
  await button(page, "Design").click();
  await button(page, "Use grape").click();
  await saved(page);
  expect(await backup(page)).toMatchObject({ old: revised, current: broken });
  await page.reload();
  const repair = button(page, "Recover source");
  await repair.focus();
  await repair.press("Enter");
  const panel = dlg(page);
  await expect(panel.getByLabel("Restore from last preview")).toHaveValue(cardPath);
  await expect(panel.locator(".diff")).toContainText("Earlier");
  await expect(panel.locator(".diff")).toContainText("privateBroken");
  await expect(panel).not.toContainText("Keep this tab open");
  const before = await downloadBoard(page, "Download current draft");
  expect(before[cardPath]).toEqual(broken);
  expect(JSON.stringify(before)).not.toContain("Earlier ·");
  expect(Object.keys(before).some((name) => name.includes("recovery"))).toBe(false);
  await panel.getByLabel("Restore from last preview").selectOption("");
  await expect(panel.getByLabel("Inspect 3 changed files")).toBeVisible();
  await panel.getByLabel("Inspect 3 changed files").selectOption(modelPath);
  await expect(panel.locator(".diff")).toContainText("grape");
  await page.keyboard.press("Escape");
  await expect(repair).toBeFocused();
  await repair.click();
  if (browserName === "chromium") {
    const audit = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      audit.violations.filter((v) => ["critical", "serious"].includes(v.impact || "")).map((v) => v.id),
    ).toEqual([]);
  }
  await page.setViewportSize({ width: 320, height: 680 });
  expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  const version = (await backup(page)).revision;
  await button(page, "Restore file").click();
  await expect(frame(page).getByText("Earlier · " + sample)).toBeVisible();
  await expect(frame(page).locator("html")).toHaveAttribute("data-theme", "grape");
  await expect.poll(async () => (await backup(page)).present).toBe(false);
  expect((await backup(page)).revision).toBe(version + 1);
  await button(page, "Undo").click();
  await expect(button(page, "Recover source")).toBeVisible();
  await button(page, "Redo").click();
  await running(page);
  await saved(page);
  await page.reload();
  await expect(frame(page).getByText("Earlier · " + sample)).toBeVisible();
  await expect(frame(page).locator("html")).toHaveAttribute("data-theme", "grape");
});

test("a broken model can recover its SQL outputs and keep a separate component edit", async ({ page }) => {
  const original = await editor(page);
  await button(page, "Data").click();
  await page.getByLabel("Label", { exact: true }).fill("Project tag");
  await button(page, "Apply field").click();
  await running(page);
  await button(page, "Code").click();
  await button(page, "Text editor").click();
  const file = page.getByLabel("Project file");
  await file.selectOption(modelPath);
  const model = await text(page).inputValue();
  await text(page).fill("{");
  await expect(button(page, "Recover source")).toBeVisible();
  await file.selectOption(cardPath);
  const newer = original.replace("{task.title}", "Latest · {task.title}");
  await text(page).fill(newer);
  await saved(page);
  await page.reload();
  await button(page, "Recover source").click();
  await expect(dlg(page).getByLabel("Restore from last preview")).toHaveValue(modelPath);
  await expect(dlg(page)).toContainText("regenerates");
  const list = dlg(page).getByLabel(/Inspect .* changed files/);
  await list.selectOption("db/migrations/0002_projectTag.sql");
  await expect(dlg(page).locator(".diff")).toContainText("ADD [projectTag]");
  await button(page, "Restore file").click();
  await expect(frame(page).getByText("Latest · " + sample)).toBeVisible();
  await button(page, "Project").click();
  await button(page, "Continue in VS Code").click();
  const files = await downloadBoard(page, "Download project");
  expect(files[modelPath]).toBe(model);
  expect(files[cardPath]).toBe(newer);
  expect(files["db/migrations/0002_projectTag.sql"]).toContain("ADD [projectTag]");
});

test("a phone can recover the entire draft and remove the hidden copy with local data", async ({ page }) => {
  const original = await editor(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await text(page).fill(original + "\nconst badInitial = ;");
  await button(page, "Recover source").click();
  await dlg(page).getByLabel("Restore from last preview").selectOption("");
  await button(page, "Restore entire draft").click();
  await running(page);
  await saved(page);
  await expect(text(page)).toHaveValue(original);
  await button(page, "Undo").click();
  await expect(button(page, "Recover source")).toBeVisible();
  await saved(page);
  expect((await backup(page)).present).toBe(true);
  await button(page, "Workspace tools").click();
  await dlg(page).getByRole("button", { name: "Project", exact: true }).click();
  await button(page, "Manage resources").click();
  await button(page, "Remove local copy").click();
  await page.getByLabel("Type REMOVE to confirm").fill("REMOVE");
  await Promise.all([page.waitForEvent("load"), button(page, "Confirm removal").click()]);
  await running(page);
  const record = await backup(page);
  expect(record.present).toBe(false);
  expect(record.current).toBeUndefined();
  await expect(frame(page).getByText(sample)).toBeVisible();
});

test("the newest edit wins when there is room for only one copy", async ({ page }) => {
  const original = await editor(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "drafts" && value.recovery)
        throw new DOMException("No space for a spare", "QuotaExceededError");
      return put.call(this, value, key);
    };
  });
  const broken = original + "\nconst bad = ;";
  await text(page).fill(broken);
  await button(page, "Recover source").click();
  await saved(page);
  await expect(dlg(page)).toContainText("Keep this tab open");
  expect(await backup(page)).toMatchObject({ present: false, current: broken });
  await button(page, "Keep editing").click();
  expect(await diagnostics(page)).toContainEqual(
    expect.objectContaining({ action: "previewBackup", result: "fail", cause: "quota" }),
  );
  await page.reload();
  await button(page, "Recover source").click();
  await expect(dlg(page)).toContainText("No earlier preview");
  await button(page, "Restore file").click();
  await running(page);
});

for (const kind of ["starter", "tamper"] as const)
  test(
    "ignore a recovery copy with mismatched " + kind + " while retaining the latest draft",
    async ({ page }) => {
      const original = await editor(page);
      await text(page).fill(original.replace("{task.title}", "Custom · {task.title}"));
      await expect(frame(page).getByText("Custom · " + sample)).toBeVisible();
      await running(page);
      await text(page).fill(original + "\nconst broken = ;");
      await expect(button(page, "Recover source")).toBeVisible();
      await saved(page);
      const stored = await backup(page, kind);
      expect(stored.old).toContain("Custom ·");
      await page.reload();
      await button(page, "Recover source").click();
      await expect(dlg(page)).toContainText("No earlier preview");
      await expect(dlg(page)).not.toContainText("Custom ·");
      await expect(dlg(page)).toContainText("const broken");
      await button(page, "Restore file").click();
      await running(page);
      await expect(frame(page).getByText(sample, { exact: true })).toBeVisible();
    },
  );

test("a new file has no template reset, then resets only to its saved revision", async ({ page }) => {
  await page.goto("/?template=task-board&variant=react-dab#equipment-loans");
  await button(page, "Apply to draft").click();
  await running(page);
  await button(page, "Code").click();
  const path = "dab/ui/src/components/LoanDesk.tsx";
  await page.getByLabel("Project file").selectOption(path);
  await expect(page.getByText("New file", { exact: true })).toBeVisible();
  await expect(button(page, "Reset file")).toHaveCount(0);
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  await button(page, "Save to GitHub only").click();
  await expect(dlg(page)).toContainText("Simulated private save");
  await button(page, "Back to workspace").click();
  await expect(button(page, "Reset file")).toBeDisabled();
  await button(page, "Text editor").click();
  const savedFile = await text(page).inputValue();
  expect(savedFile).toContain("LoanEditor");
  await text(page).fill(savedFile + "\n// test change");
  await button(page, "Reset file").click();
  await expect(dlg(page)).toContainText("last saved GitHub");
  await expect(dlg(page).locator(".removed")).toContainText("// test change");
  await expect(dlg(page).locator(".added")).toHaveCount(0);
  await dlg(page).getByRole("button", { name: "Reset file", exact: true }).click();
  await expect(text(page)).toHaveValue(savedFile);
  await running(page);
});

test("a failed mount cannot mark its own source healthy or replace the working copy", async ({ page }) => {
  const original = await editor(page);
  const previous = original.replace("{task.title}", "Stable · {task.title}");
  await text(page).fill(previous);
  await expect(frame(page).getByText("Stable · " + sample)).toBeVisible();
  await running(page);
  const broken =
    original + '\nwindow.dispatchEvent(new ErrorEvent("error", {error: new Error("Mount failed")}));';
  await text(page).fill(broken);
  await expect(page.locator(".canvas .warning")).toContainText("Mount failed");
  await expect(frame(page).getByText("Stable · " + sample)).toBeVisible();
  await saved(page);
  await expect(page.locator("footer")).toContainText("Check preview");
  expect(await backup(page)).toMatchObject({ old: previous, current: broken });
  await button(page, "Recover source").click();
  await expect(dlg(page).locator(".diff")).toContainText("Stable");
  await button(page, "Restore file").click();
  await running(page);
  await expect(text(page)).toHaveValue(previous);
  await expect.poll(async () => (await backup(page)).present).toBe(false);
  const events = await diagnostics(page);
  expect(events).toContainEqual(expect.objectContaining({ action: "previewRepair", result: "pass" }));
  expect(events).toContainEqual(
    expect.objectContaining({ action: "render", result: "fail", cause: "runtime" }),
  );
});

test("resuming in a new frame needs a new successful render even after an earlier success", async ({
  page,
}) => {
  const original = await editor(page);
  const previous = original.replace("{task.title}", "Working · {task.title}");
  await text(page).fill(previous);
  await expect(frame(page).getByText("Working · " + sample)).toBeVisible();
  await running(page);
  await pauseForEdits(page);
  await expect(page.locator("footer")).toContainText("Preview paused");
  await expect(page.locator("iframe")).toHaveCount(0);
  const broken = original + "\nconst issue = ;";
  await text(page).fill(broken);
  await saved(page);
  expect(await backup(page)).toMatchObject({ old: previous, current: broken });
  await page.route("**/workers/compile.js", (route) => route.abort());
  await page.locator(".preview-box").getByRole("button", { name: "Resume preview" }).click();
  await expect(page.locator(".canvas .warning")).toContainText("compiler stopped");
  await expect(page.locator(".canvas .warning")).toContainText("Cannot show this preview");
  await expect(frame(page).getByText("Working · " + sample)).toHaveCount(0);
  await page.unroute("**/workers/compile.js");
  await button(page, "Restart preview").click();
  await expect(button(page, "Jump to error")).toBeVisible();
  await button(page, "Recover source").click();
  await expect(dlg(page).locator(".diff")).toContainText("Working");
  await button(page, "Restore file").click();
  await running(page);
  await expect(frame(page).getByText("Working · " + sample)).toBeVisible();
});

test("a late success in one tab cannot retire a newer draft's working copy", async ({ page, context }) => {
  const original = await editor(page);
  await pauseForEdits(page);
  const previous = original.replace("{task.title}", "First · {task.title}");
  await text(page).fill(previous);
  await saved(page);
  expect(await backup(page)).toMatchObject({ old: original, current: previous });
  const other = await context.newPage();
  expect(await editor(other)).toEqual(previous);
  await expect.poll(async () => (await backup(other)).present).toBe(false);
  const broken = original + "\nconst unfinished = ;";
  await text(other).fill(broken);
  await expect(button(other, "Recover source")).toBeVisible();
  await saved(other);
  const copy = await backup(other);
  expect(copy).toMatchObject({ old: previous, current: broken });
  await page.locator(".preview-box").getByRole("button", { name: "Resume preview" }).click();
  await running(page);
  await expect(frame(page).getByText("First · " + sample)).toBeVisible();
  await text(page).fill(original + "\n// edit after conflict");
  await expect(page).toHaveURL(/draft=/);
  expect(await backup(other)).toEqual(copy);
  await other.reload();
  await button(other, "Recover source").click();
  await expect(dlg(other).locator(".diff")).toContainText("First");
  await button(other, "Restore file").click();
  await running(other);
  await expect(frame(other).getByText("First · " + sample)).toBeVisible();
});
