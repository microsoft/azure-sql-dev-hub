import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import type { Control } from "../../packages/checks/controls.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function launch(page: Page) {
  const state: { paused: Control[]; fault?: "stale" | "offline" } = { paused: [] };
  await page.route("**/controls.json", async (route) => {
    if (state.fault === "offline") return route.abort();
    const response = await route.fetch();
    const data = await response.json();
    if (state.fault === "stale") data.build = "obsolete";
    data.paused = state.paused;
    await route.fulfill({ response, json: data });
  });
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  return state;
}
test("an open tab rechecks pauses before save and verification and can still inspect the private source", async ({
  page,
}) => {
  const gate = await launch(page);
  await button(page, "Publish").click();
  gate.paused = ["github"];
  await button(page, "Connect demo account").click();
  await expect(page.getByRole("alert")).toContainText("paused");
  gate.paused = ["save"];
  await button(page, "Connect demo account").click();
  await button(page, "Save to GitHub only").click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("alert")).toContainText("paused");
  await expect(button(page, "Resume save")).toHaveCount(0);
  gate.paused = [];
  gate.fault = "offline";
  await button(page, "Save to GitHub only").click();
  await expect(panel.getByRole("alert")).toContainText("Check your connection");
  gate.fault = "stale";
  await button(page, "Save to GitHub only").click();
  await expect(panel.getByRole("alert")).toContainText("version has changed");
  gate.fault = undefined;
  gate.paused = ["verify"];
  await page.getByLabel("Run verification after saving").check();
  await page.getByLabel(/Simulate accepting/).check();
  await button(page, "Save and verify").click();
  await expect(panel).toContainText("Simulated private save");
  await expect(panel.getByRole("alert")).toContainText("paused");
  await expect(panel).not.toContainText("Run 1001");
  gate.paused = ["package"];
  await button(page, "Compare with GitHub").click();
  await expect(panel).toContainText("0 local edits · 0 remote edits");
  await button(page, "Cancel").click();
  gate.paused = [];
  await page.getByLabel(/Simulate accepting/).check();
  await button(page, "Simulate verification").click();
  await expect(panel).toContainText("Run 1001");
  await expect(panel).toContainText("Simulated Actions · Checks passed");
});
test("withdrawn package suppresses preview, permits an edit-only download and leaves the draft intact", async ({
  page,
  baseURL,
}) => {
  const gate = await launch(page);
  const name = page.getByLabel("Business name");
  await name.fill("Recovered local edit");
  await name.press("Enter");
  await expect(page.locator(".save-status")).toContainText("Saved in this browser");
  const onLoad: string[] = [];
  page.on("request", (request) => onLoad.push(request.url()));
  gate.paused = ["package"];
  await page.reload();
  await expect(page.getByRole("heading")).toContainText("temporarily unavailable");
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(
    onLoad.some(
      (url) => new URL(url).origin !== baseURL || url.includes("compile.js") || url.includes("/api/"),
    ),
  ).toBe(false);
  const download = page.waitForEvent("download");
  await button(page, "Download editable files only").click();
  const zip = unzipSync(readFileSync(await (await download).path()));
  expect(strFromU8(zip["model/app.json"])).toContain("Recovered local edit");
  expect(Object.keys(zip).every((name) => !/^(\.github|\.azuresql|scripts|db)\//.test(name))).toBe(true);
  gate.paused = [];
  await button(page, "Reload workspace").click();
  await expect(page.getByLabel("Business name")).toHaveValue("Recovered local edit");
});
