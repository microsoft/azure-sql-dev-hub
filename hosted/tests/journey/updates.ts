import assert from "node:assert/strict";
import { test, expect, type Browser } from "@playwright/test";
import { owner, withLocalSql } from "../../templates/task-board/react-dab/scripts/local-sql.ts";
import { withDab } from "../../templates/task-board/react-dab/scripts/local-dab.ts";
import { migrate } from "../../templates/task-board/react-dab/scripts/migrate.ts";
import { temp } from "../temp.ts";
import { pages } from "../sql/pages.ts";
import { join } from "node:path";
import { build, verifyRelease } from "./runtime.ts";
import type { CheckedExport } from "./saved.ts";

const firstReference = "Café 🌿";
const renewed = "2032-02-29";
const restoredReference = "Edited in the earlier app";

export async function exerciseChanges(
  browser: Browser,
  first: CheckedExport,
  second: CheckedExport,
  business: string,
  task: string,
) {
  const dir = temp();
  try {
    const original = await test.step("Build the first verified ZIP", async () =>
      build(join(dir.root, "original"), first.runtime, first.saved.head));
    const next = await test.step("Build the second verified ZIP independently", async () =>
      build(join(dir.root, "next"), second.runtime, second.saved.head));
    await withLocalSql(async (db, login) => {
      async function migrateOnce(revision: CheckedExport, count: number) {
        const trusted = revision.bundle.trusted;
        assert.equal(await migrate(db, owner, trusted), count);
        assert.equal(await migrate(db, owner, trusted), 0);
        await db.request().batch(trusted["db/grants.sql"]);
      }
      async function row(migrated: boolean) {
        const sql = migrated
          ? "SELECT version,customerReference,CONVERT(char(10),renewalDate,23) AS renewalDate FROM dbo.Tasks WHERE id=1"
          : "SELECT version,customerReference FROM dbo.Tasks WHERE id=1";
        return (await db.request().query(sql)).recordset[0];
      }
      const history = async () => [
        ...(await db.request().query("SELECT path,digest FROM app.Migrations ORDER BY path")).recordset,
      ];
      async function checkApp(which: "original" | "next" | "restored" | "reopen") {
        const newer = which === "next" || which === "reopen";
        const revision = newer ? second : first;
        const { output, dist } = newer ? next : original;
        await withDab(login, output, async (origin, headers) => {
          const app = await pages(browser, dist, origin, headers());
          const { board } = app;
          try {
            await verifyRelease(app, origin, revision.receipt.sha, business);
            await board.goto(origin + "/");
            await expect(board.getByRole("heading", { name: business })).toBeVisible();
            await expect(board.locator("html")).toHaveAttribute("data-theme", newer ? "forest" : "ocean");
            await board.getByText(task, { exact: true }).click();
            const reference = board.getByLabel("Customer reference", { exact: true });
            const renewal = board.getByLabel("Renewal date", { exact: true });
            await expect(reference).toHaveValue(
              which === "original" ? "" : which === "reopen" ? restoredReference : firstReference,
            );
            if (newer) await expect(renewal).toHaveValue(which === "reopen" ? renewed : "");
            else await expect(renewal).toHaveCount(0);
            if (which !== "reopen") {
              if (which === "next") await renewal.fill(renewed);
              else await reference.fill(which === "original" ? firstReference : restoredReference);
              await board.getByRole("button", { name: "Save task" }).click();
              await expect(board.getByText("Task saved.", { exact: true })).toBeVisible();
              assert.equal(app.writes, 3);
              await board.reload();
              await board.getByText(task, { exact: true }).click();
              await expect(reference).toHaveValue(which === "restored" ? restoredReference : firstReference);
              if (newer) await expect(renewal).toHaveValue(renewed);
            }
            assert.equal(app.errors, 0);
            assert.equal(
              (await db.request().query("SELECT COUNT(*) AS n FROM dbo.Tasks")).recordset[0].n,
              30,
            );
          } finally {
            await board.context().close();
          }
        });
      }
      await test.step("Create the database, check for synthetic edits and save a value through DAB", async () => {
        await migrateOnce(first, 2);
        assert.deepEqual(await row(false), { version: 1, customerReference: null });
        await checkApp("original");
        assert.deepEqual(await row(false), { version: 2, customerReference: firstReference });
      });
      const initial = await history();
      assert.equal(initial.length, 2);
      await test.step("Apply only the new migration and set a leap day through the updated UI", async () => {
        await migrateOnce(second, 1);
        assert.deepEqual(await row(true), {
          version: 2,
          customerReference: firstReference,
          renewalDate: null,
        });
        await checkApp("next");
        assert.deepEqual(await row(true), {
          version: 3,
          customerReference: firstReference,
          renewalDate: renewed,
        });
      });
      const current = await history();
      assert.equal(current.length, 3);
      assert.deepEqual(current.slice(0, 2), initial);
      const after = { version: 4, customerReference: restoredReference, renewalDate: renewed };
      await test.step("Restart the original app and DAB package against the updated schema and edit the same row", async () => {
        // Restoring an app version never replays its older migrations or grants.
        await checkApp("restored");
        assert.deepEqual(await row(true), after);
        assert.deepEqual(await history(), current);
      });
      await test.step("Reopen the newer app and read both edits after rollback", async () => {
        await checkApp("reopen");
        assert.deepEqual(await row(true), after);
        assert.deepEqual(await history(), current);
      });
    });
  } finally {
    dir.dispose();
  }
}
