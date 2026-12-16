import { sites } from "./origins.ts";
import { test, expect, type Page } from "@playwright/test";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
async function open(page: Page) {
  await page.goto("/");
  await expect(
    page.frameLocator("iframe[title='Sample app']").getByText("Sketch the launch page"),
  ).toBeVisible();
  await button(page, "Publish").click();
  await expect(dialog(page)).toContainText("Simulation");
  await button(page, "Connect demo account").click();
  await expect(dialog(page)).toContainText("Connected as demo-owner");
}
async function readState(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("azure-sql-work-v1", 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const values = await new Promise<any[]>((resolve, reject) => {
        const req = db.transaction("projects").objectStore("projects").getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const record = values.find((v) => v.data.saved)?.data;
      const world = values.find((v) => v.data.repos)?.data;
      return {
        head: record?.saved?.head,
        pending: !!record?.pending,
        commits: world ? Object.keys(world.repos[0].commits).length : 0,
        repos: world?.repos.length,
        runs: world?.repos[0].runs.length,
        secret: JSON.stringify(values).includes("local-placeholder"),
      };
    } finally {
      db.close();
    }
  });
}

test("the phone exit stays under the pointer as a saved project reconnects", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page);
  await button(page, "Save to GitHub only").click();
  await expect(dialog(page)).toContainText("Simulated private save");
  await page.reload();
  await button(page, "Publish").click();
  await expect(dialog(page)).toContainText("Simulated private save");
  const gate = Promise.withResolvers<void>();
  await page.route(
    "**/controls.json",
    async (route) => {
      await gate.promise;
      return route.continue();
    },
    { times: 1 },
  );
  try {
    await button(page, "Connect demo account").click();
    await expect(dialog(page)).toContainText("Waiting for GitHub");
    const back = button(page, "Back to workspace");
    await back.scrollIntoViewIfNeeded();
    const before = await back.boundingBox();
    expect(before).toBeTruthy();
    const x = before!.x + before!.width / 2,
      y = before!.y + before!.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    gate.resolve();
    await expect(button(page, "Compare with GitHub")).toBeEnabled();
    await expect(dialog(page)).toContainText("Connected as demo-owner");
    const underPointer = await back.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), {
      x,
      y,
    });
    await page.mouse.up();
    expect(underPointer).toBe(true);
    await expect(dialog(page)).toHaveCount(0);
    await expect(button(page, "Publish")).toBeEnabled();
  } finally {
    gate.resolve();
  }
});

