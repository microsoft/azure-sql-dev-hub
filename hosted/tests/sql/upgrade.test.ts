import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { join } from "node:path";
import { localExample } from "../../packages/compiler/examples.ts";
import { combine } from "../../packages/github/compare.ts";
import { compile, generate, apply, getModel, modelPath, type Field } from "../../packages/compiler/model.ts";
import { starter, template } from "../../scripts/starter.ts";
import {
  migrate,
  migrationFiles,
  grantRuntime,
} from "../../templates/task-board/react-dab/scripts/migrate.ts";
import {
  withLocalSql,
  owner,
  caller,
  asCaller,
} from "../../templates/task-board/react-dab/tests/sql/local.ts";
import { buildLoans, verifyPublished } from "./verify.ts";
import { testRuntime } from "../../templates/task-board/react-dab/tests/sql/runtime.ts";

test(
  "typed additive migrations preserve real edits, protected grants and read/write parity",
  { timeout: 300000 },
  async (t) => {
    await withLocalSql(async (db, login) => {
      const base = migrationFiles(template);
      await migrate(db, owner, base);
      await db.request().query("UPDATE dbo.Tasks SET title=N'Existing edit' WHERE id=1");
      const fields: Field[] = [
        { id: "customerRef", label: "Customer reference", kind: "shortText", card: true },
        { id: "renewal", label: "Renewal date", kind: "date", card: true },
        { id: "approved", label: "Approved", kind: "boolean", card: true },
        { id: "score", label: "Score", kind: "integer", card: true },
      ];
      const model = fields.reduce((m, field) => apply(m, { op: "addField", field }), getModel(starter()));
      const added = { ...base, ...generate(model) };
      assert.equal(await migrate(db, owner, added), 4);
      assert.equal(await migrate(db, owner, added), 0);
      await assert.rejects(migrate(db, owner, base), /missing/);
      await assert.rejects(grantRuntime(db, randomUUID(), base["db/grants.sql"]), /mismatch/);
      await db.request().batch(base["db/grants.sql"]);
      const first = (await asCaller(db).query(caller + "SELECT * FROM app.v_tasks WHERE id=1")).recordset[0];
      assert.equal(first.title, "Existing edit");
      for (const f of fields) assert.equal(first[f.id], null);
      const changes = { customerRef: "Café 🌲", renewal: "2027-03-31", approved: true, score: 12 };
      const write = async (patch: Record<string, unknown>) =>
        (
          await asCaller(db)
            .input("body", JSON.stringify({ ...first, ...changes, ...patch }))
            .query(
              caller + "DECLARE @rid uniqueidentifier=NEWID(); EXEC app.task_command @rid,'update',@body",
            )
        ).recordset[0].code;
      for (const patch of [
        { renewal: "2027-02-29" },
        { score: 12.5 },
        { approved: "true" },
        { customerRef: "x".repeat(81) },
      ]) {
        assert.equal(await write(patch), "invalid_request");
      }
      const concurrent = await Promise.all([write({}), write({})]);
      assert.deepEqual(concurrent.sort(), ["applied", "version_conflict"]);
      // Roll back to a previously built user interface without changing SQL.
      // An edit from that older build must preserve newer values.
      const edit = { ...first, title: "Edit from an older UI", version: first.version + 1 };
      for (const field of fields) delete edit[field.id];
      const legacyWrite = await asCaller(db)
        .input("body", JSON.stringify(edit))
        .query(caller + "DECLARE @rid uniqueidentifier=NEWID(); EXEC app.task_command @rid,'update',@body");
      assert.equal(legacyWrite.recordset[0].code, "applied");
      const kept = (await asCaller(db).query(caller + "SELECT * FROM app.v_tasks WHERE id=1")).recordset[0];
      for (const field of fields) assert.equal(kept[field.id], changes[field.id as keyof typeof changes]);
      const source = starter();
      const loans = localExample(source, compile(source, model), "loans");
      assert.equal(await migrate(db, owner, loans), 1);
      assert.equal(await migrate(db, owner, loans), 0);
      assert.equal(
        (await db.request().query("SELECT COUNT(*) n FROM dbo.Tasks WHERE equipment IS NULL")).recordset[0].n,
        30,
      );
      // A PR and a concurrent browser edit both propose migration 0007.
      // Publish the PR first, then the explicitly combined draft. The new
      // local migration must follow the deployed column and preserve its data.
      const proposed = localExample(source, loans, "reference");
      const draft = compile(
        loans,
        apply(getModel(loans), {
          op: "addField",
          field: { id: "inventoryTag", label: "Inventory tag", kind: "shortText", card: true },
        }),
      );
      assert.equal(await migrate(db, owner, proposed), 1);
      await db.request().query("UPDATE dbo.Tasks SET reference=N'Reviewed' WHERE id=1");
      const all = await combine(source, loans, draft, proposed, { [modelPath]: "combined" });
      assert.equal(all["db/migrations/0007_reference.sql"], proposed["db/migrations/0007_reference.sql"]);
      assert.match(all["db/migrations/0008_inventoryTag.sql"], /ADD \[inventoryTag\]/);
      assert.equal(all["db/migrations/0007_inventoryTag.sql"], undefined);
      assert.equal(await migrate(db, owner, all), 1);
      assert.equal(await migrate(db, owner, all), 0);
      const preserved = (await asCaller(db).query(caller + "SELECT * FROM app.v_tasks WHERE id=1"))
        .recordset[0];
      assert.equal(preserved.reference, "Reviewed");
      assert.equal(preserved.inventoryTag, null);
      await db.request().query("UPDATE dbo.Tasks SET inventoryTag=N'Local' WHERE id=1");
      const ui = buildLoans(t, all);
      await testRuntime(
        login,
        { ...changes, reference: "REF 5", inventoryTag: "TAG 2" },
        join(template, ".artifacts/dab"),
        async (origin, principal) => {
          // Exceed the DAB page size. Real nextLink handling must work while a
          // previous UI release reads views with newer nullable columns.
          await db.request().query(`
          INSERT dbo.Tasks(title,status,priority,projectId)
          SELECT TOP (80) CONCAT(N'Paging fixture ',ROW_NUMBER() OVER(ORDER BY a.id,b.id)),'todo','normal',2
          FROM dbo.Tasks a CROSS JOIN dbo.Tasks b
        `);
          const before = (await db.request().query("SELECT version FROM dbo.Tasks WHERE id=1")).recordset[0]
            .version;
          await verifyPublished(origin, principal, ui);
          const after = (await db.request().query("SELECT version FROM dbo.Tasks WHERE id=1")).recordset[0]
            .version;
          assert.equal(after, before + 3, "each engine updates exactly once, including a lost response");
          const rows = await db
            .request()
            .query("DELETE FROM dbo.Tasks WHERE title LIKE N'Paging fixture %' AND projectId=2");
          assert.equal(rows.rowsAffected[0], 80);
        },
      );
      assert.equal((await db.request().query("SELECT COUNT(*) n FROM dbo.Tasks")).recordset[0].n, 30);
      const saved = (await asCaller(db).query(caller + "SELECT * FROM app.v_tasks WHERE id=1")).recordset[0];
      for (const field of fields) assert.equal(saved[field.id], changes[field.id as keyof typeof changes]);
      assert.equal(saved.reference, "Reviewed");
      assert.equal(saved.inventoryTag, "Local");
    });
  },
);
