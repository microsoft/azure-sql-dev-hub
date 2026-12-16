import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { globSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import type sql from "mssql";
import { owner } from "./local-sql.ts";

// DAB for an ephemeral development database only. Never ship this development proxy in the Builder archive.
export async function withDab(
  login: sql.config,
  cwd: string,
  work: (
    origin: string,
    headers: (actor?: typeof owner.actor, tenant?: typeof owner.tenant) => Record<string, string>,
  ) => Promise<void>,
) {
  const [deps] = globSync(".store/**/Microsoft.DataApiBuilder.deps.json", { cwd });
  if (!deps) throw new Error("Run npm run package:dab before the HTTP integration suite.");
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  server.close();
  await once(server, "close");
  assert.equal(login.server, "127.0.0.1");
  // Release rehearsals use the same database name checked by the migration job.
  assert.ok(login.database === "BoardTests" || login.database === "board");
  const connection = `Server=tcp:127.0.0.1,${login.port};Initial Catalog=${login.database};User ID=board_runtime;Password=${login.password};Encrypt=True;TrustServerCertificate=True;Max Pool Size=1`;
  const child = spawn(
    "dotnet",
    [
      "exec",
      "--depsfile",
      deps,
      "--runtimeconfig",
      join(dirname(deps), "Microsoft.DataApiBuilder.runtimeconfig.json"),
      join(dirname(deps), "TeamBoard.DabHost.dll"),
      "start",
      "--config",
      "dab-config.json",
      "--no-https-redirect",
    ],
    {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        // The host needs the local runtime and process paths only. In
        // particular it never inherits a Codespaces or Azure credential.
        ...Object.fromEntries(
          Object.entries(process.env).filter(([key]) =>
            /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|HOME|USERPROFILE|TEMP|TMP|TMPDIR|LANG|LC_[A-Z_]+|DOTNET_ROOT|DOTNET_ROOT_X64)$/i.test(
              key,
            ),
          ),
        ),
        DOTNET_CLI_TELEMETRY_OPTOUT: "1",
        ASPNETCORE_URLS: origin,
        BOARD_ORIGIN: origin,
        WEBSITE_AUTH_ENABLED: "true",
        SQL_CONNECTION_STRING: connection,
      },
    },
  );
  let status = "";
  const observe = (chunk: Buffer) => {
    status = (
      status +
      chunk.toString().replaceAll(connection, "[connection]").replaceAll(String(login.password), "[removed]")
    ).slice(-3500);
  };
  child.stderr.on("data", observe);
  child.stdout.on("data", observe);
  try {
    let up = false;
    for (let n = 0; n < 100 && child.exitCode === null; n++) {
      try {
        await fetch(origin + "/", { signal: AbortSignal.timeout(1200), redirect: "error" });
        up = true;
        break;
      } catch {
        await delay(300);
      }
    }
    if (!up) throw new Error("DAB did not start on loopback. " + status);
    const headers = (actor = owner.actor, tenant = owner.tenant) => ({
      "x-ms-client-principal": Buffer.from(
        JSON.stringify({
          auth_typ: "aad",
          name_typ: "name",
          role_typ: "roles",
          claims: [
            { typ: "http://schemas.microsoft.com/identity/claims/objectidentifier", val: actor },
            { typ: "http://schemas.microsoft.com/identity/claims/tenantid", val: tenant },
            { typ: "name", val: "Fixture owner" },
          ],
        }),
      ).toString("base64"),
      "x-ms-client-principal-id": actor,
      "x-ms-client-principal-idp": "aad",
    });
    await work(origin, headers);
  } finally {
    if (child.exitCode === null) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
  }
}
