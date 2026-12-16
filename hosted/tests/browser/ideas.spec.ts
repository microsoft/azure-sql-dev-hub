import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { documentDigest } from "../../packages/github/repository.ts";
import { documents, defaults } from "../../packages/ideas/brief.ts";

const crm = "/?intent=brief&template=crm-lite";
const custom = "/?intent=brief&template=custom";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function connect(page: Page) {
  await button(page, "Continue to GitHub").click();
  await button(page, "Connect demo account").click();
  await expect(page.getByLabel("Repository name")).toBeVisible();
}
async function audit(page: Page) {
  const result = await new AxeBuilder({ page })
    .setLegacyMode()
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect
    .soft(
      result.violations
        .filter((v) => v.impact === "critical" || v.impact === "serious")
        .map((v) => [v.id, v.nodes.map((n) => n.target)]),
    )
    .toEqual([]);
}
async function download(page: Page, name: string) {
  const pending = page.waitForEvent("download");
  await button(page, name).click();
  const value = await pending;
  return readFileSync(await value.path());
}

test("review, download and edit a private idea without any provider traffic", async ({ page, baseURL }) => {
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const urls: string[] = [];
  await page.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    urls.push(url.href);
    if (req.method() !== "GET" || url.origin !== baseURL || url.pathname.startsWith("/api/"))
      return route.abort();
    return route.continue();
  });
  await page.goto(custom);
  await expect(page.locator("iframe")).toHaveCount(0);
  const title = page.getByLabel("What should it do?");
  await title.fill("forgotten password=notreal");
  await button(page, "Review files").click();
  await expect(page.getByRole("alert")).toContainText("Remove any passwords");
  await expect(title).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert")).toContainText("Goal, line 1");
  await expect(page.getByRole("alert")).not.toContainText("notreal");
  const examples = page.getByLabel("How will you know it works?");
  const initial = await examples.inputValue();
  await title.fill("Build a roster");
  await examples.fill("Roster\nBearer fictional-test-value");
  await button(page, "Review files").click();
  await expect(page.getByRole("alert")).toContainText("Examples, line 2");
  await expect(page.getByRole("alert")).not.toContainText("fictional-test-value");
  await expect(examples).toHaveAttribute("aria-invalid", "true");
  await expect(title).toHaveAttribute("aria-invalid", "false");
  await examples.fill(initial);
  await expect(page.getByRole("alert")).toHaveCount(0);
  const goal = "Create a roster for the PrivateTestMarker crew.";
  await title.fill(goal);
  await button(page, "Review files").press("Enter");
  await expect(page.locator("pre:visible")).toContainText(goal);
  expect(page.url()).toMatch(/\/\?intent=brief&draft=[a-f0-9-]{36}$/);
  const original = documents({ ...defaults("custom"), goal });
  const zip = unzipSync(await download(page, "Download ZIP"));
  expect(Object.keys(zip)).toEqual(["AGENTS.md", "BRIEF.md"]);
  for (const file of Object.keys(zip)) expect(strFromU8(zip[file])).toBe(original[file]);
  await button(page, "Edit brief").click();
  await title.fill("a different local idea");
  await button(page, "Discard edits").click();
  await page.reload();
  await expect(page.locator("pre:visible")).toContainText(goal);
  await page.getByText("Diagnostics and local data").click();
  const report = (await download(page, "Download diagnostics")).toString();
  expect(report).toContain("project-brief");
  expect(report).not.toMatch(/PrivateTestMarker|forgotten|notreal|a different local idea|draft=/);
  expect(urls.join(",")).not.toMatch(/PrivateTestMarker|notreal|starter\.json|github\.com|\/api\//);
});

