// Measure the actual isolated workspace and use its local diagnostic clock.
// Run without other test suites competing for the same CPU or development ports.
import { chromium, type Page } from "@playwright/test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isMetric } from "../packages/checks/events.ts";
import { testHosts } from "./test-hosts.ts";

const sites = testHosts();
const { workspace } = sites;
const count = Number(process.argv[2] || 20);
assert.ok(Number.isInteger(count) && count >= 1 && count <= 100, "Use 1 to 100 samples");
const browser = await chromium.launch();
async function timings(page: Page) {
  await page.getByRole("button", { name: "Diagnostics", exact: true }).click();
  const report = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download diagnostics", exact: true }).click();
  const file = await report;
  const { events } = JSON.parse(readFileSync(await file.path(), "utf8"));
  await file.delete();
  return (action: string) => {
    const { elapsedMs, ...item } = events.find((e: { action: string }) => e.action === action);
    assert.ok(isMetric(item));
    return item.durationMs;
  };
}
const points = {
  firstPreviewMs: [] as number[],
  editMs: [] as number[],
  reloadMs: [] as number[],
  initialBytes: [] as number[],
};
try {
  for (let i = 0; i < count; i++) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
    const requests: string[] = [];
    const unexpected: string[] = [];
    const lengths: Promise<number>[] = [];
    page.on("response", (r) => {
      if (!r.url().startsWith("http")) return;
      const u = new URL(r.url());
      if (!sites.includes(r.url()) || r.request().method() !== "GET")
        unexpected.push("unexpected destination");
      requests.push(u.pathname);
      lengths.push(r.body().then((b) => b.length));
    });
    await page.goto(workspace);
    const frame = page.frameLocator('iframe[title="Sample app"]');
    await frame.getByText("Sketch the launch page").waitFor();
    await page.locator("footer").getByText("Running on sample data", { exact: false }).waitFor();
    const bytes = (await Promise.all(lengths)).reduce((a, b) => a + b, 0);
    points.initialBytes.push(bytes);
    const field = page.getByLabel("Business name");
    await field.fill("Performance sample");
    await field.press("Enter");
    await frame.getByRole("heading", { name: "Performance sample" }).waitFor();
    await page.locator("footer").getByText("Running on sample data", { exact: false }).waitFor();
    const t = await timings(page);
    points.firstPreviewMs.push(t("previewReady"));
    // Validate the independent marker against the first-edit milestones.
    // Later edits have no navigation-relative pair.
    const edit = t("editPreview");
    assert.ok(edit >= 160 && edit <= t("firstEditReady") - t("firstEdit") + 2);
    points.editMs.push(edit);
    await page.reload();
    await frame.getByRole("heading", { name: "Performance sample" }).waitFor();
    await page.locator("footer").getByText("Running on sample data", { exact: false }).waitFor();
    points.reloadMs.push((await timings(page))("previewReady"));
    await page.close();
    assert.deepEqual(unexpected, []);
    assert.ok(!requests.includes("/workers/format.js"), "The formatter loaded before a formatting request");
    assert.ok(!requests.includes("/esbuild.wasm"), "The visual path loaded the source compiler");
  }
  console.log(
    "Chromium",
    browser.version(),
    "·",
    count,
    "fresh profiles and reloads on loopback. Uncompressed response bodies.",
  );
  for (const [label, values] of Object.entries(points)) {
    values.sort((a, b) => a - b);
    const p = (n: number) => values[Math.ceil(n * count) - 1];
    console.log(label, { p50: p(0.5), p95: p(0.95), max: p(1) });
  }
} finally {
  await browser.close();
}
