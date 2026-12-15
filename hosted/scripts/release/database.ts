import sql from "mssql";
import { AzureError, ensure, type Grant } from "../../packages/azure/arm.ts";
import { type Migrate } from "../../packages/azure/sql.ts";
import { database } from "../../packages/azure/inventory.ts";
import { migrate, grantRuntime } from "../../templates/task-board/react-dab/scripts/migrate.ts";

// Import only tooling checked out from the trusted release repository. The
// supplied files were regenerated from the pinned template and a typed model.
export function migration(get: () => Promise<Grant>, wait: (seconds: number) => Promise<void>): Migrate {
  return async (plan, db, trusted) => {
    ensure(
      ["create", "migrate"].includes(plan.mode) &&
        db.host === plan.server + ".database.windows.net" &&
        /^sql-board-[a-f0-9]{12}$/.test(plan.server),
      "sql",
    );
    const grant = await get();
    for (let i = 0; i < 6; i++) {
      ensure(grant.expiresAt > Date.now() + 60000, "expired");
      const pool = new sql.ConnectionPool({
        server: db.host,
        port: 1433,
        database,
        authentication: { type: "azure-active-directory-access-token", options: { token: grant.token } },
        options: { encrypt: true, trustServerCertificate: false, appName: "SQL app release" },
        pool: { max: 1, min: 0 },
        connectionTimeout: 20000,
        requestTimeout: 90000,
      });
      pool.on("error", () => {});
      try {
        try {
          await pool.connect();
        } catch {
          if (i === 5) throw new AzureError("sql");
          await wait(Math.min(2 ** (i + 1), 20));
          continue;
        }
        const target = await pool
          .request()
          .query("SELECT DB_NAME() AS db, IS_MEMBER('db_owner') AS privileged");
        ensure(target.recordset[0]?.db === database && target.recordset[0]?.privileged === 1, "sql");
        await migrate(pool, { actor: plan.owner, tenant: plan.tenant }, { ...trusted });
        await grantRuntime(pool, db.runtime.clientId, trusted["db/grants.sql"]);
        return;
      } catch {
        throw new AzureError("sql");
      } finally {
        await pool.close().catch(() => {});
      }
    }
  };
}