test("an earlier brief with flagged text stays readable and cannot be shared", async ({ page }) => {
  const before = { ...defaults("custom"), goal: "Build a roster" };
  await page.goto(custom);
  await page.getByLabel("What should it do?").fill(before.goal);
  await button(page, "Review files").click();
  await expect(page.locator("pre:visible")).toContainText(before.goal);
  const idea = { ...before, goal: "Bearer fictional-test-value" };
  const files = { ...documents(before) };
  files["BRIEF.md"] = files["BRIEF.md"].replace(before.goal, idea.goal);
  const digest = await documentDigest(files);
  await page.evaluate(
    async (data) => {
      const id = new URL(location.href).searchParams.get("draft");
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("azure-sql-work-v1", 1);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction("projects", "readwrite");
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          tx.objectStore("projects").put({ counter: 2, data }, "project-brief:1:demo:" + id);
        });
      } finally {
        db.close();
      }
    },
    { schema: 1, idea, files, digest },
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Possible credential in BRIEF.md");
  await expect(page.getByRole("alert")).not.toContainText("fictional-test-value");
  await expect(page.locator("pre:visible")).toContainText(idea.goal);
  await expect(button(page, "Continue to GitHub")).toHaveCount(0);
  await expect(button(page, "Connect demo account")).toHaveCount(0);
  const zip = unzipSync(await download(page, "Download ZIP"));
  expect(strFromU8(zip["BRIEF.md"])).toBe(files["BRIEF.md"]);
});

test("phone brief requires approval, stores one private commit and can remove its own copy", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  const layout = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    if (browserName === "chromium") await audit(page);
  };
  await page.goto(crm);
  await expect(page.getByRole("heading", { name: "Describe your app" })).toBeVisible();
  await layout();
  await button(page, "Review files").click();
  await button(page, "AGENTS.md").click();
  await expect(page.locator("pre:visible")).toContainText("draft pull request");
  await layout();
  const address = page.url();
  await connect(page);
  const check = page.getByLabel(/I reviewed both files/);
  const create = button(page, "Create repository and save");
  await expect(create).toBeDisabled();
  await check.check();
  const name = page.getByLabel("Repository name");
  await name.fill("one..two");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(create).toHaveCount(0);
  await expect(name).toHaveAttribute("maxlength", "80");
  await name.fill("r".repeat(80));
  await expect(create).toBeDisabled();
  await layout();
  await check.check();
  await create.click();
  await expect(page.getByText("Demo brief saved")).toBeVisible();
  await expect(page.getByRole("button", { name: "Deploy" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open in Codespaces" })).toHaveCount(0);
  const head = await page.locator("code").textContent();
  expect(head).toMatch(/^[a-f0-9]{12}$/);
  await layout();
  await page.reload();
  await expect(page.locator("code")).toHaveText(head!);
  await page.getByText("Diagnostics and local data").click();
  await page.getByText("Remove local copy", { exact: true }).click();
  await button(page, "Remove this local copy").click();
  await expect(page).toHaveURL(custom);
  await page.goto(address);
  await expect(page.getByRole("heading")).toContainText("couldn’t be opened");
});

test("two tabs cannot save divergent versions and a paused save stays local", async ({ page, context }) => {
  await page.goto(crm);
  await button(page, "Review files").click();
  await expect(button(page, "Edit brief")).toBeVisible();
  const other = await context.newPage();
  await other.goto(page.url());
  await connect(other);
  await button(page, "Edit brief").click();
  await page.getByLabel("What should it do?").fill("Show my deals in a timeline");
  await button(page, "Review files").click();
  await expect(page.locator("pre:visible")).toContainText("Show my deals");
  await other.getByLabel(/I reviewed both files/).check();
  await button(other, "Create repository and save").click();
  await expect(other.getByRole("alert")).toContainText("Another tab");
  await other.close();
  await connect(page);
  await page.route("**/controls.json", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), paused: ["save"] } });
  });
  await page.getByLabel(/I reviewed both files/).check();
  await button(page, "Create repository and save").click();
  await expect(page.getByRole("alert")).toContainText("paused this action");
  await page.reload();
  await expect(button(page, "Continue to GitHub")).toBeVisible();
});

test("denied storage offers a ZIP without account access and ambiguous routes stay closed", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "indexedDB", {
      get() {
        throw Error("denied");
      },
    }),
  );
  await page.goto(crm);
  await button(page, "Review files").click();
  await expect(page.getByRole("alert")).toContainText("couldn’t store");
  await expect(button(page, "Continue to GitHub")).toHaveCount(0);
  expect(Object.keys(unzipSync(await download(page, "Download ZIP")))).toEqual(["AGENTS.md", "BRIEF.md"]);
  for (const route of [
    custom + "&template=crm-lite",
    crm + "&draft=123",
    custom + "&idea=hidden",
    "/?intent=brief&template=unknown",
  ]) {
    await page.goto(route);
    await expect(page.getByRole("heading")).toContainText("couldn’t be opened");
  }
});
