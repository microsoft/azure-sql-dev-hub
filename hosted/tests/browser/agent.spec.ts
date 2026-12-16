import { sites } from "./origins.ts";
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { downloadBoard } from "./desktop.ts";
import { parse, sha256 } from "../../packages/contracts/index.ts";
import { commitFiles, contents, type World } from "../../packages/rehearsal/github.ts";

import { button as btn, dialog, trial, original, prepare, mark } from "./workflow.ts";

test("guided Due soon handoff, isolated review, three-way merge and fresh verification", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith("http") && !sites.includes(r.url())) external.push(r.url());
  });
  await prepare(page);
  await expect(dialog(page)).toContainText("Continue with the provider");
  await btn(page, "Keep working in the browser").click();
  await page.getByLabel("Business name").fill("While waiting");
  await page.getByLabel("Business name").press("Enter");
  await expect(original(page).getByRole("heading", { name: "While waiting" })).toBeVisible();
  await btn(page, "Project").click();
  await btn(page, "Open agent work").click();
  await page
    .getByLabel("GitHub pull request URL or number")
    .fill("https://github.com/not-this/project/pull/1");
  await btn(page, "Inspect pull request").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Check the repository");
  await btn(page, "Simulate pull request").click();
  await expect(dialog(page)).toContainText("3 proposed");
  await btn(page, "Try proposed app").click();
  const app = trial(page);
  await app.getByRole("button", { name: "Due soon", exact: true }).click();
  await expect(app.locator(".list button")).toHaveCount(3);
  await expect(app.locator(".list")).toContainText("2027-03-21");
  await expect(app.locator(".list")).not.toContainText("2027-03-22");
  await app.getByLabel("Filter by member").selectOption("1");
  await expect(app.locator(".list button")).toHaveCount(1);
  await app.getByRole("button", { name: "Back to board" }).click();
  await expect(app.getByLabel("Filter by member")).toHaveValue("1");
  await expect(original(page).getByRole("button", { name: "Due soon" })).toHaveCount(0);
  await mark(page);
  await expect(dialog(page)).toContainText("1 local edits");
  await btn(page, "Combine in draft").click();
  await expect(btn(page, "Save changes to GitHub")).toBeVisible();
  await expect(btn(page, "Continue to Azure")).toHaveCount(0);
  await btn(page, "Save changes to GitHub").click();
  await expect(dialog(page)).toContainText("Verify this revision");
  await page.getByLabel(/Simulate accepting/).check();
  await btn(page, "Simulate verification").click();
  await expect(btn(page, "Continue to Azure")).toBeVisible();
  await btn(page, "Back to workspace").click();
  await page.locator("footer").getByRole("button", { name: "Diagnostics", exact: true }).click();
  const download = page.waitForEvent("download");
  await btn(page, "Download diagnostics").click();
  const output = readFileSync(await (await download).path(), "utf8");
  expect(output).not.toMatch(/While waiting|Due soon|demo-owner|rq_|[a-f0-9]{40}/);
  const reviews = JSON.parse(output).events.filter((e: { action: string }) => e.action === "prReviewed");
  expect(reviews).toHaveLength(1);
  expect(reviews[0].result).toBe("simulated");
  expect(reviews[0].durationMs).toBeGreaterThan(0);
  await page.goto("/");
  await expect(original(page).getByRole("button", { name: "Due soon" })).toBeVisible();
  await expect(original(page).getByRole("heading", { name: "While waiting" })).toBeVisible();
  expect(external).toEqual([]);
});

