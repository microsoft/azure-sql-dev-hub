import { test, expect } from "@playwright/test";
import { sites } from "../browser/origins.ts";
const edit = sites.workspace + "/?template=task-board&variant=react-dab";

test.beforeEach(async ({ page }) => {
  // Keep local gallery inspection offline including optional analytics.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "http:" && url.hostname === "127.0.0.1") return route.continue();
    return route.abort();
  });
});

test("filter, counts, history and sample workspace from a gallery card", async ({ page }) => {
  await page.goto("templates/");
  const button = page.locator("#sa-browser");
  await expect(button).toHaveText("Runs in browser 1");
  await expect(page.locator("#sa-grid article:visible")).toHaveCount(24);
  await expect(page.locator("#sa-grid [data-sa-workspace]")).toHaveCount(1);
  await button.click();
  await expect(page.locator("#sa-grid article:visible")).toHaveCount(1);
  await expect(page).toHaveURL(/browser=preview/);
  await page.reload();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.locator("#sa-q").fill("nothingfoundzz");
  await expect(page.locator("[data-sa-none]")).toContainText("No templates run");
  await expect(button).toHaveText("Runs in browser 0");
  await page.locator("[data-sa-any]").click();
  await expect(button).toBeFocused();
  await page.goBack();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.locator("#sa-q").fill("");
  const link = page.locator("#sa-grid [data-sa-workspace]");
  await expect(link).toHaveAttribute("href", edit);
  await link.click();
  await expect(
    page.frameLocator("iframe[title='Sample app']").getByText("Sketch the launch page"),
  ).toBeVisible();
  await page.goBack();
  await expect(link).toBeFocused();
  await expect(page.locator("#sa-grid article:visible")).toHaveCount(1);
});

test("selecting an idea match never puts the idea in the launch URL", async ({ page }) => {
  await page.goto("templates/");
  await page.locator("#sa-idea-text").fill("build a task board for AcmeConfidential");
  await page.locator("#sa-find").click();
  await page.locator("#sa-closest").getByRole("button", { name: "Team task board" }).click();
  const link = page.locator("#sa-match").getByRole("link", { name: "Build with an agent" });
  await expect(link).toHaveAttribute("href", edit + "&intent=agent");
  await link.click();
  await expect(page.getByRole("dialog")).toContainText("Build with an agent");
  await expect(page).toHaveURL(edit + "&intent=agent");
  expect(await page.evaluate(() => document.referrer)).toBe("");
});

test("desktop variants keep prompt and VS Code independent", async ({ page }) => {
  await page.goto("templates/task-board/");
  await expect(page.locator("[data-sa-browser-start]")).toContainText("Data API builder");
  const zip = page.locator("a[data-sa-starter]");
  await expect(zip).toHaveAttribute("href", sites.workspace + "/starter.html");
  await expect(zip).toBeVisible();
  await expect(page.locator("[data-sa-other-start]")).toBeHidden();
  await page.getByText("VS Code", { exact: true }).first().click();
  await expect(page.locator("[data-sa-actions] [data-sa-vscode]")).toHaveAttribute(
    "href",
    /^https:\/\/vscode\.dev\/redirect/,
  );
  await expect(zip).toBeHidden();
  await expect(page.locator("[data-sa-stack-label]")).toContainText("Next.js");
  await expect(page.locator("[data-sa-copy-main]")).toBeHidden();
  await page.locator(".sa-mode").getByText("Prompt", { exact: true }).click();
  await expect(page.locator("[data-sa-copy-main]")).toBeVisible();
  await expect(page.locator("[data-sa-actions] [data-sa-vscode]")).toBeHidden();
  await page.locator(".sa-mode").getByText("Browser", { exact: true }).click();
  await expect(page.locator("[data-sa-copy-main]")).toBeHidden();
  await expect(page.locator("[data-sa-browser-start] [data-sa-workspace]").first()).toHaveAttribute(
    "href",
    edit,
  );
});

test("mobile toolbar follows the chosen launch mode", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("templates/task-board/");
  await expect(page.locator(".sa-workspace-mobile")).toBeVisible();
  for (const [mode, control] of [
    ["VS Code", "[data-sa-mobile-code]"],
    ["Prompt", "[data-sa-mcopy]"],
    ["Browser", ".sa-workspace-mobile"],
  ]) {
    await page.locator(".sa-mode").getByText(mode, { exact: true }).click();
    await expect(page.locator(control)).toBeVisible();
    await expect(page.locator(".sa-mbar .sa-btn-p:visible")).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(361);
  }
  await page.goto("templates/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(361);
  await page.locator("[data-sa-sheet]").click();
  await page.locator("dialog summary").filter({ hasText: "Browser" }).click();
  await page.locator("dialog").getByText("Runs in browser", { exact: true }).click();
  await page.locator("dialog [data-sheet-show]").click();
  await expect(page.locator("#sa-grid article:visible")).toHaveCount(1);
});

