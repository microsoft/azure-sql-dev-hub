import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type sql from "mssql";
import { withDab } from "../../scripts/local-dab.ts";
import { owner } from "./local.ts";

// Reproduce a proxy-authenticated principal only on our disposable loopback
// process. This test does not qualify Builder ingress or Entra login.
export async function testRuntime(
  login: sql.config,
  additions: Record<string, unknown> = {},
  cwd = resolve(".artifacts/dab"),
  exercise?: (origin: string, headers: Record<string, string>) => Promise<void>,
) {
  await withDab(login, cwd, async (origin, headers) => {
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
  });
}