test("direct task resumes after reload and creates a separately reviewed field on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page, "github-copilot", true);
  await expect(btn(page, "Refresh task")).toBeVisible();
  await page.reload();
  await btn(page, "Connect demo account").click();
  await expect(btn(page, "Refresh task")).toBeVisible();
  await expect(btn(page, "Simulate Copilot task")).toHaveCount(0);
  await expect(dialog(page)).toContainText("since submission at last check");
  await btn(page, "Refresh task").click();
  await btn(page, "Simulate pull request").click();
  await expect(dialog(page)).toContainText("4 pending regeneration");
  await expect(btn(page, "Check proposal types")).toHaveCount(0);
  await expect(btn(page, "Try proposed app")).toHaveCount(0);
  await btn(page, "Commit generated files to PR").click();
  await expect(dialog(page)).toContainText("6 proposed");
  await btn(page, "Try proposed app").click();
  await trial(page).getByText("Sketch the launch page").click();
  await expect(trial(page).getByLabel("Reference")).toBeVisible();
  expect(await dialog(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await mark(page);
  await btn(page, "Load GitHub version").click();
  await expect(btn(page, "Simulate verification")).toBeVisible();
  await btn(page, "Back to workspace").click();
  await btn(page, "Data").click();
  await expect(page.locator(".data-page")).toContainText("Reference");
});

test("manual handoff stops tracking without cancelling or losing the project", async ({ page }) => {
  await prepare(page, "manual");
  await expect(btn(page, "Copy task pointer")).toBeVisible();
  await btn(page, "Stop tracking").click();
  await expect(dialog(page)).toContainText("will not cancel a task");
  await btn(page, "Remove local tracking").click();
  await btn(page, "Publish").click();
  await expect(dialog(page)).toContainText("Simulated private save");
  await expect(dialog(page)).toContainText("Verify this revision");
});

test("take the accepted task and base commit to VS Code only with the saved project", async ({ page }) => {
  await prepare(page);
  await btn(page, "Keep working in the browser").click();
  await btn(page, "Project").click();
  await btn(page, "Continue in VS Code").click();
  const saved = await downloadBoard(page, "Download saved revision");
  const requests = Object.keys(saved).filter((k) => k.startsWith(".azuresql/requests/"));
  expect(requests).toHaveLength(1);
  const request = parse("AgentRequest", JSON.parse(saved[requests[0]]));
  expect(saved["BRIEF.md"]).toContain("Due soon");
  expect(saved["BRIEF.md"]).toContain(request.requestId);
  expect(await sha256(saved["BRIEF.md"])).toEqual(request.briefDigest);
  expect(request.baseSha).toMatch(/^[a-f0-9]{40}$/);
  const local = await downloadBoard(page, "Download project");
  expect(local["BRIEF.md"]).not.toContain(request.requestId);
  expect(local[requests[0]]).toBeUndefined();
});

test("a reviewed form request proposes only UI and tests and keeps sample submissions out of the merge", async ({
  page,
}) => {
  await prepare(page, "github", "problem");
  await expect(dialog(page)).toContainText("fixed Problem report form example");
  await btn(page, "Simulate pull request").click();
  await expect(dialog(page)).toContainText("4 proposed · 0 pending regeneration");
  await expect(btn(page, "Commit generated files to PR")).toHaveCount(0);
  await expect(dialog(page)).toContainText("ProblemForm.tsx");
  await btn(page, "Try proposed app").click();
  const app = trial(page);
  const region = page.getByRole("region", { name: "Proposed app preview" });
  await expect(region).toBeFocused();
  await expect(region.locator("iframe")).toBeInViewport({ ratio: 0.8 });
  const name = "Missing link in isolated proposal";
  const button = { name: "Report a problem", exact: true };
  await app.getByRole("button", button).click();
  await app.getByLabel("What went wrong?").fill(name);
  await app.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(app.getByText("[Access] " + name, { exact: true })).toBeVisible();
  await expect(original(page).getByRole("button", button)).toHaveCount(0);
  await mark(page);
  await btn(page, "Load GitHub version").click();
  await expect(btn(page, "Simulate verification")).toBeVisible();
  await btn(page, "Back to workspace").click();
  await btn(page, "Design").click();
  await expect(original(page).getByRole("button", button)).toBeVisible();
  await expect(original(page).getByText("[Access] " + name)).toHaveCount(0);
  await btn(page, "Project").click();
  await btn(page, "Continue in VS Code").click();
  const saved = await downloadBoard(page, "Download saved revision");
  expect(saved["BRIEF.md"]).toContain("Report a problem");
  expect(Object.values(saved).join("")).not.toContain(name);
  expect(saved["tests/agent-problem.test.ts"]).toContain("duplicate");
  expect(Object.keys(saved).filter((p) => p.startsWith("db/migrations/"))).toHaveLength(1);
});

test("an equipment loan request shares the local changes through an independently regenerated PR", async ({
  page,
}) => {
  await prepare(page, "github", "loans");
  await expect(dialog(page)).toContainText("fixed Equipment loans example");
  await btn(page, "Simulate pull request").click();
  await expect(dialog(page)).toContainText("6 proposed · 4 pending regeneration");
  await expect(dialog(page)).toContainText("0002_equipment.sql");
  await expect(btn(page, "Try proposed app")).toHaveCount(0);
  await btn(page, "Commit generated files to PR").click();
  await expect(dialog(page)).toContainText("10 proposed · 0 pending regeneration");
  await btn(page, "Try proposed app").click();
  const app = trial(page);
  await app.getByRole("button", { name: "Loans", exact: true }).click();
  await expect(app.getByText(/No equipment is out/)).toBeVisible();
  await expect(original(page).getByRole("button", { name: "Loans", exact: true })).toHaveCount(0);
  await mark(page);
  await btn(page, "Load GitHub version").click();
  await expect(btn(page, "Simulate verification")).toBeVisible();
  await btn(page, "Back to workspace").click();
  await expect(original(page).getByRole("button", { name: "Loans", exact: true })).toBeVisible();
});

test("a finished task has no implied pull request and read-only status grants no approvals", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await prepare(page, "github-copilot");
  await expect(dialog(page)).toContainText("The session ended without a pull request linked here.");
  await btn(page, "Find pull requests").click();
  await expect(dialog(page)).toContainText("No matching pull request found.");
  await expect(page.getByLabel("GitHub pull request URL or number")).toHaveValue("");
  await btn(page, "Simulate pull request").click();
  const activity = btn(page, "Check reviews and workflows");
  await expect(activity).toBeEnabled();
  await expect(dialog(page)).not.toContainText("The session ended without a pull request linked here.");
  await btn(page, "Find pull requests").click();
  await expect(dialog(page)).toContainText("Matching pull requests · 1");
  await expect(dialog(page)).toContainText("#1 · Draft");
  await btn(page, "Inspect #1").click();
  await activity.click();
  await expect(dialog(page)).toContainText("No submitted decision");
  await expect(dialog(page)).toContainText("No linked runs found");
  await expect(btn(page, "Record my review")).toBeDisabled();
  await expect(btn(page, "Simulate owner merge")).toHaveCount(0);
  expect(await dialog(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  if (browserName === "chromium") {
    const audit = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      audit.violations
        .filter((v) => v.impact === "critical" || v.impact === "serious")
        .map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
  }
  await page.reload();
  await btn(page, "Connect demo account").click();
  await expect(btn(page, "Inspect pull request")).toBeEnabled();
  await expect(dialog(page)).not.toContainText("No submitted decision");
  await expect(activity).toHaveCount(0);
  await btn(page, "Find pull requests").click();
  await btn(page, "Inspect #1").click();
  await expect(activity).toBeEnabled();
  await expect(btn(page, "Record my review")).toBeDisabled();
});

// Simulate another GitHub user changing a pull while the workspace was closed.
// Change only the test provider's storage. Keep the project journal intact.
async function editPull(page: Page, change: "blocked" | "closed" | "head") {
  await page.evaluate(async (update) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("azure-sql-work-v1");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("projects", "readwrite");
        const cursor = tx.objectStore("projects").openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return tx.abort();
          if (!String(row.key).startsWith("rehearsal:")) return row.continue();
          const record = row.value;
          const pr = record.data.repos[0].pulls[0];
          if (update === "head") pr.head.sha = "c".repeat(40);
          else if (update === "closed") pr.state = "closed";
          else pr.mergeable_state = "blocked";
          row.update(record);
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || new Error("Missing demo pull request"));
      });
    } finally {
      db.close();
    }
  }, change);
  await page.reload();
  await btn(page, "Connect demo account").click();
  await expect(btn(page, "Inspect pull request")).toBeEnabled();
}