test.describe("no script", () => {
  test.use({ javaScriptEnabled: false });
  test("the task board links to the original files without loading the editor", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("templates/task-board/");
    const link = page.getByRole("link", { name: "Starter ZIP and checksum" });
    await expect(link).toHaveAttribute("href", sites.workspace + "/starter.html");
    await expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(link).toHaveAttribute("data-event-destination-id", "sqlapp-starter");
    await link.click();
    await expect(page).toHaveURL(sites.workspace + "/starter.html");
    await expect(page.locator("script,iframe")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Download starter ZIP" })).toHaveAttribute(
      "href",
      /^\/task-board-[a-f0-9]{64}\.zip$/,
    );
  });
  test("rendered links on home, gallery and detail", async ({ page }) => {
    for (const path of ["./", "templates/", "templates/task-board/"]) {
      await page.goto(path);
      const link = page.locator("a[data-sa-workspace]:visible").first();
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", edit);
    }
  });
});

test("idea matches and custom projects link to briefs without sharing gallery text", async ({ page }) => {
  await page.goto("templates/");
  const blank = page.getByRole("link", { name: "Start a blank project brief" });
  const path = sites.workspace + "/?intent=brief&template=";
  await expect(blank).toHaveAttribute("href", path + "custom");
  await page.locator("#sa-idea-text").fill("CRM for a small team AcmeConfidential");
  await page.locator("#sa-find").click();
  await page.locator("#sa-closest").getByRole("button", { name: "CRM for a small team" }).click();
  const match = page.locator("#sa-match").getByRole("link", { name: "Build on GitHub" });
  await expect(match).toHaveAttribute("href", path + "crm-lite");
  await match.click();
  await expect(page.getByLabel("What should it do?")).not.toHaveValue(/AcmeConfidential/);
  await expect(page.getByLabel("What should it do?")).toHaveValue(/Deal pipeline/);
  expect(await page.evaluate(() => document.referrer)).toBe("");
  await page.goBack();
  await blank.click();
  await expect(page.getByLabel("What should it do?")).toHaveValue("");
});

test("a native detail offers a project brief independently from the source prompt", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 810 });
  await page.goto("templates/crm-lite/");
  const action = page.getByRole("link", { name: "Build on GitHub" });
  await expect(action).toBeVisible();
  await expect(page.locator("[data-sa-browser-start]")).toHaveCount(0);
  await expect(page.locator("[data-sa-starter]")).toHaveCount(0);
  await expect(page.locator("[data-sa-copy-main]")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(361);
  await action.click();
  await expect(page.getByText("C# · ASP.NET Core · EF Core", { exact: true }).first()).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});

test.describe("static brief link", () => {
  test.use({ javaScriptEnabled: false });
  test("links to the catalog choice with scripts disabled", async ({ page }) => {
    await page.goto("templates/python-api/");
    const action = page.locator("a[data-sa-project-brief]");
    await expect(action).toBeVisible();
    await expect(action).toHaveAttribute("href", sites.workspace + "/?intent=brief&template=python-api");
    await expect(action).toHaveAttribute("referrerpolicy", "no-referrer");
  });
});

test("an equipment loan idea opens a known example on a phone and copies only on request", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(value: string) {
          document.documentElement.dataset.testCopy = value;
        },
      },
    });
  });
  await page.setViewportSize({ width: 320, height: 810 });
  await page.goto("templates/");
  const text = "equipment loans AcmeConfidential";
  const match = page.locator("#sa-match");
  await page.locator("#sa-idea-text").fill(text);
  await page.locator("#sa-find").click();
  await expect(page.locator("#sa-closest [aria-pressed=true]")).toHaveText("Team task board");
  await expect(match).toContainText("cannot prevent double booking");
  const local = match.getByRole("link", { name: "Try equipment loans" });
  await expect(local).toHaveAttribute("href", edit + "#equipment-loans");
  await expect(match.getByRole("link", { name: "Build with an agent" })).toHaveAttribute(
    "href",
    edit + "&intent=agent#equipment-loans",
  );
  expect(await page.evaluate(() => document.documentElement.dataset.testCopy)).toBeUndefined();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await match.getByRole("button", { name: "Copy my idea" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-test-copy", text);
  await local.click();
  await expect(page.locator("dialog[open]")).toContainText("Review 10 changed files");
  await expect(page).toHaveURL(edit);
  expect(await page.evaluate(() => document.referrer)).toBe("");
  expect(requests.join(" ")).not.toContain("AcmeConfidential");
  await page
    .frameLocator("iframe[title='Proposed app']")
    .getByRole("button", { name: "Loans", exact: true })
    .click();
  await page.reload();
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("gallery loans suggest an editable task but ordinary inventory and financial requests do not select loans", async ({
  page,
}) => {
  await page.goto("templates/");
  const match = page.locator("#sa-match");
  const idea = page.locator("#sa-idea-text");
  for (const text of ["Track inventory and stock", "A payment plan to finance equipment loans"]) {
    await idea.fill(text);
    await page.locator("#sa-find").click();
    await expect(match.getByRole("link", { name: "Try equipment loans" })).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Equipment loans", exact: true }).click();
  await expect(idea).toHaveValue(/Track equipment loans/);
  await idea.fill("Check out a camera for AcmeConfidential");
  await page.locator("#sa-find").click();
  await match.getByRole("link", { name: "Build with an agent" }).click();
  await expect(page.getByLabel("Task for the agent")).toHaveValue(/Track equipment loans/);
  await expect(page.getByLabel("Task for the agent")).not.toHaveValue(/AcmeConfidential/);
  await expect(page.getByLabel("Allowed changes")).toHaveValue("add-field");
  await expect(page).toHaveURL(edit + "&intent=agent");
  await expect(page.getByRole("button", { name: "Try example in browser" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review GitHub save" })).toBeVisible();
});
