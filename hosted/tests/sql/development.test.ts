import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { template } from "../../scripts/starter.ts";

test("the reviewed checkout pairs one browser, uses the real SQL board and shuts down via the terminal", async () => {
  if (!process.env.npm_execpath)
    execFileSync(
      process.execPath,
      ["node_modules/vite/bin/vite.js", "build", "--mode", "local-sql", "--outDir", ".local-sql"],
      { cwd: join(template, "dab/ui") },
    );
  const env = { ...process.env, CODESPACES: "false" };
  const command = process.env.npm_execpath
    ? [process.env.npm_execpath, "run", "dev:sql", "--", "--automatic-port"]
    : ["scripts/dev.ts", "--automatic-port"];
  const dev = spawn(process.execPath, command, {
    cwd: template,
    env,
    windowsHide: true,
  });
  const closed = once(dev, "close");
  let status = "";
  const watch = (data: Buffer) => {
    status = (status + data.toString()).slice(-1024);
  };
  dev.stdout.on("data", watch);
  dev.stderr.on("data", watch);
  async function message(expression: RegExp, seconds = 30) {
    for (let i = 0; i < seconds * 10; i++) {
      const found = status.match(expression);
      if (found) return found;
      if (dev.exitCode !== null) break;
      await wait(100);
    }
    throw Error("Missing development message " + expression + ". " + status);
  }
  let origin = "";
  try {
    await message(/Type yes to continue/, 180);
    dev.stdin.write("yes\n");
    origin = (await message(/Open (http:\/\/127\.0\.0\.1:\d+)\//, 210))[1];
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(12000);
      const offsite: string[] = [];
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.name));
      await page.route("**/*", async (route) => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        offsite.push(route.request().method());
        return route.abort();
      });
      await page.goto(origin + "/");
      const code = await page.locator("code").innerText();
      assert.match(code, /^[A-F0-9]{10}$/);
      assert.equal((await page.request.get(origin + "/api/tasks")).status(), 401);
      dev.stdin.write("invalid\n");
      await message(/Check the code/);
      dev.stdin.write(code + "\n");
      await message(/Browser approved/);
      await page.getByRole("link", { name: "Continue" }).click();
      await page.getByText(/Simulated owner/).waitFor();
      assert.equal((await fetch(origin + "/api/tasks")).status, 401);
      await page.getByRole("button", { name: /New task/ }).click();
      const task = "Saved into development SQL";
      await page.getByLabel("Title", { exact: true }).fill(task);
      await page.getByRole("button", { name: "Save task" }).click();
      await page.getByText(task, { exact: true }).waitFor();
      const activity = async () => {
        await page.getByText("App diagnostics", { exact: true }).click();
        const done = page.waitForEvent("download");
        await page.getByRole("link", { name: "Download diagnostics" }).click();
        const file = await readFile(await (await done).path(), "utf8");
        assert.ok(!file.includes(code) && !file.includes(task) && !file.includes(origin));
        const data = JSON.parse(file);
        assert.equal(data.environment, "local-sql");
        assert.equal(data.screen, "board");
        return data.events.map((event: { result: string }) => event.result);
      };
      assert.deepEqual(await activity(), ["loaded", "applied", "loaded"]);
      await page.reload();
      await page.getByText(task, { exact: true }).waitFor();
      assert.deepEqual(await activity(), ["loaded"]);
      const data = await page.request.get(origin + "/api/tasks");
      assert.equal(data.status(), 200);
      assert.ok((await data.json()).value.some((row: { title: string }) => row.title === task));
      await page.goto(origin + "/verify/");
      await page.getByRole("button", { name: "Run the check" }).click();
      await page.getByText(/Local SQL Server check passed/).waitFor();
      assert.equal(await page.getByText("Passed", { exact: true }).count(), 4);
      assert.deepEqual(errors, []);
      assert.deepEqual(offsite, []);
    } finally {
      await browser.close();
    }
  } finally {
    if (dev.exitCode === null) dev.stdin.end("stop\n");
    const [code] = await closed;
    assert.equal(code, 0, status);
    assert.match(status, /Development session ended/);
  }
  await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(3000) }));
  const engine = process.env.BOARD_CONTAINER_ENGINE === "podman" ? "podman" : "docker";
  const name = status.match(/stop (board-test-[0-9a-f-]{36})/)?.[1];
  assert.ok(name);
  assert.equal(
    execFileSync(engine, ["ps", "-a", "--filter", "name=" + name, "--format", "{{.Names}}"], {
      encoding: "utf8",
    }).trim(),
    "",
  );
});
