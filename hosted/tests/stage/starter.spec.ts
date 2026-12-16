import { test, expect } from "@playwright/test";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { unzipSync, strFromU8 } from "fflate";
import { starter } from "../../scripts/starter.ts";
import { staticSite } from "./site.ts";

const root = resolve(".cache/host");
const web = "https://studio.example.org";
const preview = "https://preview.example.net";
test.use({ javaScriptEnabled: false, viewport: { width: 360, height: 740 } });
test("link to an exact staged ZIP without JavaScript, project or provider requests", async ({
  context,
  page,
}) => {
  const failures: string[] = [];
  const requests: string[] = [];
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const reject = (reason: string) => {
      failures.push(reason);
      return route.abort();
    };
    const headers = await req.allHeaders();
    if (
      url.origin !== web ||
      req.method() !== "GET" ||
      headers.authorization ||
      headers.cookie ||
      headers.referer
    )
      return reject("Unexpected request");
    requests.push(url.pathname);
    return staticSite(route, root, web, preview, reject);
  });
  await page.goto(web + "/?draft=12345678-2222-4222-8222-222222222222");
  await page.getByRole("link", { name: "Get the original task board" }).click();
  await expect(page).toHaveURL(web + "/starter.html");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Team task board");
  await expect(page.getByText(/without your browser edits/)).toBeVisible();
  expect(await page.locator("script,iframe,form").count()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  const link = page.getByRole("link", { name: /Download starter ZIP/ });
  const path = await link.getAttribute("href");
  expect(path).toMatch(/^\/task-board-[a-f0-9]{64}\.zip$/);
  expect(requests).not.toContain(path);
  // A native download can bypass request interception in Chromium and WebKit.
  // Inspect the staged asset here. Test actual transfers only over loopback.
  await expect(link).toHaveAttribute("download", "task-board.zip");
  const data = readFileSync(resolve(root, "web", path!.slice(1)));
  const digest = createHash("sha256").update(data).digest("hex");
  expect(path).toBe("/task-board-" + digest + ".zip");
  await expect(page.locator("code[data-digest]")).toHaveText(digest);
  const files = Object.fromEntries(
    Object.entries(unzipSync(data)).map(([name, bytes]) => [name, strFromU8(bytes)]),
  );
  const expected = starter();
  expect(Object.keys(files).sort()).toEqual(Object.keys(expected).sort());
  for (const path of Object.keys(expected)) expect(files[path] === expected[path], path).toBe(true);
  expect(files[".azuresql/receipt.json"]).toBeUndefined();
  expect(
    requests.filter((p) => !["/", "/app.css", "/starter.html", "/starter.css", path].includes(p)),
  ).toEqual([]);
  expect(failures).toEqual([]);
});
