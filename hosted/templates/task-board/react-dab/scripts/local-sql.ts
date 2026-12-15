// A disposable loopback container only. Never use connection details from a
// developer's environment, even when a real Azure session happens to be active.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import sql from "mssql";

const engine = process.env.BOARD_CONTAINER_ENGINE === "podman" ? "podman" : "docker";
const run = (...args: string[]) => execFileSync(engine, args, { encoding: "utf8", timeout: 120000 }).trim();
export const owner = { tenant: randomUUID(), actor: randomUUID() };

export async function withLocalSql(
  runTest: (pool: sql.ConnectionPool, login: sql.config) => Promise<void>,
  announce?: (engine: string, name: string) => void,
) {
  const password = "T1!" + randomUUID();
  const name = "board-test-" + randomUUID();
  const image = "mcr.microsoft.com/mssql/server:2022-latest";
  announce?.(engine, name);
  const id = execFileSync(
    engine,
    [
      "run",
      "--rm",
      "-d",
      "--name",
      name,
      "-p",
      "127.0.0.1::1433",
      "-e",
      "ACCEPT_EULA=Y",
      "-e",
      "MSSQL_SA_PASSWORD",
      image,
    ],
    { encoding: "utf8", timeout: 300000, env: { ...process.env, MSSQL_SA_PASSWORD: password } },
  ).trim();
  if (!/^[a-f0-9]{12,64}$/.test(id)) throw new Error("Unexpected local container ID");
  let admin: sql.ConnectionPool | undefined;
  let db: sql.ConnectionPool | undefined;
  try {
    const port = Number(run("port", id, "1433/tcp").split(":").at(-1));
    if (!port) throw new Error("Local SQL port missing");
    const config = {
      server: "127.0.0.1",
      port,
      user: "sa",
      password,
      options: { trustServerCertificate: true, encrypt: true },
      connectionTimeout: 3000,
    };
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        admin = new sql.ConnectionPool(config);
        await admin.connect();
        break;
      } catch {
        await admin?.close().catch(() => {});
        admin = undefined;
        await delay(1000);
      }
    }
    if (!admin) throw new Error("Local SQL Server did not become ready");
    await admin.request().query("CREATE DATABASE BoardTests");
    const runtimePassword = "Runtime!1" + randomUUID();
    await admin.request().query(`CREATE LOGIN board_runtime WITH PASSWORD='${runtimePassword}'`);
    db = await new sql.ConnectionPool({ ...config, database: "BoardTests" }).connect();
    await db.request().query("CREATE USER board_runtime FOR LOGIN board_runtime");
    await runTest(db, {
      ...config,
      database: "BoardTests",
      user: "board_runtime",
      password: runtimePassword,
      pool: { max: 1 },
    });
  } finally {
    try {
      await Promise.all([db?.close(), admin?.close()]);
    } finally {
      run("rm", "-f", id);
    }
  }
}