test("recover a blocked, then closed or changed pull without carrying the old review forward", async ({
  page,
}) => {
  await prepare(page);
  await btn(page, "Simulate pull request").click();
  await expect(btn(page, "Try proposed app")).toBeEnabled();
  await editPull(page, "blocked");
  await btn(page, "Inspect pull request").click();
  await expect(dialog(page)).toContainText("GitHub reports a blocked merge.");
  await expect(dialog(page)).toContainText("ask a maintainer");
  await btn(page, "Try proposed app").click();
  await page.getByLabel(/I tried this version/).check();
  await btn(page, "Record my review").click();
  await expect(btn(page, "Check merged version")).toBeEnabled();
  await expect(btn(page, "Simulate owner merge")).toBeDisabled();
  const input = page.getByLabel("GitHub pull request URL or number");
  await input.fill("42");
  await expect(btn(page, "Check merged version")).toHaveCount(0);
  await input.fill("1");
  await expect(btn(page, "Check merged version")).toBeEnabled();
  await editPull(page, "head");
  await btn(page, "Check merged version").click();
  await expect(dialog(page).getByRole("alert")).toContainText("The proposed code changed.");
  await expect(dialog(page).getByRole("alert")).toBeInViewport();
  await expect(btn(page, "Simulate owner merge")).toHaveCount(0);
  await expect(btn(page, "Check merged version")).toHaveCount(0);
  await editPull(page, "closed");
  await btn(page, "Find pull requests").click();
  await expect(dialog(page)).toContainText("#1 · Closed without a merge");
  await expect(btn(page, "Inspect #1")).toHaveCount(0);
  await expect(btn(page, "Check merged version")).toHaveCount(0);
  await btn(page, "Inspect pull request").click();
  await expect(dialog(page).getByRole("alert")).toContainText("closed without a merge");
  await expect(btn(page, "Try proposed app")).toHaveCount(0);
  await expect(original(page).getByRole("button", { name: "Due soon" })).toHaveCount(0);
});

