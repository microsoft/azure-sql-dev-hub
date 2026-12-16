import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { historyFixture } from "./fixtures.ts";
import { rotatingRelease } from "./rotating-release.ts";
import { previousStarters } from "../../packages/contracts/previous.ts";
import { prepareSave } from "../../packages/github/repository.ts";
import { prepare, dueSoon } from "../../packages/agent-handoff/request.ts";
import { sha256, release } from "../../packages/contracts/index.ts";
import { archive } from "../../packages/contracts/integrity.ts";
import { snapshotDigest } from "../../packages/github/source.ts";
import { starter } from "../../scripts/starter.ts";
import { editable, compile, getModel } from "../../packages/compiler/model.ts";
import { downloadBoard } from "../browser/desktop.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function seed(
  page: Page,
  mode: "pending" | "flagged" | "flaggedBrief" | "normal" | "tamper" | "remote" | "rotate",
) {
  const rotated = mode === "rotate" ? await rotatingRelease() : undefined;
  const { previous, world, saved, connection } =
    rotated || (await historyFixture(Object.keys(previousStarters)[0]));
  const cloud = rotated?.cloud;
  const deployment = rotated?.first.job.current();
  const pending =
    mode === "pending" || mode === "flagged"
      ? await prepareSave(previous, saved.files, connection.owner, saved.repo.name, saved)
      : undefined;
  if (mode === "flagged" && pending) {
    const path = "dab/ui/src/theme.css";
    pending.files = { ...pending.files, [path]: "/* Bearer fictional-test-value */\n" + pending.files[path] };
    pending.digest = await snapshotDigest(pending.files);
  }
  if (mode === "flaggedBrief") {
    const approved = await prepare(saved, dueSoon);
    const brief = approved.text.replace(dueSoon.goal, "Bearer fictional-test-value");
    const request = { ...approved.request, briefDigest: await sha256(brief) };
    saved.files = {
      ...approved.files,
      "BRIEF.md": brief,
      [approved.path]: JSON.stringify(request, null, 2) + "\n",
    };
    saved.digest = await snapshotDigest(saved.files);
  }
  const files = compile(saved.files, { ...getModel(saved.files), businessName: "Unsaved local edits" });
  const edits = Object.fromEntries(Object.entries(files).filter(([path]) => editable(path)));
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  if (mode === "tamper") saved.files = { ...saved.files, "package.json": "{}" };
  await page.evaluate(
    async ({ world, saved, pending, edits, release, mode, cloud, deployment }) => {
      async function put(database: string, store: string, rows: Record<string, unknown>) {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open(database, 1);
          req.onupgradeneeded = () => req.result.createObjectStore(store);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(store, "readwrite");
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
            for (const [key, row] of Object.entries(rows)) tx.objectStore(store).put(row, key);
          });
        } finally {
          db.close();
        }
      }
      const id = "task-board";
      await put("azure-sql-work-v1", "projects", {
        ["rehearsal:" + id]: { data: world, counter: 1 },
        ...(cloud ? { ["demo-azure:" + id]: { data: cloud, counter: 1 } } : {}),
        ...(mode === "remote"
          ? {}
          : { ["demo:" + release + ":" + id]: { data: { saved, pending, deployment }, counter: 1 } }),
      });
      if (mode !== "remote")
        await put("azure-sql-board-v1", "drafts", { [id]: { release, revision: 1, edits } });
    },
    { world, saved, pending, edits, release, mode, cloud, deployment },
  );
  await page.reload();
  await expect(page.locator("footer")).toContainText("Running on sample data");
  if (mode !== "remote") await expect(page.getByLabel("Business name")).toHaveValue("Unsaved local edits");
  return saved;
}

