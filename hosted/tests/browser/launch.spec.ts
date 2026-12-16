import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

async function report(page: Page, action: string, result: string, cause: string) {
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Startup diagnostics" })).toContainText("Simulation");
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download diagnostics" }).click();
  const data = readFileSync(await (await file).path(), "utf8");
  expect(data).not.toMatch(/private|starter\\.json|claims|github\\.com|https?:|[a-f0-9]{40}|crm-lite/i);
  const doc = JSON.parse(data);
  expect(doc.events).toContainEqual(expect.objectContaining({ action, result, cause }));
  return doc;
}
test("a failed starter fetch leaves the draft intact and a retry can open the workspace", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Business name").fill("Private woodworking");
  await page.getByLabel("Business name").press("Enter");
  await expect(
    page.frameLocator("iframe").getByRole("heading", { name: "Private woodworking" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 660 });
  await page.route("**/starter.json", (route) => route.abort(), { times: 1 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Couldn’t reach the starter" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Get the original task board" })).toHaveAttribute(
    "href",
    "/starter.html",
  );
  await report(page, "package", "fail", "network");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.frameLocator("iframe").getByRole("heading", { name: "Private woodworking" }),
  ).toBeVisible();
});
test("keep an unavailable response private and reject a same-length edited starter before running it", async ({
  page,
}) => {
  let first = true;
  await page.route("**/starter.json", async (route) => {
    if (first) {
      first = false;
      return route.fulfill({ status: 503, body: "private server reason" });
    }
    const res = await route.fetch();
    const data = await res.text();
    const next = data.replace("Contoso", "Private");
    expect(next).not.toEqual(data);
    return route.fulfill({ response: res, body: next });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Starter download unavailable" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("private server reason");
  await report(page, "package", "fail", "unavailable");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Couldn’t verify the starter" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Private");
  await expect(page.getByRole("link", { name: "Get the original task board" })).toHaveCount(0);
  await report(page, "package", "fail", "integrity");
  await page.unroute("**/starter.json");
  await page.getByRole("button", { name: "Reload workspace" }).click();
  await expect(page.locator("footer")).toContainText("Running on sample data");
});
test("an unresponsive download is bounded even before a preview appears", async ({ page }) => {
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    const stub: typeof window.fetch = (url, opts) =>
      url === "/starter.json"
        ? new Promise<Response>((_resolve, reject) => {
            const signal = opts?.signal;
            if (!(signal instanceof AbortSignal)) {
              reject(Error("No deadline"));
              return;
            }
            signal.addEventListener("abort", () => reject(signal.reason));
          })
        : fetch(url, opts);
    Object.defineProperty(window, "fetch", { value: stub });
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => timeout(ms === 30000 ? 30 : ms);
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "The starter took too long" })).toBeVisible();
  await report(page, "package", "fail", "timeout");
});
test("startup diagnostics distinguish an older workspace and a paused brief", async ({ page }) => {
  let paused = false;
  await page.route("**/controls.json", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    if (paused) data.paused = ["launch"];
    else data.build = "old";
    return route.fulfill({ response, json: data });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Workspace temporarily unavailable" })).toBeVisible();
  await report(page, "open", "blocked", "stale");
  await page.goto("/?intent=brief&template=crm-lite");
  await expect(page.getByRole("heading", { name: "Brief workspace temporarily unavailable" })).toBeVisible();
  await report(page, "ideaOpen", "blocked", "stale");
  paused = true;
  await page.reload();
  const doc = await report(page, "ideaOpen", "blocked", "policy");
  expect(doc.profile).toEqual("project-brief");
});
