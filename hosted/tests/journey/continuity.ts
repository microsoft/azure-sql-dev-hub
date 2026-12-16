import assert from "node:assert/strict";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { withDab } from "../../templates/task-board/react-dab/scripts/local-dab.ts";
import { owner, withLocalSql } from "../../templates/task-board/react-dab/scripts/local-sql.ts";
import { migrate } from "../../templates/task-board/react-dab/scripts/migrate.ts";
import { pages } from "../sql/pages.ts";
import { temp } from "../temp.ts";
import { build, verifyRelease } from "./runtime.ts";
import type { CheckedExport } from "./saved.ts";

const original = "Cedar sample delivery";
const updated = "Cedar sample delivery · confirmed";
const dueDate = "2027-03-18";

// The second version changes only the UI. Neither updating nor rolling back
// should need a migration, reseed or new grant to view the same persisted row.
export async function checkContinuity(
  browser: Browser,
  first: CheckedExport,
  second: CheckedExport,
  business: string,
) {
  const dir = temp();
  try {
    const before = await test.step("Build the original release", async () =>
      build(join(dir.root, "before"), first.runtime, first.receipt.sha));
    const after = await test.step("Build the verified agent update", async () =>
      build(join(dir.root, "after"), second.runtime, second.receipt.sha));
    await withLocalSql(async (db, login) => {
      const trusted = first.bundle.trusted;
      assert.equal(await migrate(db, owner, trusted), 1);
      await db.request().batch(trusted["db/grants.sql"]);
      const history = async () => [
        ...(await db.request().query("SELECT path,digest FROM app.Migrations ORDER BY path")).recordset,
      ];
      const initial = await history();
      assert.equal(initial.length, 1);
      const count = async () =>
        (await db.request().query("SELECT COUNT(*) AS n FROM dbo.Tasks")).recordset[0].n;
      const row = async () => {
        const data = await db
          .request()
          .input("original", original)
          .input("updated", updated)
          .query(
            "SELECT id, title, version, CONVERT(char(10),dueDate,23) AS dueDate FROM dbo.Tasks WHERE title IN (@original, @updated)",
          );
        return [...data.recordset];
      };
      async function visit(current: boolean, action: (board: Page) => Promise<void>) {
        const { output, dist } = current ? after : before;
        const sha = (current ? second : first).receipt.sha;
        await withDab(login, output, async (origin, headers) => {
          const app = await pages(browser, dist, origin, headers());
          const { board } = app;
          try {
            await verifyRelease(app, origin, sha, business);
            await board.clock.setFixedTime(new Date("2027-03-15T12:00:00Z"));
            await board.goto(origin + "/");
            await expect(board.getByRole("heading", { name: business })).toBeVisible();
            const soon = board.getByRole("button", { name: "Due soon", exact: true });
            if (current) await soon.click();
            else await expect(soon).toHaveCount(0);
            await action(board);
            assert.equal(app.writes, 3);
            assert.equal(app.errors, 0);
          } finally {
            await board.context().close();
          }
        });
        assert.deepEqual(await history(), initial);
      }
      assert.equal(await count(), 30);
      assert.deepEqual(await row(), []);
      await test.step("Create a task through the original app and read it in SQL", async () => {
        await visit(false, async (board) => {
          await board.getByRole("button", { name: /New task/ }).click();
          await board.getByLabel("Title", { exact: true }).fill(original);
          await board.getByLabel("Due date", { exact: true }).fill(dueDate);
          await board.getByRole("button", { name: "Save task", exact: true }).click();
          await expect(board.getByText(original, { exact: true })).toBeVisible();
          await board.reload();
          await expect(board.getByText(original, { exact: true })).toBeVisible();
        });
        assert.equal(await count(), 31);
      });
      const created = await row();
      const id = created[0]?.id;
      assert(Number.isSafeInteger(id) && id > 0);
      assert.deepEqual(created, [{ id, title: original, version: 1, dueDate }]);
      await test.step("Read and edit the same task from Due soon without running SQL setup again", async () => {
        await visit(true, async (board) => {
          const soon = board.locator(".list");
          await soon.getByText(original, { exact: true }).click();
          await expect(board.getByLabel("Due date", { exact: true })).toHaveValue(dueDate);
          await board.getByLabel("Title", { exact: true }).fill(updated);
          await board.getByRole("button", { name: "Save task", exact: true }).click();
          await expect(soon.getByText(updated, { exact: true })).toBeVisible();
          await expect(soon.getByText(original, { exact: true })).toHaveCount(0);
        });
        assert.equal(await count(), 31);
        assert.deepEqual(await row(), [{ id, title: updated, version: 2, dueDate }]);
      });
      await test.step("Open the changed task in the restored release and remove it", async () => {
        await visit(false, async (board) => {
          await board.getByText(updated, { exact: true }).click();
          await expect(board.getByLabel("Due date", { exact: true })).toHaveValue(dueDate);
          await board.getByRole("button", { name: "Delete", exact: true }).click();
          await board.getByRole("button", { name: "Confirm delete", exact: true }).click();
          await expect(board.getByText("Task deleted.", { exact: true })).toBeVisible();
          await board.reload();
          await expect(board.getByText("Sketch the launch page", { exact: true })).toBeVisible();
          await expect(board.getByText(updated, { exact: true })).toHaveCount(0);
        });
        assert.equal(await count(), 30);
        assert.deepEqual(await row(), []);
      });
    });
  } finally {
    dir.dispose();
  }
}
