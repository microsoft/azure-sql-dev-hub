import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Metric } from "../../packages/checks/events.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const running = (page: Page) => expect(page.locator("footer")).toContainText("Running on sample data");
const frame = (page: Page) => page.frameLocator('iframe[title="Sample app"]');
const warning = (page: Page) => page.locator(".canvas .warning");
async function report(page: Page): Promise<Metric[]> {
  await button(page, "Diagnostics").click();
  const file = page.waitForEvent("download");
  await button(page, "Download diagnostics").click();
  const report = readFileSync(await (await file).path(), "utf8");
  expect(report).not.toMatch(/HiddenHost|PrivateName|PrivateWorker|PrivateSource|TaskCard|boot\.js|https?:/);
  await button(page, "Close").click();
  return JSON.parse(report).events;
}

test("measure only rendered edits, excluding pauses, failed revisions and retries", async ({ page }) => {
  await page.goto("/");
  await running(page);
  const rename = page.getByLabel("Business name");
  await button(page, "Pause preview").click();
  await rename.fill("PrivateName paused");
  await rename.press("Enter");
  await page.locator(".preview-box").getByRole("button", { name: "Resume preview" }).click();
  await expect(frame(page).getByRole("heading", { name: "PrivateName paused" })).toBeVisible();
  await running(page);
  await rename.fill("PrivateName ready");
  await rename.press("Enter");
  await expect(frame(page).getByRole("heading", { name: "PrivateName ready" })).toBeVisible();
  await running(page);
  await button(page, "Code").click();
  await button(page, "Text editor").click();
  const text = page.locator("textarea.text-editor");
  const source = await text.inputValue();
  await text.fill("const PrivateSource = <");
  await expect(button(page, "Jump to error")).toBeVisible();
  await text.fill(
    source + '\nwindow.dispatchEvent(new ErrorEvent("error", {error:new Error("PrivateSource")}));',
  );
  await expect(warning(page)).toContainText("PrivateSource");
  await expect(frame(page).getByText("Sketch the launch page")).toBeVisible();
  await button(page, "Restart preview").click();
  await expect(warning(page)).toContainText("PrivateSource");
  await text.fill(source.replace("{task.title}", "Changed · {task.title}"));
  await expect(frame(page).getByText("Changed · Sketch the launch page")).toBeVisible();
  await running(page);
  const events = await report(page);
  const timings = events.filter((m) => m.action === "editPreview");
  expect(timings).toHaveLength(2);
  for (const m of timings) {
    expect(m.result).toEqual("pass");
    expect(m.durationMs).toBeGreaterThanOrEqual(160);
  }
  expect(events.filter((m) => m.action === "previewHost").map((m) => m.result)).toEqual([
    "pass",
    "pass",
    "pass",
  ]);
  expect(events).toContainEqual(
    expect.objectContaining({ action: "compile", cause: "syntax", result: "fail" }),
  );
  expect(events).toContainEqual(
    expect.objectContaining({ action: "render", cause: "runtime", result: "fail" }),
  );
});

test("a missing preview host records a separate timeout and can recover without changing the draft", async ({
  page,
}) => {
  await page.route("**/boot.js", (route) => route.fulfill({ status: 503, body: "HiddenHost" }), { times: 1 });
  await page.goto("/");
  await expect(warning(page)).toContainText("Preview host unavailable", { timeout: 26000 });
  await button(page, "Restart preview").click();
  await running(page);
  const events = await report(page);
  const host = events.filter((m) => m.action === "previewHost");
  expect(host.map((m) => m.result)).toEqual(["fail", "pass"]);
  expect(host[0].cause).toEqual("timeout");
  expect(host[0].durationMs).toBeGreaterThanOrEqual(11000);
  expect(events.some((m) => m.action === "editPreview")).toBe(false);
  expect(events.filter((m) => m.action === "previewReady")).toHaveLength(1);
});

test("worker creation is independent of source validation and a retry works", async ({ page }) => {
  await page.addInitScript(() => {
    let block = true;
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (block && String(args[0]).endsWith("/workers/compile.js")) {
          block = false;
          throw new DOMException("PrivateWorker", "SecurityError");
        }
        return Reflect.construct(target, args);
      },
    });
  });
  await page.goto("/");
  await expect(warning(page)).toContainText("compiler could not start");
  await expect(button(page, "Jump to error")).toHaveCount(0);
  await button(page, "Restart preview").click();
  await running(page);
  const events = await report(page);
  expect(events.filter((m) => m.action === "compile").map((m) => [m.result, m.cause])).toEqual([
    ["fail", "unavailable"],
    ["pass", "none"],
  ]);
  expect(events.some((m) => m.action === "workspaceError")).toBe(false);
});
