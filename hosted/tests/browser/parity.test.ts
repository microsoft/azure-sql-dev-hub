import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { starter, template } from "../../scripts/starter.ts";
import { precompile } from "../../scripts/precompile.ts";
import { substitute } from "../../packages/compiler/prebuilt.ts";
import { options } from "../../packages/compiler/bundle.ts";

test("the workspace compiler and Vite fixture build render the same board and handle real changes", async () => {
  const dir = resolve(".cache/parity");
  mkdirSync(dir, { recursive: true });
  const files = starter();
  const preview = await build(options(files));
  const baked = await substitute(files, await precompile(files));
  assert.ok(baked);
  const vendor = await build({
    entryPoints: ["apps/preview/runtime.ts"],
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const source: Record<string, string> = {
    "/preview":
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/preview.css"></head><body><div id="root"></div><script src="/runtime.js"></script><script src="/preview.js"></script></body></html>',
    "/runtime.js": vendor.outputFiles[0].text,
    "/preview.js": preview.outputFiles.find((f) => f.path.endsWith(".js"))!.text,
    "/preview.css": preview.outputFiles.find((f) => f.path.endsWith(".css"))!.text,
  };
  execFileSync(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "build", "--mode", "fixture", "--outDir", dir],
    { cwd: join(template, "dab/ui") },
  );
  source["/prebuilt"] = source["/preview"].replaceAll("preview.", "prebuilt.");
  source["/prebuilt.js"] = baked.js;
  source["/prebuilt.css"] = baked.css;
  const server = createServer((req, res) => {
    const path = req.url || "/";
    const content =
      source[path] ??
      (path === "/"
        ? readFileSync(join(dir, "index.html"))
        : /^\/assets\/[\w.-]+\.(js|css)$/.test(path)
          ? readFileSync(join(dir, path))
          : undefined);
    if (!content) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader(
      "Content-Type",
      path.endsWith(".js")
        ? "text/javascript"
        : path.endsWith(".css")
          ? "text/css"
          : "text/html; charset=utf-8",
    );
    res.end(content);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 930, height: 690 },
      locale: "en-US",
      timezoneId: "UTC",
    });
    page.setDefaultTimeout(6000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date("2027-03-15T12:00:00Z"));
    const images: Buffer[] = [];
    for (const path of ["/", "/preview", "/prebuilt"]) {
      await page.goto(base + path);
      await page.getByText("Sketch the launch page").waitFor();
      images.push(
        await page.screenshot({ path: join(dir, path === "/" ? "vite.png" : path.slice(1) + ".png") }),
      );
      assert.equal(await page.locator(".task").count(), 10);
      await page.getByRole("button", { name: "+ New task" }).click();
      await page.getByLabel("Title", { exact: true }).fill("Check from browser");
      await page.getByLabel("Title", { exact: true }).press("Enter");
      await page.getByText("Check from browser").click();
      await page.getByLabel("Stage").selectOption("doing");
      await page.getByRole("button", { name: "Save task" }).click();
      await page
        .locator("section")
        .filter({ has: page.getByText("In progress", { exact: false }) })
        .getByText("Check from browser")
        .waitFor();
      await page.getByRole("button", { name: "People" }).click();
      await page.getByText("Maya Chen").click();
      await page.getByText("Sketch the launch page").waitFor();
      await page.setViewportSize({ width: 390, height: 760 });
      await page.getByRole("button", { name: "Board", exact: true }).click();
      await page.getByRole("button", { name: /In progress/ }).click();
      assert.ok(
        await page
          .locator(".filters select")
          .evaluateAll((nodes) => nodes.every((n) => n.getBoundingClientRect().width >= 118)),
      );
      await page.getByRole("button", { name: "Clear filters" }).click();
      await page.screenshot({ path: join(dir, "phone.png") });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.setViewportSize({ width: 930, height: 690 });
    }
    assert.deepEqual(errors, []);
    assert.ok(
      images.every((image) => image.equals(images[0])),
      "Compare Vite, esbuild and prebuilt screenshots under .cache/parity",
    );
  } finally {
    await browser.close();
    server.close();
  }
});
