import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { developmentOrigin, developmentServer, pairing } from "../scripts/dev-server.ts";

test("terminal approval expires after five minutes and only the last approved browser stays paired", () => {
  let time = 0;
  const pair = pairing(() => time);
  assert.equal(pair.accepts(), false);
  const first = pair.begin()!;
  assert.ok(first.key && !pair.accepts(first.key));
  assert.ok(!pair.confirm("invalid"));
  assert.deepEqual(pair.begin(first.key), first);
  time += 300000;
  assert.ok(!pair.confirm(first.code));
  const second = pair.begin()!;
  assert.ok(pair.confirm(second.code.toLowerCase()));
  assert.ok(!pair.confirm(second.code));
  assert.ok(pair.accepts(second.key));
  assert.ok(!pair.accepts(first.key));
  const next = pair.begin()!;
  assert.ok(pair.confirm(next.code));
  assert.ok(pair.accepts(next.key));
  assert.ok(!pair.accepts(second.key));
});

test("local and forwarded origins come from the local listener and the configured Codespace", () => {
  assert.equal(developmentOrigin(5174, {}), "http://127.0.0.1:5174");
  const env = {
    CODESPACES: "true",
    CODESPACE_NAME: "studio-example-123",
    GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "app.github.dev",
  };
  assert.equal(developmentOrigin(5174, env), "https://studio-example-123-5174.app.github.dev");
  for (const override of [
    { CODESPACE_NAME: "" },
    { CODESPACE_NAME: "bad/name" },
    { GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "example.org" },
  ])
    assert.throws(() => developmentOrigin(5174, { ...env, ...override }));
});

test("only a paired board can use the restricted loopback API, never forwarding browser credentials", async () => {
  const calls: Array<{ route?: string; headers: Record<string, unknown> }> = [];
  const mock = createServer((req, res) => {
    calls.push({ route: req.url, headers: req.headers });
    if (req.url === "/api/members") {
      res.writeHead(403, { "Set-Cookie": "unknown=private" });
      res.end("private details");
    } else if (req.url === "/api/projects") {
      res.writeHead(302, { Location: "/unsafe" });
      res.end();
    } else res.end(JSON.stringify({ value: [] }));
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  const addr = mock.address();
  assert.ok(addr && typeof addr === "object");
  const dab = "http://127.0.0.1:" + addr.port;
  const settings = {
    dab,
    principal: { "x-ms-client-principal": "fixture" },
    directory: "dab/ui",
    port: 0,
    env: {},
  };
  try {
    await assert.rejects(developmentServer({ ...settings, dab: "https://example.org" }), /local DAB/);
    const server = await developmentServer(settings);
    try {
      const { origin } = server;
      const api = (route: string, headers: Record<string, string>, body?: string) =>
        fetch(origin + route, { headers, method: body ? "POST" : "GET", body, redirect: "error" });
      const first = await api("/", {});
      const cookie = first.headers.get("set-cookie")!.split(";")[0];
      assert.match(first.headers.get("set-cookie")!, /HttpOnly; SameSite=Strict/);
      const code = (await first.text()).match(/<code>([A-F0-9]{10})<\/code>/)![1];
      const visitor = { cookie, authorization: "Bearer private", "x-ms-client-principal": "visitor" };
      assert.equal((await api("/api/tasks", visitor)).status, 401);
      assert.ok(server.pair(code));
      assert.equal((await api("/api/tasks", {})).status, 401);
      assert.equal((await api("/api/tasks", { ...visitor, origin: "https://example.org" })).status, 403);
      assert.equal((await api("/outside", visitor)).status, 404);
      assert.equal((await api("/api/task-commands", visitor, "{}")).status, 403);
      const write = { ...visitor, origin, "Content-Type": "application/json", "X-Board-Command": "1" };
      assert.equal((await api("/api/task-commands", write, "x".repeat(18000))).status, 413);
      assert.equal(calls.length, 0);
      assert.equal((await api("/api/tasks?$after=a", visitor)).status, 200);
      assert.equal((await api("/api/task-commands", write, "{}")).status, 200);
      assert.equal(calls[0].route, "/api/tasks?$after=a");
      assert.equal(calls[1].headers.origin, dab);
      assert.equal(calls[1].headers["x-board-command"], "1");
      for (const c of calls) {
        assert.equal(c.headers["x-ms-client-principal"], "fixture");
        assert.equal(c.headers.authorization, undefined);
        assert.equal(c.headers.cookie, undefined);
      }
      const denied = await api("/api/members", visitor);
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get("set-cookie"), null);
      assert.equal(await denied.text(), "");
      assert.equal((await api("/api/projects", visitor)).status, 502);
      assert.equal(calls.length, 4);
    } finally {
      await server.close();
    }
  } finally {
    mock.close();
    mock.closeAllConnections();
  }
});

for (const [action, input] of [["declining SQL terms", "no\n"], ["closing input at SQL terms", ""]]) {
  test(action + " exits before touching the container engine", async () => {
    const { execFileSync } = await import("node:child_process");
    const output = execFileSync(process.execPath, ["scripts/dev.ts"], {
      env: { ...process.env, CODESPACES: "false" },
      input,
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    });
    assert.match(output, /No database started/);
    assert.doesNotMatch(output, /Starting a disposable database/);
  });
}
