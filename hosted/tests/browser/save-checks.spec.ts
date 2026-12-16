import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { sites } from "./origins.ts";
import { button, dialog, original } from "./workflow.ts";
import { downloadBoard } from "./desktop.ts";
import { cardPath } from "../../packages/compiler/model.ts";

test.setTimeout(105000);
const checks = (page: Page) => dialog(page).getByRole("region", { name: "Local checks before saving" });
const text = (page: Page) => page.locator("textarea.text-editor");
const action = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true });
const wait = { timeout: 35000 };
async function editor(page: Page) {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().startsWith("http") &&
      (!sites.includes(request.url()) ||
        request.method() !== "GET" ||
        request.postData() ||
        /\/api\/|secretsetting|secretdraft/i.test(request.url()))
    )
      sent.push(request.method());
  });
  await page.goto("/");
  await expect(original(page).getByText("Sketch the launch page")).toBeVisible();
  await button(page, "Code").click();
  await button(page, "Text editor").click();
  return { source: await text(page).inputValue(), sent };
}
async function recent(page: Page) {
  await page.locator("footer").getByRole("button", { name: "Diagnostics" }).click();
  const ready = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const content = readFileSync(await (await ready).path(), "utf8");
  expect(content).not.toMatch(
    /TaskCard|secretsetting|secretdraft|TS2339|Sketch the launch page|property .*does not exist/i,
  );
  const events: { action: string; result: string; cause: string }[] = JSON.parse(content).events;
  return events
    .filter((e) =>
      [
        "saveTypeCheck",
        "typeSuggestion",
        "saved",
        "verificationJob",
        "taskCommitted",
        "taskSubmitted",
      ].includes(e.action),
    )
    .map((e) => [e.action, e.result, e.cause]);
}
async function fit(page: Page) {
  expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
}

test("check before connecting, inspect the finding, then request help with only the location and code", async ({
  page,
  browserName,
}) => {
  const { source, sent } = await editor(page);
  const broken = source.replace("{task.title}", "{model.secretSetting}");
  await text(page).fill(broken);
  await expect(original(page).getByText("Sketch the launch page")).toHaveCount(0);
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await button(page, "Publish").click();
  await action(page, "Check types locally").click();
  await expect(checks(page)).toContainText("browser found type errors", wait);
  await expect(checks(page)).toContainText("including errors, to the default branch");
  await expect(checks(page)).not.toContainText("secretSetting");
  await expect(action(page, "Connect demo account")).toBeVisible();
  const files = await downloadBoard(page, "Download a ZIP instead");
  expect(files[cardPath]).toEqual(broken);
  await page.setViewportSize({ width: 320, height: 665 });
  await page.emulateMedia({ colorScheme: "dark" });
  await action(page, "Review type errors").scrollIntoViewIfNeeded();
  await fit(page);
  if (browserName === "chromium") {
    const result = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      result.violations.filter((v) => ["critical", "serious"].includes(v.impact || "")).map((v) => v.id),
    ).toEqual([]);
  }
  await action(page, "Review type errors").click();
  await expect(dialog(page).locator(".type-jump")).toContainText("secretSetting");
  const ask = dialog(page).getByRole("button", {
    name: /Ask an agent about TS2339 on line \d+ of components\/TaskCard\.tsx/,
  });
  await fit(page);
  await ask.focus();
  await ask.press("Enter");
  await expect(dialog(page)).toContainText("including errors, to the default branch");
  await expect(dialog(page).getByLabel("Task for the agent")).toHaveValue(
    /Fix TypeScript error TS2339 in dab\/ui\/src\/components\/TaskCard\.tsx near line \d+/,
  );
  for (const name of ["Task for the agent", "Acceptance examples"])
    await expect(dialog(page).getByLabel(name)).not.toHaveValue(
      /secretSetting|does not exist|Sketch the launch page/,
    );
  await fit(page);
  await action(page, "Review GitHub save").click();
  await expect(checks(page)).toContainText("browser found type errors");
  await action(page, "Connect demo account").click();
  await expect(action(page, "Save and review task")).toBeEnabled();
  await fit(page);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 940 });
  expect(await recent(page)).toEqual([
    ["saveTypeCheck", "fail", "validation"],
    ["typeSuggestion", "pass", "none"],
  ]);
  expect(sent).toEqual([]);
});

