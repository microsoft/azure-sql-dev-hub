import sql from "mssql";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Session } from "./jobs.ts";
import { sqlToken } from "./providers.ts";
import { addresses } from "../../packages/azure/inventory.ts";
import { record } from "../../packages/azure/arm.ts";
import { caller } from "../../templates/task-board/react-dab/tests/sql/local.ts";
import { withLocalSql } from "../../templates/task-board/react-dab/scripts/local-sql.ts";

type Configured = sql.ConnectionPool & { config: sql.config };

// Only the connection and Azure SQL's external-user binding are substituted.
// Real T-SQL executes on a disposable SQL Server with a matching local login.
export async function localDatabase(
  t: TestContext,
  session: Session,
  execute: () => Promise<void>,
  checkApp: (login: sql.config, admin: sql.ConnectionPool) => Promise<void>,
) {
  await withLocalSql(async (admin, login) => {
    const local = (admin as Configured).config;
    assert.equal(local.server, "127.0.0.1");
    assert.equal(local.database, "BoardTests");
    assert.equal(local.port, login.port);
    await admin.request().query("CREATE DATABASE board");
    const connect = sql.ConnectionPool.prototype.connect;
    const query = sql.Request.prototype.query;
    let connections = 0;
    let bindings = 0;
    const redirect = t.mock.method(sql.ConnectionPool.prototype, "connect", function (this: Configured) {
      const config = this.config;
      assert.equal(config.server, session.plan.server + ".database.windows.net");
      assert.equal(config.port, 1433);
      assert.equal(config.database, "board");
      assert.equal(config.options?.encrypt, true);
      assert.equal(config.options.trustServerCertificate, false);
      assert.equal(config.authentication?.type, "azure-active-directory-access-token");
      assert.equal(config.authentication.options.token, sqlToken);
      this.config = { ...local, database: "board", pool: { min: 0, max: 1 } };
      connections++;
      return Reflect.apply(connect, this, []);
    });
    const principal = t.mock.method(
      sql.Request.prototype,
      "query",
      function (this: sql.Request, statement: string, ...rest: unknown[]) {
        if (typeof statement === "string" && statement.includes("DECLARE @sid binary(16)")) {
          assert.match(statement, /CREATE USER \[board_runtime\] WITH SID = /);
          assert.match(statement, /TYPE = E/);
          assert.match(statement, /type='E' AND sid=@sid/);
          const identity = session.azure.cloud.resources[addresses(session.plan).runtime];
          const expected = record(identity.properties).clientId;
          assert.ok(expected && expected !== session.grant.access.clientId);
          assert.equal(this.parameters.clientId.value, expected);
          bindings++;
          statement = "CREATE USER [board_runtime] FOR LOGIN [board_runtime]";
        }
        return Reflect.apply(query, this, [statement, ...rest]);
      },
    );
    try {
      await execute();
      assert.equal(connections, 1);
      assert.equal(bindings, 1);
    } finally {
      principal.mock.restore();
      redirect.mock.restore();
    }
    const rows = await admin.request().query("SELECT path FROM board.app.Migrations ORDER BY path");
    assert.deepEqual(
      rows.recordset.map((row) => row.path),
      Object.keys(session.revision.files)
        .filter((f) => f.startsWith("db/migrations/"))
        .sort(),
    );
    const runtime = await new sql.ConnectionPool({ ...login, database: "board" }).connect();
    try {
      await assert.rejects(runtime.request().query("SELECT TOP(1) title FROM dbo.Tasks"));
      const count = await runtime.request().query("SELECT COUNT(*) n FROM app.v_tasks");
      assert.equal(count.recordset[0].n, 0);
      const asOwner = () =>
        runtime
          .request()
          .input("actor", sql.NVarChar, session.plan.owner)
          .input("tenant", sql.NVarChar, session.plan.tenant);
      const id = crypto.randomUUID();
      const task = {
        title: "Check approved release",
        priority: "normal",
        status: "todo",
        projectId: 1,
        reference: "Delivery",
      };
      const change = (request: string, action: string, row: unknown) =>
        asOwner()
          .input("rid", sql.UniqueIdentifier, request)
          .input("action", sql.NVarChar, action)
          .input("payload", sql.NVarChar, JSON.stringify(row))
          .query(caller + "EXEC app.task_command @rid, @action, @payload");
      const first = (await change(id, "create", task)).recordset[0];
      assert.equal(first.code, "applied");
      assert.deepEqual((await change(id, "create", task)).recordset[0], first);
      const read = () =>
        asOwner()
          .input("id", sql.Int, first.id)
          .query(caller + "SELECT title, reference, version FROM app.v_tasks WHERE id=@id");
      assert.deepEqual(
        [...(await read()).recordset],
        [{ title: task.title, reference: task.reference, version: 1 }],
      );
      const removed = await change(crypto.randomUUID(), "delete", { id: first.id, version: first.version });
      assert.equal(removed.recordset[0].code, "applied");
      assert.equal((await read()).recordset.length, 0);
    } finally {
      await runtime.close();
    }
    await checkApp({ ...login, database: "board" }, admin);
  });
}