test("review both sides of the model before merge and preserve two independent additions in the exported draft", async ({
  page,
  browserName,
}) => {
  await prepare(page, "github", true);
  await btn(page, "Keep working in the browser").click();
  await page.getByLabel("Business name").fill("Local workshop");
  await page.getByLabel("Business name").press("Enter");
  await btn(page, "Data").click();
  await page.getByLabel("Label", { exact: true }).fill("Inventory tag");
  await btn(page, "Apply field").click();
  await expect(page.locator(".data-page")).toContainText("Inventory tag");
  await btn(page, "Project").click();
  await expect(page.locator(".agent-card")).toContainText("Add a nullable Reference field");
  await expect(page.locator(".agent-card")).toContainText("Recorded");
  await btn(page, "Open agent work").click();
  await btn(page, "Simulate pull request").click();
  const sheet = dialog(page);
  await expect(sheet).toContainText("One file differs on both sides");
  await expect(sheet).toContainText("dbo.Tasks.reference");
  await expect(sheet).toContainText("nvarchar(80)");
  await expect(sheet).toContainText("can be combined after merge");
  await sheet.locator(".model-review summary").click();
  await expect(sheet.locator(".model-review")).toContainText("0003_inventoryTag.sql");
  await expect(sheet.locator(".model-review")).toContainText("Local workshop");
  await btn(page, "My changes").click();
  await expect(btn(page, "My changes")).toHaveAttribute("aria-pressed", "true");
  await expect(btn(page, "Commit generated files to PR")).toHaveCount(0);
  const before = await downloadBoard(page, "Download browser draft");
  expect(before["db/migrations/0002_inventoryTag.sql"]).toContain("ADD [inventoryTag]");
  expect(before["db/migrations/0002_reference.sql"]).toBeUndefined();
  expect(before["tests/agent-reference.test.ts"]).toBeUndefined();
  await expect(
    sheet.locator(".review-file summary").filter({ hasText: "0002_inventoryTag.sql" }),
  ).toHaveCount(1);
  await expect(sheet.locator(".review-file summary").filter({ hasText: "0002_reference.sql" })).toHaveCount(
    0,
  );
  await btn(page, "Agent proposal").click();
  await expect(sheet.locator(".review-file summary").filter({ hasText: "0002_reference.sql" })).toHaveCount(
    1,
  );
  await expect(
    sheet.locator(".review-file summary").filter({ hasText: "0002_inventoryTag.sql" }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 740 });
  await sheet.locator(".review-file summary").filter({ hasText: "model/app.json" }).click();
  expect(await sheet.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await btn(page, "Commit generated files to PR").click();
  await btn(page, "Try proposed app").click();
  await btn(page, "Show sample tasks").click();
  const app = trial(page);
  const task = app.locator(".list").getByText("Sketch the launch page");
  await task.click();
  await expect(app.getByLabel("Inventory tag")).toHaveCount(0);
  await app.getByLabel("Reference").fill("Example in trial only");
  await app.getByRole("button", { name: "Save task" }).click();
  await task.click();
  await expect(app.getByLabel("Reference")).toHaveValue("Example in trial only");
  await mark(page);
  const choice = sheet.getByLabel("Keep version");
  await expect(choice).toHaveValue("");
  expect(await choice.locator('option[value="local"]').isDisabled()).toBe(true);
  await expect(btn(page, "Combine in draft")).toBeDisabled();
  await sheet.locator(".model-review summary").click();
  await expect(sheet.locator(".model-review")).toContainText("0003_inventoryTag.sql");
  expect(await sheet.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  if (browserName === "chromium") {
    const result = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      result.violations
        .filter((v) => v.impact === "critical" || v.impact === "serious")
        .map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
  }
  await choice.selectOption("combined");
  await btn(page, "Combine in draft").click();
  await expect(btn(page, "Save changes to GitHub")).toBeEnabled();
  await expect(btn(page, "Continue to Azure")).toHaveCount(0);
  await btn(page, "Save changes to GitHub").click();
  await expect(btn(page, "Simulate verification")).toBeVisible();
  await btn(page, "Back to workspace").click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(original(page).getByRole("heading", { name: "Local workshop" })).toBeVisible();
  await original(page).getByText("Sketch the launch page").click();
  await expect(original(page).getByLabel("Reference")).toHaveValue("");
  await expect(original(page).getByLabel("Inventory tag")).toHaveValue("");
  await btn(page, "Project").click();
  await btn(page, "Continue in VS Code").click();
  const saved = await downloadBoard(page, "Download saved revision");
  expect(saved["tests/agent-reference.test.ts"]).toContain("allow clearing");
  expect(saved["db/migrations/0002_reference.sql"]).toContain("ADD [reference]");
  expect(saved["db/migrations/0003_inventoryTag.sql"]).toContain("ADD [inventoryTag]");
  expect(saved["db/migrations/0002_inventoryTag.sql"]).toBeUndefined();
  expect(saved["model/app.json"]).toContain("Local workshop");
  expect(JSON.stringify(saved)).not.toContain("Example in trial only");
});

test("a scheduled task refresh cannot steal the review click on an open proposal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Hold only the simulated task status interval. Trigger a pending tick
  // at the same point as a real click, before React processes the review.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const original = window.setInterval.bind(window);
    const cancel = window.clearInterval.bind(window);
    const pending = new Map<number, () => void>();
    const count = () => {
      document.documentElement.dataset.pollCount = String(pending.size);
    };
    window.setInterval = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay !== 1500 || typeof fn !== "function") return original(fn, delay, ...args);
      const id = original(() => {}, 60000);
      pending.set(id, () => fn(...args));
      count();
      return id;
    }) as typeof window.setInterval;
    window.clearInterval = ((id?: number) => {
      if (id !== undefined && pending.delete(id)) count();
      cancel(id);
    }) as typeof window.clearInterval;
    document.addEventListener(
      "click",
      (event) => {
        if ((event.target as Element).closest("button")?.textContent === "Record my review")
          for (const refresh of pending.values()) refresh();
      },
      true,
    );
  });
  await prepare(page, "github-copilot");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-poll-count", "1");
  await btn(page, "Simulate pull request").click();
  await expect(dialog(page)).toContainText("Automatic task updates pause");
  await expect(root).toHaveAttribute("data-poll-count", "0");
  const number = page.getByLabel("GitHub pull request URL or number");
  await number.fill("2");
  await expect(root).toHaveAttribute("data-poll-count", "1");
  await number.fill("1");
  await btn(page, "Inspect pull request").click();
  await expect(dialog(page)).toContainText("Automatic task updates pause");
  await btn(page, "Try proposed app").click();
  await expect(trial(page).getByText("Sketch the launch page")).toBeVisible();
  await page.getByLabel(/I tried this version/).check();
  await btn(page, "Record my review").click();
  await expect(btn(page, "Simulate owner merge")).toBeEnabled();
  await expect(root).toHaveAttribute("data-poll-count", "0");
  await btn(page, "Refresh task").click();
  await expect(btn(page, "Simulate owner merge")).toBeEnabled();
  await expect(dialog(page)).toContainText("Reviewed in this workspace");
});