test("moving to a current starter preserves a draft and requires explicit review on each opening", async ({
  page,
}) => {
  const saved = await seed(page, "normal");
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  const dialog = page.getByRole("dialog");
  const save = button(page, "Save changes to GitHub");
  await expect(dialog).toContainText("Update from the starter");
  await expect(dialog).toContainText(saved.head.slice(0, 12));
  await expect(save).toBeDisabled();
  await dialog.locator("summary").filter({ hasText: "scripts/dev-server.ts" }).click();
  await expect(dialog.locator(".diff").filter({ hasText: "developmentServer" }).first()).toBeVisible();
  await page.setViewportSize({ width: 360, height: 760 });
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await page.setViewportSize({ width: 1260, height: 860 });
  const agree = page.getByLabel(/I reviewed the starter update/);
  await agree.check();
  await expect(save).toBeEnabled();
  await page.keyboard.press("Escape");
  await button(page, "Publish").click();
  await expect(save).toBeDisabled();
  await agree.check();
  await save.click();
  await expect(dialog).toContainText("Verify this revision");
  await expect(dialog).not.toContainText("Update from the starter");
  await expect(dialog).not.toContainText(saved.head.slice(0, 12));
  await expect(button(page, "Simulate verification")).toBeDisabled();
  await page.keyboard.press("Escape");
  await button(page, "Diagnostics").click();
  const ready = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const text = await readFile(await (await ready).path(), "utf8");
  const records = JSON.parse(text).events.filter((m: { action: string }) => m.action === "starterUpdated");
  expect(records).toHaveLength(1);
  expect(records[0].result).toBe("simulated");
  expect(text).not.toContain(saved.head);
  expect(text).not.toContain("Unsaved local edits");
  await page.reload();
  await button(page, "Project").click();
  await button(page, "Continue in VS Code").click();
  const zip = await downloadBoard(page, "Download saved revision");
  expect(zip["model/app.json"]).toContain("Unsaved local edits");
  expect(zip["db/migrations/0002_campaign.sql"]).toEqual(saved.files["db/migrations/0002_campaign.sql"]);
  expect(zip["dab/ui/src/theme.css"]).toContain("Preserved edit");
  expect(zip["scripts/dev-server.ts"]).toContain("developmentServer");
});
test("an earlier flagged immutable brief points to a separate editable copy", async ({ page }) => {
  await seed(page, "flaggedBrief");
  await button(page, "Publish").click();
  const warning = page.getByRole("dialog").locator(".credential-warning");
  await expect(warning).toContainText("BRIEF.md");
  await expect(warning).toContainText("Duplicate draft");
  await expect(warning).not.toContainText("fictional-test-value");
  await expect(warning.getByRole("button", { name: /Review line/ })).toHaveCount(0);
  await button(page, "Connect demo account").click();
  await page.getByLabel(/I reviewed the starter update/).check();
  await expect(button(page, "Save changes to GitHub")).toBeDisabled();
  await page.keyboard.press("Escape");
  await button(page, "Drafts").click();
  await button(page, "Duplicate draft").click();
  await button(page, "Create copy").click();
  await expect(page).toHaveURL(/\?draft=[a-f0-9-]{36}$/);
  await expect(page.getByLabel("Business name")).toHaveValue("Unsaved local edits");
  await button(page, "Publish").click();
  await expect(page.getByRole("dialog")).not.toContainText("Possible credential");
  await button(page, "Connect demo account").click();
  await expect(button(page, "Save to GitHub only")).toBeEnabled();
});

test("an earlier flagged pending save stays readable while local edits stay separate", async ({ page }) => {
  const saved = await seed(page, "flagged");
  await button(page, "Publish").click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("Possible credential in the pending save");
  await expect(panel).toContainText("dab/ui/src/theme.css");
  await expect(panel).not.toContainText("fictional-test-value");
  await expect(panel.getByRole("button", { name: /Review line/ })).toHaveCount(0);
  await button(page, "Connect demo account").click();
  await expect(panel).toContainText(saved.head.slice(0, 12));
  await expect(button(page, "Resume save")).toHaveCount(0);
  await button(page, "Stop tracking this save").click();
  await button(page, "Clear pending save").click();
  await expect(panel).not.toContainText("Possible credential");
  await expect(panel).toContainText("Update from the starter");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Business name")).toHaveValue("Unsaved local edits");
});