test("a draft with a parse error opens the exact location and preserves the last good preview", async ({
  page,
}) => {
  const { source, sent } = await editor(page);
  const broken = source + "\nconst secretDraft = ;";
  await text(page).fill(broken);
  await expect(button(page, "Ask agent to fix")).toBeVisible();
  await button(page, "Publish").click();
  await action(page, "Connect demo account").click();
  await expect(checks(page)).toContainText("The preview shows an earlier version.");
  await expect(checks(page)).toContainText("including errors, to the default branch");
  await expect(checks(page)).not.toContainText("secretDraft");
  await expect(action(page, "Save to GitHub only")).toBeEnabled();
  await action(page, "Jump to error").click();
  await expect(text(page)).toBeFocused();
  expect(await text(page).evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBeGreaterThan(
    source.length,
  );
  await expect(text(page)).toHaveValue(broken);
  await expect(original(page).getByText("Sketch the launch page")).toBeVisible();
  await button(page, "Publish").click();
  await action(page, "Recover source").click();
  await expect(dialog(page)).toContainText("secretDraft");
  await page.keyboard.press("Escape");
  await text(page).fill(source);
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await button(page, "Publish").click();
  await expect(checks(page)).not.toContainText("default branch");
  await action(page, "Check types locally").click();
  await expect(checks(page)).toContainText("Local types passed", wait);
  await expect(action(page, "Save to GitHub only")).toBeEnabled();
  await page.keyboard.press("Escape");
  expect(await recent(page)).toEqual([["saveTypeCheck", "pass", "none"]]);
  expect(sent).toEqual([]);
});

test("a damaged model blocks a new save but the current draft can be downloaded and repaired", async ({
  page,
}) => {
  const { sent } = await editor(page);
  await page.getByLabel("Project file").selectOption("model/app.json");
  const initial = await text(page).inputValue();
  await text(page).fill("{");
  await button(page, "Publish").click();
  await action(page, "Connect demo account").click();
  await expect(checks(page)).toContainText("Fix the model before saving.");
  await expect(action(page, "Check types locally")).toHaveCount(0);
  await expect(action(page, "Save to GitHub only")).toBeDisabled();
  expect((await downloadBoard(page, "Download a ZIP instead"))["model/app.json"]).toEqual("{");
  await action(page, "Open model").click();
  await expect(page.getByLabel("Project file")).toHaveValue("model/app.json");
  await text(page).fill(initial);
  await expect(page.locator("footer")).toContainText("Running on sample data");
  await button(page, "Publish").click();
  await expect(action(page, "Save to GitHub only")).toBeEnabled();
  await expect(checks(page)).not.toContainText("Fix the model");
  expect(sent).toEqual([]);
});

test("resume a paused preview, cancel a check and retry a missing library without sending draft data", async ({
  page,
}) => {
  const { source, sent } = await editor(page);
  await button(page, "Design").click();
  await button(page, "Pause preview").click();
  await button(page, "Publish").click();
  await expect(checks(page)).toContainText("preview is paused");
  await action(page, "Resume preview").click();
  await expect(checks(page)).not.toContainText("preview is paused");
  await expect(checks(page)).not.toContainText("preview is updating");
  const pattern = "**/ui-types.json";
  const started = page.waitForRequest(pattern);
  let finish!: () => void;
  const hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route(pattern, async (route) => {
    await hold;
    await route.abort().catch(() => {});
  });
  await action(page, "Check types locally").click();
  try {
    await started;
    await action(page, "Cancel local check").click();
    await expect(checks(page)).toContainText("Local type check stopped");
  } finally {
    finish();
  }
  await page.unroute(pattern);
  await page.route(pattern, (route) => route.abort());
  await action(page, "Check types locally").click();
  await expect(checks(page)).toContainText("couldn’t finish", wait);
  await page.unroute(pattern);
  await action(page, "Retry local type check").click();
  await expect(checks(page)).toContainText("Local types passed", wait);
  await page.keyboard.press("Escape");
  await button(page, "Code").click();
  await button(page, "Text editor").click();
  await text(page).fill(source + "\n// secretDraft");
  await button(page, "Publish").click();
  await expect(action(page, "Check types locally")).toBeEnabled();
  await expect(checks(page)).not.toContainText("passed");
  await page.keyboard.press("Escape");
  expect(await recent(page)).toEqual([
    ["saveTypeCheck", "cancel", "none"],
    ["saveTypeCheck", "fail", "network"],
    ["saveTypeCheck", "pass", "none"],
  ]);
  expect(sent).toEqual([]);
});

test("resume only the reviewed files after an interrupted receipt, even when the later draft model is damaged", async ({
  page,
}) => {
  const { source, sent } = await editor(page);
  const approved = source + "\n// This is the reviewed revision.";
  await text(page).fill(approved);
  await button(page, "Publish").click();
  await action(page, "Connect demo account").click();
  // The simulated repository accepts the update but the browser loses the
  // final journal transaction. Leave the durable, earlier intent intact.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (
        this.name === "projects" &&
        typeof key === "string" &&
        key.startsWith("demo:") &&
        value?.data?.saved &&
        !value.data.pending
      ) {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return request;
    };
  });
  await action(page, "Save to GitHub only").click();
  await expect(dialog(page)).toContainText("A durable record could not be saved");
  await expect(action(page, "Resume save")).toBeEnabled();
  await page.keyboard.press("Escape");
  await text(page).fill(approved + "\n// " + syntheticToken);
  await page.getByLabel("Project file").selectOption("model/app.json");
  const model = await text(page).inputValue();
  await text(page).fill("{");
  await expect(page.locator(".save-status")).toContainText("Saved in this browser");
  await page.reload();
  await button(page, "Publish").click();
  await action(page, "Connect demo account").click();
  await expect(dialog(page)).toContainText("Finish the previous save");
  await expect(checks(page)).toHaveCount(0);
  await expect(credential(page)).toHaveCount(0);
  await expect(action(page, "Resume save")).toBeEnabled({ timeout: 5000 });
  await action(page, "Resume save").click();
  await expect(dialog(page)).toContainText("Simulated private save");
  await expect(credential(page)).toContainText(cardPath);
  await expect(checks(page)).toContainText("Fix the model before saving.");
  await expect(action(page, "Save changes to GitHub")).toBeDisabled();
  await page.keyboard.press("Escape");
  await button(page, "Project").click();
  await button(page, "Continue in VS Code").click();
  const download = await downloadBoard(page, "Download saved revision");
  expect(download["model/app.json"]).toEqual(model);
  expect(download[cardPath]).toEqual(approved);
  await page.keyboard.press("Escape");
  await button(page, "Code").click();
  await page.getByLabel("Project file").selectOption("model/app.json");
  await button(page, "Text editor").click();
  await expect(text(page)).toHaveValue("{");
  expect(sent).toEqual([]);
});