async function revision(page: Page, record?: { data: World; counter: number }) {
  return page.evaluate(async (save) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("azure-sql-work-v1");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise<{ data: World; counter: number }>((resolve, reject) => {
        const tx = db.transaction("projects", save ? "readwrite" : "readonly");
        const projects = tx.objectStore("projects");
        const key = "rehearsal:task-board";
        if (save) projects.put(save, key);
        const req = projects.get(key);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, record);
}
async function updateProposal(page: Page) {
  // Advance only the synthetic provider branch. The original draft, saved
  // revision and review journal remain unchanged.
  const record = await revision(page);
  const repo = record.data.repos[0];
  const pull = repo.pulls[0];
  const source = contents(repo, pull.head.sha);
  const path = "dab/ui/src/components/TaskCard.tsx";
  const edited = source[path].replace("{task.title}", "{model.proposalOnlySetting} {task.proposalOnlyField}");
  expect(edited).not.toBe(source[path]);
  const next = await commitFiles(repo, { ...source, [path]: edited }, [pull.head.sha]);
  pull.head.sha = next;
  record.counter++;
  await revision(page, record);
  return next;
}

test("compare proposal types to the saved base without running the proposed app or editing the current draft", async ({
  page,
  browserName,
}) => {
  test.setTimeout(100000);
  await prepare(page);
  await btn(page, "Simulate pull request").click();
  await expect(btn(page, "Check proposal types")).toBeEnabled();
  const next = await updateProposal(page);
  await page.reload();
  await btn(page, "Connect demo account").click();
  await btn(page, "Inspect pull request").click();
  await btn(page, "Check proposal types").click();
  const root = page.getByRole("region", { name: "Compare app types" });
  const head = root.getByRole("region", { name: "Proposal types" });
  const base = root.getByRole("region", { name: "Saved base types" });
  await expect(head).toContainText(next.slice(0, 12));
  await expect(head).toContainText("TS2339", { timeout: 35000 });
  await expect(head).toContainText("proposalOnlyField");
  await expect(head).toContainText("TaskCard.tsx");
  await expect(head.locator("pre")).toHaveCount(0);
  const located = head.getByRole("list", { name: "Type errors" }).locator("summary").first();
  await located.focus();
  await located.press("Enter");
  await expect(head.locator("pre .type-line")).toContainText("{model.proposalOnlySetting}");
  await btn(page, "Check base types").click();
  await expect(base).toContainText("No type errors", { timeout: 35000 });
  await expect(base).not.toContainText("proposalOnly");
  await expect(btn(page, "Record my review")).toBeDisabled();
  await expect(page.locator("iframe[title='Proposed app']")).toHaveCount(0);
  await expect(original(page).getByText("Sketch the launch page")).toHaveCount(1);
  await page.setViewportSize({ width: 320, height: 712 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await dialog(page).evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  expect(await head.locator("pre").evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  if (browserName === "chromium") {
    const report = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      report.violations.filter((v) => ["critical", "serious"].includes(v.impact || "")).map((v) => v.id),
    ).toEqual([]);
  }
  await btn(page, "My changes").click();
  await expect(root).not.toBeVisible();
  await btn(page, "Agent proposal").click();
  await expect(head).toContainText("TS2339");
  await page.getByLabel("GitHub pull request URL or number").fill("15");
  await expect(root).toHaveCount(0);
  await btn(page, "Keep working in the browser").click();
  await page.setViewportSize({ width: 1450, height: 902 });
  await btn(page, "Code").click();
  await expect(btn(page, "Check types")).toBeVisible();
  await btn(page, "Text editor").click();
  await expect(page.locator("textarea.text-editor")).not.toHaveValue(/proposalOnly/);
  await page.locator("footer").getByRole("button", { name: "Diagnostics" }).click();
  const download = page.waitForEvent("download");
  await btn(page, "Download diagnostics").click();
  const report = readFileSync(await (await download).path(), "utf8");
  expect(report).not.toMatch(/proposalOnly|TS2339|TaskCard|\.tsx|[a-f0-9]{40}/);
  const events = JSON.parse(report).events;
  expect(events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ action: "proposalTypeCheck", result: "fail", cause: "validation" }),
      expect.objectContaining({ action: "baseTypeCheck", result: "pass" }),
    ]),
  );
});