test("an earlier pending save stays visible for recovery and cannot send its scripts", async ({ page }) => {
  await seed(page, "pending");
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("pending save used an earlier starter");
  await expect(button(page, "Resume save")).toHaveCount(0);
  await button(page, "Stop tracking this save").click();
  await button(page, "Clear pending save").click();
  await expect(dialog).toContainText("Update from the starter");
  await expect(button(page, "Save changes to GitHub")).toBeDisabled();
});
test("unknown protected content stays blocked, editable draft remains available", async ({ page }) => {
  await seed(page, "tamper");
  await button(page, "Publish").click();
  await expect(page.getByRole("dialog")).toContainText("could not be verified with the current starter");
  await expect(button(page, "Save changes to GitHub")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Business name")).toHaveValue("Unsaved local edits");
});

test("a fresh device can import a recognized project, review database changes and save forward", async ({
  page,
}) => {
  const previous = await seed(page, "remote");
  await button(page, "Publish").click();
  await button(page, "Connect demo account").click();
  await page.getByLabel("Repository name", { exact: true }).fill(previous.repo.name);
  await page.getByRole("button", { name: /Already have a repository/ }).click();
  await button(page, "Inspect existing project").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("uses a previous starter");
  await expect(dialog).toContainText(previous.head.slice(0, 12));
  await button(page, "Load GitHub version").click();
  await expect(dialog).toContainText("Update from the starter");
  await expect(page.getByLabel("Business name")).toHaveValue("Earlier board");
  await expect(button(page, "Save changes to GitHub")).toBeDisabled();
  await page.getByLabel(/I reviewed the starter update/).check();
  await button(page, "Save changes to GitHub").click();
  await expect(dialog).toContainText("Verify this revision");
  await page.keyboard.press("Escape");
  await page.locator("nav.tabs > button").filter({ hasText: "Data" }).click();
  const column = page
    .getByRole("table", { name: "Tasks fields" })
    .getByRole("rowheader")
    .filter({ has: button(page, "Campaign") });
  await expect(column.locator("code")).toHaveText("campaign");
  await column.getByRole("button", { name: "Campaign", exact: true }).click();
  await expect(dialog).toContainText("dbo.Tasks.campaign");
  await expect(dialog).toContainText("0002_campaign.sql");
  await expect(dialog).toContainText("nvarchar(80)");
});

test("an owner can still cancel a waiting deployment after rotating the workflow", async ({ page }) => {
  await seed(page, "rotate");
  await button(page, "Publish").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("previous release workflow");
  await button(page, "Connect demo account").click();
  await button(page, "Connect demo Azure").click();
  await expect(button(page, "Resume deployment")).toHaveCount(0);
  await expect(button(page, "Simulate reviewer approval")).toHaveCount(0);
  await button(page, "Stop deployment").click();
  await button(page, "Request cancellation").click();
  await expect(dialog).toContainText("Workflow cancelled");
  await expect(dialog).toContainText("Removal confirmed");
  await button(page, "Close deployment").click();
  await button(page, "Confirm close").click();
  await expect(dialog).toContainText("Update from the starter");
});

test("opening a ZIP from an earlier starter keeps editable files and replaces protected tooling", async ({
  page,
}) => {
  const { saved } = await historyFixture(Object.keys(previousStarters)[0]);
  await page.goto("/");
  await button(page, "Open ZIP").click();
  const panel = page.getByRole("dialog");
  await panel.getByLabel("Project ZIP", { exact: true }).setInputFiles({
    name: "earlier-board.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(archive(saved.files)),
  });
  await expect(panel).toContainText("Earlier board");
  await expect(panel).toContainText("Campaign");
  await panel.getByText(/current starter files/).click();
  await expect(panel.getByText(".github/workflows/deploy.yml", { exact: true })).toBeVisible();
  await button(page, "Create separate draft").click();
  const path = await panel.getByRole("link", { name: "Open restored draft" }).getAttribute("href");
  await page.goto(path!);
  await expect(page.getByLabel("Business name")).toHaveValue("Earlier board");
  await button(page, "Project").click();
  await button(page, "Continue in VS Code").click();
  const files = await downloadBoard(page, "Download project");
  const base = starter();
  expect(files[".github/workflows/deploy.yml"]).toBe(base[".github/workflows/deploy.yml"]);
  expect(files["dab/ui/src/theme.css"]).toBe(saved.files["dab/ui/src/theme.css"]);
  expect(files["db/migrations/0002_campaign.sql"]).toBe(saved.files["db/migrations/0002_campaign.sql"]);
});

test("an earlier ZIP keeps a custom screen until its owner reviews the current template file", async ({
  page,
}) => {
  const { saved } = await historyFixture("2e8854d5ef4526516c75217f3b9502a16421c015");
  const screen = "dab/ui/src/screens/Board.tsx";
  const editor = "dab/ui/src/components/TaskEditor.tsx";
  const original = "// Custom board heading\n" + saved.files[screen];
  await page.goto("/");
  await button(page, "Open ZIP").click();
  const panel = page.getByRole("dialog");
  await panel.getByLabel("Project ZIP", { exact: true }).setInputFiles({
    name: "custom.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(archive({ ...saved.files, [screen]: original })),
  });
  await button(page, "Create separate draft").click();
  const url = await panel.getByRole("link", { name: "Open restored draft" }).getAttribute("href");
  await page.goto(url!);
  await expect(page.getByLabel("Business name")).toHaveValue("Earlier board");
  await button(page, "Code").click();
  await page.getByLabel("Project file").selectOption(screen);
  await button(page, "Text editor").click();
  const source = page.getByLabel("Source for " + screen);
  await expect(source).toHaveValue(original);
  await button(page, "Reset file").click();
  await expect(panel.locator(".removed").filter({ hasText: "Custom board heading" })).toBeVisible();
  await expect(panel.locator(".added").filter({ hasText: "Retry refresh" })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 680 });
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await page.setViewportSize({ width: 1280, height: 850 });
  await expect(source).toHaveValue(original);
  await button(page, "Reset file").click();
  await panel.getByRole("button", { name: "Reset file", exact: true }).click();
  const base = starter();
  await expect(source).toHaveValue(base[screen]);
  await button(page, "Undo").click();
  await expect(source).toHaveValue(original);
  await button(page, "Redo").click();
  await expect(source).toHaveValue(base[screen]);
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await button(page, "Project").click();
  await button(page, "Continue in VS Code").click();
  const output = await downloadBoard(page, "Download project");
  expect(output[screen]).toBe(base[screen]);
  expect(output[editor]).toBe(saved.files[editor]);
  expect(output["dab/ui/src/theme.css"]).toBe(saved.files["dab/ui/src/theme.css"]);
  expect(output["model/app.json"]).toBe(saved.files["model/app.json"]);
});
