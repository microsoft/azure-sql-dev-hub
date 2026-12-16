import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { resolve } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { packageHost } from "../../scripts/platform/package.ts";
import { readSettings } from "../../scripts/platform/settings.ts";
import { temp } from "../temp.ts";
import { staticSite } from "./site.ts";
import { button, dialog, original } from "../browser/workflow.ts";

let workspace: ReturnType<typeof temp>;
let root: string;
const web = "https://workspace.example.org";
const preview = "https://preview.example.net";
test.beforeAll(async () => {
  workspace = temp();
  const result = await packageHost(readSettings("infra/preview.example.json"), workspace.root);
  root = result.root;
  const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
  expect(manifest.deployment).toMatchObject({
    workspace: web,
    preview,
    simulation: false,
    githubClientId: "",
    azureClientId: "",
    copilotTasks: false,
    diagnostics: false,
  });
  expect(manifest.needsGitHubSecret).toBe(false);
});
test.afterAll(() => workspace?.dispose());

async function start(page: Page, intent = "") {
  const failures: string[] = [];
  const assets = new Set<string>();
  const url = web + "/" + intent;
  await page.context().route("**/*", (route) => {
    const request = route.request();
    const current = new URL(request.url());
    const reject = (reason: string) => {
      failures.push(reason);
      return route.abort();
    };
    if (current.protocol === "https:") {
      if (
        request.postData() ||
        current.username ||
        current.password ||
        (current.search && current.href !== url) ||
        current.pathname.startsWith("/api/")
      )
        return reject("unexpected data");
      assets.add(current.pathname);
    }
    return staticSite(route, root, web, preview, reject);
  });
  page.on("pageerror", () => failures.push("uncaught page error"));
  page.on("popup", () => failures.push("popup"));
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.goto(url);
  return () => {
    expect(failures).toEqual([]);
    expect(assets.has("/controls.json")).toBe(true);
  };
}
async function audit(page: Page) {
  const result = await new AxeBuilder({ page })
    .setLegacyMode()
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(result.violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
}

async function zip(page: Page, control: Locator) {
  const [entry] = await Promise.all([page.waitForEvent("download"), control.click()]);
  return unzipSync(readFileSync(await entry.path()));
}

test("the packaged anonymous board can be edited, checked and handed off with no provider calls", async ({
  page,
}) => {
  const clean = await start(page);
  const auditHere = page.context().browser()?.browserType().name() === "chromium";
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await expect(page.getByRole("banner")).not.toContainText("Simulation");
  const name = page.getByLabel("Business name");
  await name.fill("Bearer fictional-test-value");
  await name.press("Enter");
  await expect(original(page).getByText("Bearer fictional-test-value")).toBeVisible();
  await expect(page).toHaveTitle(/^Team task board/);
  await button(page, "Export").click();
  await expect(dialog(page)).toContainText("Possible credential");
  await expect(dialog(page)).toContainText("model/app.json");
  await expect(dialog(page)).not.toContainText("fictional-test-value");
  await expect(dialog(page).getByRole("button", { name: "Download project", exact: true })).toBeEnabled();
  if (auditHere) await audit(page);
  await page.keyboard.press("Escape");
  await name.fill("Local board");
  await name.press("Enter");
  await expect(original(page).getByText("Local board")).toBeVisible();
  await button(page, "Ask an agent about this").click();
  await expect(dialog(page)).toContainText("Copy the brief");
  await expect(page.getByLabel("Where to work")).toHaveCount(0);
  await expect(button(page, "Review GitHub save")).toHaveCount(0);
  await page.getByLabel("Task for the agent").fill("Private task detail");
  if (auditHere) await audit(page);
  await button(page, "Copy brief").click();
  await expect(page.getByLabel("Copy this text")).toHaveValue(/Private task detail/);
  await page.keyboard.press("Escape");
  await button(page, "Export").click();
  await expect(dialog(page)).not.toContainText("Possible credential");
  await expect(dialog(page)).toContainText("GitHub is unavailable on this host");
  await expect(dialog(page)).not.toContainText("Deploy to Azure");
  await expect(dialog(page).getByRole("link")).toHaveCount(0);
  await button(page, "Check types locally").click();
  await expect(dialog(page)).toContainText("Local types passed");
  await page.setViewportSize({ width: 320, height: 690 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await dialog(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  if (auditHere) await audit(page);
  const files = await zip(page, dialog(page).getByRole("button", { name: "Download project", exact: true }));
  expect(strFromU8(files["model/app.json"])).toContain("Local board");
  expect(
    Object.values(files)
      .map((bytes) => strFromU8(bytes))
      .join(""),
  ).not.toContain("Private task detail");
  await button(page, "Continue in VS Code").click();
  await expect(dialog(page)).toContainText("Current draft");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1400, height: 880 });
  await button(page, "Project").click();
  await expect(button(page, "Open in Codespaces")).toHaveCount(0);
  await button(page, "Build with an agent").click();
  await expect(page.getByLabel("Task for the agent")).toHaveValue("Private task detail");
  await page.keyboard.press("Escape");
  await button(page, "Design").click();
  await button(page, "Diagnostics").click();
  await expect(page.getByLabel(/Share these measurements/)).toHaveCount(0);
  const report = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const json = readFileSync(await (await report).path(), "utf8");
  expect(json).not.toMatch(/Private task detail|Local board|fictional-test-value/);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(original(page).getByText("Local board")).toBeVisible();
  clean();
});

test("a phone can review a project brief and download both files without GitHub", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 710 });
  const clean = await start(page, "?intent=brief&template=crm-lite");
  await expect(page.getByRole("heading", { name: "Create a project brief" })).toBeVisible();
  await page.getByLabel("What should it do?").fill("Local brief for review");
  await button(page, "Review files").click();
  await expect(page.getByRole("heading", { name: "Review the two files" })).toBeVisible();
  await expect(button(page, "Continue to GitHub")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Save privately");
  await expect(page.getByRole("button", { name: "Download ZIP" })).toHaveClass(/primary/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (page.context().browser()?.browserType().name() === "chromium") await audit(page);
  const files = await zip(page, button(page, "Download ZIP"));
  expect(Object.keys(files).sort()).toEqual(["AGENTS.md", "BRIEF.md"]);
  expect(strFromU8(files["BRIEF.md"])).toContain("Local brief for review");
  await button(page, "Edit brief").click();
  await expect(page.getByLabel("What should it do?")).toHaveValue("Local brief for review");
  clean();
});