const syntheticToken = "Bearer secretDraftTestValue";
const credential = (page: Page) => dialog(page).locator(".credential-warning");

test("catch a possible credential before save and jump to the exact source on a phone", async ({
  page,
  browserName,
}) => {
  const { source, sent } = await editor(page);
  const before = "// Synthetic example\n// 🟢 ";
  const updated = before + syntheticToken + "\n" + source;
  await text(page).fill(updated);
  await button(page, "Publish").click();
  await expect(credential(page)).toContainText(cardPath);
  await expect(dialog(page)).not.toContainText(syntheticToken);
  await action(page, "Connect demo account").click();
  await expect(action(page, "Save to GitHub only")).toBeDisabled();
  await page.getByLabel("Run verification after saving").check();
  await expect(action(page, "Save only")).toBeDisabled();
  await expect(action(page, "Save and verify")).toBeDisabled();
  const zip = await downloadBoard(page, "Download a ZIP instead");
  expect(zip[cardPath]).toEqual(updated);
  await page.setViewportSize({ width: 320, height: 690 });
  await page.emulateMedia({ colorScheme: "dark" });
  const jump = action(page, "Review line 2");
  await jump.scrollIntoViewIfNeeded();
  await fit(page);
  if (browserName === "chromium") {
    const result = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(result.violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
  }
  await jump.focus();
  await jump.press("Enter");
  await expect(text(page)).toBeFocused();
  await expect(page.getByLabel("Project file")).toHaveValue(cardPath);
  expect(await text(page).evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(before.length);
  await text(page).fill(source);
  await button(page, "Publish").click();
  await expect(credential(page)).toHaveCount(0);
  await expect(action(page, "Save to GitHub only")).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1300, height: 860 });
  expect(await recent(page)).toEqual([]);
  expect(sent).toEqual([]);
});

test("never turn a flagged model label into a browser history title or repository suggestion", async ({
  page,
}) => {
  await page.goto("/");
  await expect(original(page).getByText("Sketch the launch page")).toBeVisible();
  const name = page.getByLabel("Business name");
  await name.fill(syntheticToken);
  await name.press("Enter");
  await expect(original(page).getByText(syntheticToken)).toBeVisible();
  await expect(page).toHaveTitle(/^Team task board/);
  await button(page, "Publish").click();
  await expect(credential(page)).toContainText("model/app.json");
  await action(page, "Connect demo account").click();
  await expect(dialog(page)).not.toContainText("secretDraftTestValue");
  await expect(dialog(page).getByLabel("Repository name")).toHaveValue("team-tasks");
  await expect(action(page, "Save to GitHub only")).toBeDisabled();
  await page.keyboard.press("Escape");
  await button(page, "Drafts").click();
  await expect(dialog(page)).not.toContainText(syntheticToken);
  await page.keyboard.press("Escape");
  await name.fill("Sample team");
  await name.press("Enter");
  await expect(page).toHaveTitle(/^Sample team task board/);
  await button(page, "Publish").click();
  await expect(dialog(page).getByLabel("Repository name")).toHaveValue("sample-team-tasks");
  await expect(action(page, "Save to GitHub only")).toBeEnabled();
  await page.keyboard.press("Escape");
  expect(await recent(page)).toEqual([]);
});

