import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { test, expect, type Browser } from "@playwright/test";
import type { Files } from "../../packages/contracts/index.ts";
import { owner, withLocalSql } from "../../templates/task-board/react-dab/scripts/local-sql.ts";
import { withDab } from "../../templates/task-board/react-dab/scripts/local-dab.ts";
import { migrate } from "../../templates/task-board/react-dab/scripts/migrate.ts";
import { pages, type Probe } from "../sql/pages.ts";
import { temp } from "../temp.ts";

// Call only after comparing every path and byte with the reviewed fixture.
// Use a fresh directory outside the checkout to avoid workspace dependencies.
export function build(root: string, runtime: Files, sha: string) {
  assert.match(sha, /^[0-9a-f]{40}$/);
  for (const [name, content] of Object.entries(runtime)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { flag: "wx" });
  }
  const npm = process.env.npm_execpath;
  assert(npm, "Start with npm run test:browser or the local validation command.");
  const dab = join(root, "dab");
  const output = join(root, "service");
  const cwd = join(dab, "ui");
  const options = {
    cwd,
    windowsHide: true,
    timeout: 180000,
    stdio: "inherit",
    env: { ...process.env, VITE_BOARD_RELEASE: sha, DOTNET_CLI_TELEMETRY_OPTOUT: "1" },
  } as const;
  execFileSync(process.execPath, [npm, "ci", "--no-audit", "--no-fund"], options);
  execFileSync(process.execPath, [npm, "run", "build"], options);
  execFileSync(
    "dotnet",
    ["msbuild", "DabBackend.csproj", "-target:PackageDab", "-property:DabOutput=" + output],
    { ...options, cwd: dab },
  );
  return { dist: join(cwd, "dist"), output };
}

export async function verifyRelease(app: Probe, origin: string, sha: string, business: string) {
  const { verify } = app;
  await verify.goto(origin + "/verify/");
  await expect(verify.getByText(business, { exact: true })).toBeVisible();
  await expect(verify.locator(".eyebrow code")).toHaveText(sha);
  assert.equal(app.reads + app.writes, 0);
  await verify.getByRole("button", { name: "Run the check" }).click();
  await expect(verify.getByText(/Confirmed in the app/)).toBeVisible();
  await expect(verify.getByText("Passed", { exact: true })).toHaveCount(4);
  assert.equal(app.writes, 2);
}

export async function exercise(
  browser: Browser,
  runtime: Files,
  trusted: Files,
  sha: string,
  business: string,
) {
  const dir = temp();
  try {
    const { dist, output } =
      await test.step("Build the actual verified archive with Node and .NET", async () =>
        build(dir.root, runtime, sha));
    await withLocalSql(async (db, login) => {
      await test.step("Apply the regenerated schema twice. Confirm the second pass does no migration work.", async () => {
        assert.equal(await migrate(db, owner, trusted), 2);
        assert.equal(await migrate(db, owner, trusted), 0);
        await db.request().batch(trusted["db/grants.sql"]);
      });
      await withDab(login, output, async (origin, headers) => {
        const app = await pages(browser, dist, origin, headers());
        const { board } = app;
        const item = "Field recorder";
        const button = (name: string) => board.getByRole("button", { name, exact: true });
        const savedLoans = async () =>
          (
            await db
              .request()
              .query(
                "SELECT equipment, status, memberId, version FROM dbo.Tasks WHERE equipment IS NOT NULL ORDER BY id",
              )
          ).recordset;
        const rows = async () =>
          Number((await db.request().query("SELECT COUNT(*) AS n FROM dbo.Tasks")).recordset[0].n);
        try {
          await test.step("Check the release ID in the app and run the signed-in owner check on local DAB", async () => {
            assert.equal(await rows(), 30);
            await verifyRelease(app, origin, sha, business);
            assert.equal(await rows(), 30);
          });
          await test.step("Check out through the published UI, read SQL directly and reload", async () => {
            await board.goto(origin + "/");
            await expect(board.getByRole("heading", { name: business })).toBeVisible();
            await button("Loans").click();
            await button("Check out").click();
            await expect(button("Fill sample loan")).toHaveCount(0);
            await board.getByLabel("Equipment", { exact: true }).fill(item);
            await board.getByLabel("Borrower").selectOption("1");
            await board.getByLabel("Due date").fill("2020-03-14");
            await button("Save loan").click();
            await expect(board.getByText("Overdue · 1", { exact: true })).toBeVisible();
            assert.deepEqual(
              [...(await savedLoans())],
              [{ equipment: item, status: "doing", memberId: 1, version: 1 }],
            );
            assert.equal(await rows(), 31);
            await board.reload();
            await button("Loans").click();
            await expect(board.getByText(item, { exact: true })).toBeVisible();
          });
          await test.step("Return the loan, check the SQL version and remove the test row", async () => {
            await button("Return " + item).click();
            await button("Mark returned").click();
            await expect(board.getByText("Equipment returned.", { exact: true })).toBeVisible();
            assert.deepEqual(
              [...(await savedLoans())],
              [{ equipment: item, status: "done", memberId: 1, version: 2 }],
            );
            await board.reload();
            await button("Loans").click();
            await button("Edit task for " + item).click();
            await button("Delete").click();
            await button("Confirm delete").click();
            await expect(board.getByText("Task deleted.", { exact: true })).toBeVisible();
            assert.equal((await savedLoans()).length, 0);
            assert.equal(await rows(), 30);
            assert.equal(app.writes, 5);
            assert.equal(app.errors, 0);
          });
        } finally {
          await board.context().close();
        }
      });
    });
  } finally {
    dir.dispose();
  }
}