test("save privately without compute, reconnect and verify the exact revision on demand", async ({
  page,
}) => {
  const remote: string[] = [];
  page.on("request", (r) => {
    if (
      r.url().startsWith("http") &&
      (!sites.includes(r.url()) || r.method() !== "GET" || r.url().includes("/api/"))
    )
      remote.push(r.url());
  });
  await open(page);
  const field = page.getByLabel("Repository name", { exact: true });
  await field.fill("../somewhere");
  await expect(button(page, "Save to GitHub only")).toBeDisabled();
  await field.fill("pilot-board");
  await dialog(page).locator("summary").filter({ hasText: "Review " }).click();
  await page.getByLabel("Inspect a file").selectOption("db/grants.sql");
  await expect(dialog(page).locator(".file-review pre")).toContainText("GRANT");
  await button(page, "Save to GitHub only").click();
  await expect(dialog(page)).toContainText("demo-owner/pilot-board");
  await expect(dialog(page)).toContainText("Verify this revision");
  const first = await readState(page);
  expect(first).toMatchObject({ pending: false, commits: 2, repos: 1, runs: 0, secret: false });
  await button(page, "Disconnect").click();
  await expect(button(page, "Connect demo account")).toBeVisible();
  await open(page);
  await expect(button(page, "Simulate verification")).toBeDisabled();
  await page.getByLabel(/Simulate accepting/).check();
  await button(page, "Simulate verification").click();
  await expect(dialog(page)).toContainText("Run 1001");
  await open(page);
  await expect(dialog(page)).toContainText("Simulated Actions · Checks passed");
  expect(await readState(page)).toEqual({ ...first, runs: 1 });
  await button(page, "Back to workspace").click();
  await button(page, "Project").click();
  await expect(button(page, "Open saved project")).toBeVisible();
  expect(remote).toEqual([]);
});
test("review combined save and check on a phone, then edit and compare with GitHub", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 790 });
  await open(page);
  await page.getByLabel("Run verification after saving").check();
  await expect(button(page, "Save and verify")).toBeDisabled();
  await page.getByLabel(/Simulate accepting/).check();
  await button(page, "Save and verify").click();
  await expect(button(page, "Continue to Azure")).toBeEnabled();
  await button(page, "Inspect workflow steps").click();
  const steps = dialog(page).getByRole("region", { name: "Workflow steps" });
  await expect(steps).toContainText("Verification · Succeeded");
  await expect(steps).toContainText("Package DAB and verify SQL reads, writes and access");
  await expect(steps.getByRole("listitem")).toHaveCount(4);
  await button(page, "Refresh steps").click();
  await expect(steps).toContainText("Simulated steps");
  expect(await dialog(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBeTruthy();
  const first = await readState(page);
  await button(page, "Back to workspace").click();
  await page.setViewportSize({ width: 1200, height: 780 });
  await page.getByLabel("Business name").fill("New workshop");
  await page.getByLabel("Business name").press("Enter");
  await expect(
    page.frameLocator("iframe[title='Sample app']").getByRole("heading", { name: "New workshop" }),
  ).toBeVisible();
  await button(page, "Publish").click();
  await button(page, "Compare with GitHub").click();
  await expect(dialog(page)).toContainText("1 local edits");
  await button(page, "Combine in draft").click();
  await button(page, "Save changes to GitHub").click();
  await expect(dialog(page)).toContainText("Verify this revision");
  await expect(button(page, "Continue to Azure")).toHaveCount(0);
  const next = await readState(page);
  expect(next.head).not.toEqual(first.head);
  expect(next).toMatchObject({ commits: 3, repos: 1, runs: 1 });
});
test("two tabs cannot create or dispatch twice", async ({ page, context }) => {
  const other = await context.newPage();
  await open(page);
  await open(other);
  for (const p of [page, other]) {
    await p.getByLabel("Run verification after saving").check();
    await p.getByLabel(/Simulate accepting/).check();
  }
  await Promise.all([page, other].map((p) => button(p, "Save and verify").click()));
  await expect
    .poll(
      async () =>
        +(await dialog(page).innerText()).includes("Another tab") +
        +(await dialog(other).innerText()).includes("Another tab"),
    )
    .toBe(1);
  await expect.poll(async () => (await readState(page)).runs).toBe(1);
  expect(await readState(page)).toMatchObject({ repos: 1, commits: 2, pending: false, secret: false });
});
test("callback error is redacted before loading project data", async ({ page }) => {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  await page.goto("/github.html?state=invalid&code=demo-code");
  await expect(page.getByRole("heading")).toContainText("no longer valid");
  expect(new URL(page.url()).search).toBe("");
  expect(urls.some((url) => url.includes("starter.json"))).toBe(false);
});

test("an organization requires an explicit private repository and remembers its human operator", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await dialog(page).getByText("Use an organization repository", { exact: true }).click();
  const field = dialog(page).getByLabel("GitHub organization", { exact: true });
  await field.fill("unavailable-team");
  await button(page, "Check organization access").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Grant the GitHub App");
  await expect(button(page, "Save to GitHub only")).toHaveCount(0);
  await field.fill("demo-team");
  await button(page, "Check organization access").click();
  await expect(dialog(page)).toContainText("App access · demo-team");
  await expect(button(page, "Save to GitHub only")).toHaveCount(0);
  await page.getByLabel("Repository name", { exact: true }).fill("team-pilot");
  await button(page, "Inspect initialized repository").click();
  await expect(dialog(page)).toContainText("demo-team/team-pilot · ID");
  await button(page, "Use personal account").click();
  await expect(button(page, "Replace README and save")).toHaveCount(0);
  await expect(button(page, "Save to GitHub only")).toBeEnabled();
  await dialog(page).getByText("Use an organization repository", { exact: true }).click();
  await button(page, "Check organization access").click();
  await button(page, "Inspect initialized repository").click();
  await button(page, "Replace README and save").click();
  await expect(dialog(page)).toContainText("Simulated private save");
  const first = await readState(page);
  expect(first).toMatchObject({ pending: false, commits: 2, repos: 1, runs: 0, secret: false });
  await open(page);
  await expect(dialog(page)).toContainText("App access · demo-team");
  await expect(dialog(page)).toContainText("demo-team/team-pilot");
  await expect(button(page, "Use personal account")).toHaveCount(0);
  await button(page, "Compare with GitHub").click();
  await expect(dialog(page)).toContainText("0 local edits · 0 remote edits");
  expect(await readState(page)).toEqual(first);
});