test("warn in the affected agent field, omit the value from guidance and recover without submitting", async ({
  page,
}) => {
  await page.goto("/?intent=agent");
  const goal = page.getByLabel("Task for the agent");
  const accept = page.getByLabel("Acceptance examples");
  const typed = await goal.inputValue();
  await goal.fill("A task\n" + syntheticToken);
  await expect(goal).toHaveAttribute("aria-invalid", "true");
  await expect(dialog(page).getByRole("alert")).toContainText("Task for the agent, line 2");
  await expect(dialog(page).getByRole("alert")).not.toContainText(syntheticToken);
  await expect(action(page, "Copy brief")).toHaveCount(0);
  await expect(action(page, "Review GitHub save")).toBeDisabled();
  await goal.fill(typed);
  await accept.fill('Use a fixture with client_secret="secretDraftTestValue"');
  await expect(accept).toHaveAttribute("aria-invalid", "true");
  await expect(dialog(page).getByRole("alert")).toContainText("Acceptance examples, line 1");
  await expect(action(page, "Copy brief")).toHaveCount(0);
  await accept.fill("Use fictional data and read the configuration from the environment.");
  await expect(action(page, "Copy brief")).toBeEnabled();
  await expect(action(page, "Review GitHub save")).toBeEnabled();
  await page.keyboard.press("Escape");
  expect(await recent(page)).toEqual([]);
});

test("the local type check stays under the pointer while the preview finishes", async ({ page }) => {
  const { source, sent } = await editor(page);
  const gate = Promise.withResolvers<void>();
  const waiting = page.waitForRequest("**/esbuild.wasm");
  await page.route(
    "**/esbuild.wasm",
    async (route) => {
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await text(page).fill(source.replace("{task.title}", "{model.secretSetting}"));
    await button(page, "Publish").click();
    await waiting;
    await expect(checks(page)).toContainText("preview is updating");
    const check = action(page, "Check types locally");
    await check.scrollIntoViewIfNeeded();
    const box = await check.boundingBox();
    expect(box).toBeTruthy();
    const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    gate.resolve();
    await expect(page.locator("footer")).toContainText("Running on sample data");
    await expect(checks(page)).not.toContainText("preview is updating");
    const same = await check.evaluate(
      (element, { x, y }) => element.contains(document.elementFromPoint(x, y)),
      point,
    );
    await page.mouse.up();
    expect(same).toBe(true);
    await expect(checks(page)).toContainText("type errors", wait);
    expect(sent).toEqual([]);
  } finally {
    gate.resolve();
  }
});

test("a deliberate private save keeps the local warning separate from GitHub verification", async ({
  page,
}) => {
  const { source, sent } = await editor(page);
  await text(page).fill(source.replace("{task.title}", "{model.secretSetting}"));
  await button(page, "Publish").click();
  await action(page, "Check types locally").click();
  await expect(checks(page)).toContainText("type errors", wait);
  await action(page, "Connect demo account").click();
  await action(page, "Save to GitHub only").click();
  await expect(dialog(page)).toContainText("Simulated private save");
  await expect(checks(page)).toHaveCount(0);
  const originalReport = dialog(page).getByRole("region", { name: "Local checks on saved files" });
  await expect(originalReport).toContainText("The saved revision matches these files.");
  await expect(originalReport).not.toContainText("would commit");
  await expect(action(page, "Simulate verification")).toBeDisabled();
  await action(page, "Review type errors").click();
  await dialog(page).locator(".type-jump").first().click();
  await expect(text(page)).toBeFocused();
  await text(page).fill(source);
  await button(page, "Publish").click();
  await expect(action(page, "Save changes to GitHub")).toBeEnabled();
  await expect(action(page, "Check types locally")).toBeEnabled();
  await expect(originalReport).toHaveCount(0);
  await expect(checks(page)).not.toContainText("type errors");
  expect(sent).toEqual([]);
});
