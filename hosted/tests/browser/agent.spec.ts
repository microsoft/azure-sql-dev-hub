import { test, expect, type Page } from "@playwright/test";
import { downloadBoard } from "./desktop.ts";
import { parse, sha256 } from "../../packages/contracts/index.ts";

const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.locator("dialog[open]");
const trial = (page: Page) => page.frameLocator("iframe[title='Proposed app']");
const original = (page: Page) => page.frameLocator("iframe[title='Sample app']");
async function prepare(page: Page, provider = "github", field: boolean | "loans" = false) {
  await page.goto("/?intent=agent");
  await expect(dialog(page)).toContainText("Build with an agent");
  if (field) await btn(page, field === "loans" ? "Use equipment loans example" : "Use field example").click();
  await page.getByLabel("Where to work").selectOption(provider);
  await btn(page, "Review GitHub save").click();
  await btn(page, "Connect demo account").click();
  await btn(page, "Save and review task").click();
  const commit = btn(page, "Commit reviewed brief");
  await expect(commit).toBeDisabled();
  await expect(dialog(page).locator(".diff")).toContainText("rq_");
  await expect(dialog(page).locator(".diff")).toContainText(
    field === "loans" ? "Track equipment loans" : field ? "Add a nullable Reference" : "Due soon",
  );
  await page.getByLabel(/I reviewed the request/).check();
  await commit.click();
  await expect(dialog(page)).toContainText("Ready for approval");
  const start = btn(page, provider === "github-copilot" ? "Simulate Copilot task" : "Prepare handoff");
  await expect(start).toBeDisabled();
  await page.getByLabel(/Simulate approval/).check();
  await start.click();
  await expect(btn(page, "Simulate pull request")).toBeEnabled();
}
async function mark(page: Page) {
  const mark = btn(page, "Record my review");
  await expect(mark).toBeDisabled();
  await page.getByLabel(/I tried this version/).check();
  await mark.click();
  await expect(btn(page, "Simulate owner merge")).toBeEnabled();
  await btn(page, "Simulate owner merge").click();
  await btn(page, "Confirm simulated squash merge").click();
  await expect(dialog(page)).toContainText("Reviewed files found in the merged commit");
}
test("guided Due soon handoff, isolated review, three-way merge and fresh verification", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith("http") && !r.url().startsWith("http://127.0.0.1:")) external.push(r.url());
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
  await expect(btn(page, "Try proposed app")).toHaveCount(0);
  await btn(page, "Commit generated files to PR").click();
  await expect(dialog(page)).toContainText("5 proposed");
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