test("a cancelled proposal type check cannot follow another inspection", async ({ page }) => {
  test.setTimeout(100000);
  let requests = 0;
  const delayed = Promise.withResolvers<void>();
  await page.route("**/ui-types.json", async (route) => {
    requests++;
    if (requests === 1) return route.abort();
    // Keep the retry cancellable even when the local library loads instantly.
    if (requests === 2) await delayed.promise;
    return route.continue();
  });
  await prepare(page);
  await btn(page, "Simulate pull request").click();
  await btn(page, "Check proposal types").click();
  const panel = page.getByRole("region", { name: "Proposal types" });
  await expect(panel).toContainText("Couldn’t load");
  await btn(page, "Recheck proposal types").click();
  try {
    await expect.poll(() => requests).toBe(2);
    await btn(page, "Cancel proposal check").click();
  } finally {
    delayed.resolve();
  }
  await expect(panel).toContainText("Type check stopped.");
  await btn(page, "Recheck proposal types").click();
  await btn(page, "Inspect pull request").click();
  await expect(btn(page, "Check proposal types")).toBeVisible();
  await expect(panel).toHaveCount(0);
  await btn(page, "Check proposal types").click();
  await expect(panel).toContainText("No type errors", { timeout: 35000 });
  await expect(btn(page, "Record my review")).toBeDisabled();
});
