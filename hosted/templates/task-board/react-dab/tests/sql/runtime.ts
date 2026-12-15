import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { globSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type sql from "mssql";
import { owner } from "./local.ts";

// Reproduce a proxy-authenticated principal only on our disposable loopback
// process. This test does not qualify Builder ingress or Entra login.
export async function testRuntime(
  login: sql.config,
  additions: Record<string, unknown> = {},
  cwd = resolve(".artifacts/dab"),
  exercise?: (origin: string, headers: Record<string, string>) => Promise<void>,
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
  const connection = `Server=tcp:127.0.0.1,${login.port};Initial Catalog=BoardTests;User ID=board_runtime;Password=${login.password};Encrypt=True;TrustServerCertificate=True;Max Pool Size=1`;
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
        ...process.env,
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
        await fetch(origin + "/", { signal: AbortSignal.timeout(1200) });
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
    async function get(path: string, identity: Record<string, string>) {
      const res = await fetch(origin + "/api/" + path, { headers: identity });
      assert.equal(res.status, 200, "Expected signed-in read of " + path);
      return (await res.json()).value;
    }
    const before = await get("tasks", headers());
    assert.equal(before.length, 30);
    assert.equal((await get("projects", headers())).length, 3);
    assert.equal((await get("members", headers())).length, 5);
    assert.equal((await get("tasks", headers(randomUUID()))).length, 0);
    assert.equal((await get("tasks", headers(owner.actor, randomUUID()))).length, 0);
    assert.equal((await get("tasks", headers())).length, 30);
    const anonymous = await fetch(origin + "/api/tasks");
    assert.ok([401, 403].includes(anonymous.status), "Anonymous access denied");
    const newTask = {
      title: "Temporary verification",
      status: "todo",
      priority: "normal",
      projectId: 1,
      memberId: null,
      dueDate: null,
      ...additions,
    };
    const command = { action: "create", requestId: randomUUID(), payload: JSON.stringify(newTask) };
    function post(body: typeof command, extra: Record<string, string>) {
      return fetch(origin + "/api/task-commands", {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json", ...extra },
        body: JSON.stringify(body),
      });
    }
    const ok = { "X-Board-Command": "1", origin };
    assert.equal((await post(command, {})).status, 403);
    assert.equal((await post(command, { ...ok, origin: "https://other.invalid" })).status, 403);
    const receipt = (await (await post(command, ok)).json()).value[0];
    assert.equal(receipt.code, "applied");
    assert.deepEqual((await (await post(command, ok)).json()).value[0], receipt);
    const rows = await get("tasks", headers());
    assert.equal(rows.length, 31);
    const reloaded = rows.find((row: { id: number }) => row.id === receipt.id);
    assert.equal(reloaded.title, newTask.title);
    for (const [key, value] of Object.entries(additions)) assert.equal(reloaded[key], value);
    const deletion = {
      action: "delete",
      requestId: randomUUID(),
      payload: JSON.stringify({ id: receipt.id, version: receipt.version }),
    };
    assert.equal((await (await post(deletion, ok)).json()).value[0].code, "applied");
    assert.equal((await get("tasks", headers())).length, 30);
    if (exercise) await exercise(origin, headers());
  } finally {
    if (child.exitCode === null) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
  }
}
