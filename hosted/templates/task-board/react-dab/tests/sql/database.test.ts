import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sql from "mssql";
import { migrate, migrationFiles } from "../../scripts/migrate.ts";
import { withLocalSql, owner, asCaller, caller } from "./local.ts";
import { testRuntime } from "./runtime.ts";

test("migrations, claims, grants, stale writes and replay on SQL Server", { timeout: 300000 }, async () => {
  await withLocalSql(async (db, login) => {
    const files = migrationFiles();
    assert.ok((await migrate(db, owner)) >= 1);
    assert.equal(await migrate(db, owner), 0);
    await assert.rejects(migrate(db, { ...owner, actor: randomUUID() }), /Owner changed/);
    const changed = { ...files, "db/seed.sql": files["db/seed.sql"] + " " };
    await assert.rejects(migrate(db, owner, changed), /Migration history/);
    await db.request().batch(files["db/grants.sql"]);
    const api = await new sql.ConnectionPool(login).connect();
    try {
      async function read(claims = owner) {
        return (await asCaller(api, claims).query(caller + "SELECT * FROM app.v_tasks ORDER BY id"))
          .recordset;
      }
      async function write(action: string, payload: unknown, requestId = randomUUID(), claims = owner) {
        return (
          await asCaller(api, claims)
            .input("action", action)
            .input("body", JSON.stringify(payload))
            .input("rid", requestId)
            .query(caller + "EXEC app.task_command @rid,@action,@body")
        ).recordset[0];
      }
      const first = await read();
      assert.equal(first.length, 30);
      assert.equal((await read({ ...owner, actor: randomUUID() })).length, 0);
      assert.equal((await read({ ...owner, tenant: randomUUID() })).length, 0);
      assert.equal((await read({ ...owner, actor: owner.actor + "x" })).length, 0);
      assert.equal((await read()).length, 30);
      await assert.rejects(api.request().query("SELECT * FROM dbo.Tasks"));
      await assert.rejects(api.request().query("UPDATE dbo.Tasks SET version=7 WHERE id=1"));
      const payload = {
        title: "50%_trial 🌿",
        status: "todo",
        priority: "normal",
        memberId: null,
        projectId: 1,
        dueDate: "2027-03-15",
      };
      assert.equal(
        (await write("create", payload, randomUUID(), { ...owner, actor: randomUUID() })).code,
        "access_denied",
      );
      for (const patch of [
        { title: "" },
        { memberId: 134 },
        { dueDate: "2027-02-29" },
        { status: "closed" },
        { other: true },
        { projectId: 0 },
      ]) {
        assert.equal((await write("create", { ...payload, ...patch })).code, "invalid_request");
      }
      const rid = randomUUID();
      const receipt = await write("create", payload, rid);
      assert.equal(receipt.code, "applied");
      assert.deepEqual(await write("create", payload, rid), receipt);
      assert.equal(
        (await write("create", { ...payload, title: "Changed" }, rid)).code,
        "request_id_conflict",
      );
      const created = (await read()).find((row) => row.id === receipt.id);
      assert.equal(created.title, payload.title);
      assert.equal(created.dueDate, payload.dueDate);
      assert.equal((await write("update", { ...created, status: "doing" })).code, "applied");
      assert.equal((await write("update", { ...created, status: "done" })).code, "version_conflict");
      assert.equal(await migrate(db, owner), 0);
      const latest = await read();
      assert.equal(latest.length, 31);
      assert.equal(latest.find((row) => row.id === created.id).status, "doing");
      assert.equal((await write("delete", { id: created.id, version: 2 })).code, "applied");
      assert.equal((await read()).length, 30);
    } finally {
      await api.close();
    }
    await testRuntime(login);
  });
});
