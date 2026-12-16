import { test } from "node:test";
import type { Table } from "../../packages/preview-data/columns.ts";
import { formatRead, type ReadPlan } from "../../packages/preview-data/reads.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { owner, withLocalSql } from "../../templates/task-board/react-dab/scripts/local-sql.ts";
import { withDab } from "../../templates/task-board/react-dab/scripts/local-dab.ts";
import { migrate } from "../../templates/task-board/react-dab/scripts/migrate.ts";
import { starter, template } from "../../scripts/starter.ts";
import { compile, getModel, type Field } from "../../packages/compiler/model.ts";
import { request } from "../../packages/preview-data/index.ts";

const fields: Field[] = [
  { id: "customerRef", label: "Customer reference", kind: "shortText", card: true },
  { id: "renewal", label: "Renewal", kind: "date", card: true },
  { id: "score", label: "Score", kind: "integer", card: true },
  { id: "approved", label: "Approved", kind: "boolean", card: true },
  { id: "estimate", label: "Estimate", kind: "decimal", card: true },
];
const base = starter();
const model = { ...getModel(base), fields };
const files = compile(base, model);

test(
  "the API panel matches all pages of supported DAB reads on SQL Server",
  { timeout: 240000 },
  async () => {
    await withLocalSql(async (db, login) => {
      assert.equal(await migrate(db, owner, files), 6);
      await db.request().batch(files["db/grants.sql"]);
      await withDab(login, join(template, ".artifacts/dab"), async (origin, headers) => {
        assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
        async function check(table: Table, query: ReadPlan | string, expected = 200) {
          const path = typeof query === "string" ? "/api/" + table + "?" + query : formatRead(table, query);
          let next = new URL(path, origin);
          let read = 0;
          for (let page = 1; page <= 31; page++) {
            // Never forward synthetic credentials to another path, origin or redirect.
            assert.equal(next.origin, origin);
            assert.equal(next.pathname, "/api/" + table);
            assert(!next.hash && !next.username && !next.password);
            const response = await fetch(next, {
              headers: headers(),
              redirect: "error",
              signal: AbortSignal.timeout(10000),
            });
            const local = request(files, model, table, path, "Success", page);
            const remote = await response.json();
            assert.equal(response.status, expected, path);
            assert.equal(local.status, expected, path);
            if (expected !== 200) {
              assert.ok(remote.error && "error" in local.body);
              return;
            }
            assert.ok(local.page && "value" in local.body, path);
            assert.equal(local.page.number, page);
            assert.deepEqual(remote.value, local.body.value, path + " page " + page);
            read += remote.value.length;
            assert.equal(read, local.page.to);
            assert.equal(!!remote.nextLink, page < local.page.pages, path);
            if (!remote.nextLink) {
              assert.equal(read, local.page.total);
              return;
            }
            next = new URL(remote.nextLink, origin);
          }
          assert.fail("Too many pages in a thirty-row fixture");
        }
        for (const table of ["members", "projects", "tasks"] as const) {
          await check(table, {});
          await check(table, { fields: ["id"], first: 3, sort: { key: "id", desc: true } });
        }
        for (const query of [
          "$filter=status eq 'doing'&$first=2",
          "$filter=status eq 'DOING'&$orderby=priority desc&$select=title&$first=1",
          "$filter=projectId eq 1&$select=id&$orderby=id desc&$first=2",
          "$filter=dueDate eq '2027-03-15'",
          "$filter=memberId eq null&$first=1",
          "$filter=dueDate eq null&$select=id,title&$first=2",
          "$filter=approved eq null&$select=id,approved&$first=5",
          "$filter=approved eq false",
          "$filter=score eq -1",
          "$filter=estimate eq null&$select=estimate,id&$first=7",
          "$filter=estimate eq '-9999999999999999.99'&$select=estimate",
          "$filter=title eq 'Sketch the launch page   '",
          "$select=id,customerRef,renewal&$first=3",
          "$select=dueDate&$first=010",
          "$orderby=dueDate desc",
        ])
          await check("tasks", query);
        for (const key of ["id", "title", "status", "priority", "projectId", "version"])
          for (const desc of [true, false])
            await check("tasks", {
              sort: { key, desc },
              fields: ["id", "title", "memberId", "dueDate", "approved"],
              first: 4,
            });
        await check("tasks", { filter: { key: "title", value: "Check the 50% offer" } });
        await check("tasks", { filter: { key: "title", value: "Kay's A+B & C?" } });
        await check("members", { fields: ["name"], sort: { key: "name", desc: false }, first: 2 });
        await check("projects", { fields: ["id", "name"], sort: { key: "name", desc: true }, first: 1 });
        for (const bad of [
          "$first=1.0",
          "$first=1e1",
          "$first=0x10",
          "$first=0",
          "$filter=id eq '1'",
          "$filter=approved eq 0",
          "$filter=status eq 1",
          "$filter=title eq true",
          "$filter=dueDate eq 2027-03-15",
          "$select=unknown",
          "$orderby=unknown",
        ])
          await check("tasks", bad, 400);
      });
    });
  },
);
