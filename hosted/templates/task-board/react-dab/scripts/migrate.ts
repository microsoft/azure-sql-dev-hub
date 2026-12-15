import sql from "mssql";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function migrationFiles(base = root) {
  const paths = readdirSync(join(base, "db/migrations"))
    .sort()
    .map((name) => "db/migrations/" + name);
  return Object.fromEntries(
    [
      ...paths,
      "db/seed.sql",
      "db/generated/views.sql",
      "db/generated/task-command.sql",
      "db/grants.sql",
      "dab/ui/src/data/seed.json",
    ].map((path) => [path, readFileSync(join(base, path), "utf8").replaceAll("\r\n", "\n")]),
  );
}

export type Owner = { tenant: string; actor: string };

// Only call with trusted release inputs. A managed publish regenerates SQL from
// the reviewed model and takes base scripts from the pinned tools checkout.
export async function migrate(pool: sql.ConnectionPool, owner: Owner, files = migrationFiles()) {
  if (!guid.test(owner.tenant) || !guid.test(owner.actor))
    throw new Error("An owner and tenant are required");
  const paths = Object.keys(files)
    .filter((p) => /^db\/migrations\/\d{4}_\w+\.sql$/.test(p))
    .sort();
  if (!paths.length || paths[0] !== "db/migrations/0001_init.sql")
    throw new Error("Missing initial migration");
  const trx = new sql.Transaction(pool);
  await trx.begin();
  let applied = 0;
  try {
    await trx.request().query(`
      DECLARE @result int;
      EXEC @result = sys.sp_getapplock @Resource = N'board-install', @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=15000;
      IF @result < 0 THROW 51001,'Migration in progress.',1;
      IF SCHEMA_ID(N'app') IS NULL EXEC(N'CREATE SCHEMA app AUTHORIZATION dbo');
      IF (SELECT principal_id FROM sys.schemas WHERE name = N'app') <> DATABASE_PRINCIPAL_ID(N'dbo')
        THROW 51002,'Unexpected schema owner.',1;
      IF OBJECT_ID(N'app.Migrations') IS NULL
        CREATE TABLE app.Migrations (path nvarchar(180) PRIMARY KEY, digest varchar(64) NOT NULL, appliedAt datetime2 DEFAULT SYSUTCDATETIME());
    `);
    const known = (await trx.request().query("SELECT path,digest FROM app.Migrations ORDER BY path"))
      .recordset;
    if (known.length > paths.length) throw new Error("A migration is missing");
    for (const [i, path] of paths.entries()) {
      const hash = createHash("sha256").update(files[path]);
      if (i === 0) hash.update(files["db/seed.sql"]).update(files["dab/ui/src/data/seed.json"]);
      const digest = hash.digest("hex");
      if (known[i]) {
        if (known[i].path !== path || known[i].digest !== digest)
          throw new Error("Migration history changed");
        continue;
      }
      await trx.request().batch(files[path]);
      if (i === 0) {
        await trx
          .request()
          .input("fixture", sql.NVarChar(sql.MAX), files["dab/ui/src/data/seed.json"])
          .query(files["db/seed.sql"]);
        await trx
          .request()
          .input("tenant", sql.UniqueIdentifier, owner.tenant)
          .input("actor", sql.UniqueIdentifier, owner.actor)
          .query("INSERT app.Owners (tenantId, actorId) VALUES (@tenant, @actor)");
      }
      await trx
        .request()
        .input("path", path)
        .input("digest", digest)
        .query("INSERT app.Migrations (path,digest) VALUES (@path,@digest)");
      applied++;
    }
    const actor = await trx
      .request()
      .input("tenant", sql.UniqueIdentifier, owner.tenant)
      .input("actor", sql.UniqueIdentifier, owner.actor)
      .query(
        "SELECT 1 AS matched FROM app.Owners WHERE tenantId=@tenant AND actorId=@actor AND (SELECT COUNT(*) FROM app.Owners)=1",
      );
    if (!actor.recordset.length) throw new Error("Owner changed");
    for (const path of ["db/generated/views.sql", "db/generated/task-command.sql"]) {
      for (const batch of files[path].split(/^GO\s*$/gim)) if (batch.trim()) await trx.request().batch(batch);
    }
    await trx.commit();
    return applied;
  } catch (error) {
    await trx.rollback().catch(() => {});
    throw error;
  }
}

export async function grantRuntime(pool: sql.ConnectionPool, clientId: string, grantScript: string) {
  if (!guid.test(clientId)) throw new Error("Invalid managed identity");
  const trx = new sql.Transaction(pool);
  await trx.begin();
  try {
    await trx.request().input("clientId", sql.UniqueIdentifier, clientId).query(`
      DECLARE @sid binary(16) = CONVERT(binary(16), @clientId);
      IF DATABASE_PRINCIPAL_ID('board_runtime') IS NULL
      BEGIN
        DECLARE @stmt nvarchar(256) = N'CREATE USER [board_runtime] WITH SID = ' + CONVERT(nvarchar(34), @sid,1) + N', TYPE = E';
        EXEC sys.sp_executesql @stmt;
      END;
      IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name=N'board_runtime' AND type='E' AND sid=@sid)
        THROW 51004, 'Runtime identity mismatch.', 1;
    `);
    await trx.request().batch(grantScript);
    await trx.request().query(`
      DECLARE @p int=DATABASE_PRINCIPAL_ID(N'board_runtime');
      IF EXISTS (SELECT 1 FROM sys.database_role_members WHERE member_principal_id=@p)
        OR EXISTS (SELECT 1 FROM sys.schemas WHERE principal_id=@p)
        OR EXISTS (SELECT 1 FROM sys.objects WHERE principal_id=@p)
        OR EXISTS (SELECT 1 FROM sys.database_permissions WHERE grantee_principal_id=@p AND NOT (
          state='G' AND minor_id=0 AND (
          (class=0 AND permission_name='CONNECT') OR
          (class=1 AND permission_name='SELECT' AND major_id IN
            (OBJECT_ID('app.v_tasks'),OBJECT_ID('app.v_members'),OBJECT_ID('app.v_projects'))) OR
          (class=1 AND permission_name IN ('EXECUTE','VIEW DEFINITION') AND major_id=OBJECT_ID('app.task_command'))
          )))
        OR (SELECT COUNT(*) FROM sys.database_permissions WHERE grantee_principal_id=@p AND class=1) <> 5
        THROW 51005, 'Unexpected runtime grants.', 1;
    `);
    await trx.commit();
  } catch (error) {
    await trx.rollback().catch(() => {});
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { BOARD_SQL_CONNECTION, BOARD_TENANT, BOARD_OWNER } = process.env;
  if (!BOARD_SQL_CONNECTION || !BOARD_TENANT || !BOARD_OWNER)
    throw new Error("See README for local database setup.");
  const pool = new sql.ConnectionPool(BOARD_SQL_CONNECTION);
  try {
    await pool.connect();
    console.log("Applied migrations", await migrate(pool, { tenant: BOARD_TENANT, actor: BOARD_OWNER }));
  } finally {
    await pool.close();
  }
}
