import { test } from "node:test";
import assert from "node:assert/strict";
import { command, emptyTask } from "../dab/ui/src/data/board.ts";
import { deployed, describe, BoardError } from "../dab/ui/src/data/runtime.ts";

const page = (value: unknown[], nextLink?: unknown) => Response.json({ value, nextLink });
const project = { id: 1, name: "Design" };
const task = { ...emptyTask(1), id: 1, version: 3, title: "Temporary" };

test("one wake budget spans all board requests, including page results and slow bodies", async () => {
  const requests: string[] = [];
  let time = 0;
  const api = deployed(
    async (path) => {
      requests.push(String(path));
      if (path === "/api/projects") {
        time = 82750;
        return page([project]);
      }
      return new Response(null, { status: 504 });
    },
    async (ms) => {
      time += ms;
    },
    () => time,
  );
  await assert.rejects(api.read(), /waking/);
  assert.equal(time, 90000);
  assert.ok(requests.includes("/api/members"));
  assert.ok(!requests.includes("/api/tasks"));
  time = 0;
  const delayed = deployed(
    async () => {
      time = 90001;
      return page([project]);
    },
    async () => assert.fail(),
    () => time,
  );
  await assert.rejects(delayed.read(), /waking/);
});

test("a timeout after headers wakes the board, but 429 and explicit allowance errors stop reads", async () => {
  let time = 0,
    calls = 0;
  const client = deployed(
    async (path, opts) => {
      assert.equal(opts?.redirect, "manual");
      assert.equal(opts?.credentials, "same-origin");
      calls++;
      if (calls === 1)
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new DOMException("secret", "TimeoutError"));
            },
          }),
        );
      return page(path === "/api/projects" ? [project] : []);
    },
    async (ms) => {
      time += ms;
    },
    () => time,
  );
  assert.equal((await client.read()).projects.length, 1);
  assert.equal(time, 1000);
  assert.equal(calls, 4);
  for (const [status, code, reason] of [
    [503, "FREE_ALLOWANCE_EXHAUSTED", "allowance"],
    [429, "TooManyRequests", "rate"],
    [403, "FREE_ALLOWANCE_EXHAUSTED", "access"],
    [302, "Forbidden", "access"],
    [400, "InvalidRequest", "read"],
  ] as const) {
    let count = 0;
    const api = deployed(
      async () => {
        count++;
        return Response.json({ error: { code, message: "private value" } }, { status });
      },
      async () => assert.fail("must not retry"),
    );
    await assert.rejects(api.read(), (e: unknown) => {
      assert.ok(e instanceof BoardError && e.code === reason);
      assert.doesNotMatch(describe(e), /private value/);
      return true;
    });
    assert.equal(count, 1);
  }
});

test("respect Retry-After without retrying past the deadline", async () => {
  let time = 0,
    calls = 0;
  const api = deployed(
    async () => {
      calls++;
      return new Response(null, { status: 503, headers: { "Retry-After": calls === 1 ? "8" : "180" } });
    },
    async (ms) => {
      time += ms;
    },
    () => time,
  );
  await assert.rejects(api.read(), /waking/);
  assert.equal(calls, 2);
  assert.equal(time, 8000);
});

test("accept a relative continuation for the same collection and project only known task fields", async () => {
  const api = deployed(async (path) => {
    if (path === "/api/projects") return page([project]);
    if (path === "/api/members") return page([]);
    if (path === "/api/tasks") return page([task], "/api/tasks?$after=abc");
    assert.equal(path, "/api/tasks?$after=abc");
    return page([{ ...task, id: 2, extra: "retained on the server" }]);
  });
  const result = await api.read();
  assert.deepEqual(result.tasks, [task, { ...task, id: 2 }]);
});

test("reject invalid, circular, off-origin or oversized pages and malformed data", async () => {
  for (const next of [
    0,
    {},
    false,
    "",
    "https://other.invalid/api/projects?p=1",
    "//other.invalid/api/projects?a=1",
    "/api/projects#fragment",
    "/api/tasks?a=1",
    "?a=1",
    "?a=" + "x".repeat(5000),
  ]) {
    let calls = 0;
    const client = deployed(async (path) => {
      calls++;
      assert.ok(path === "/api/projects" || path === "/api/projects?a=1");
      return page([{ ...project, id: calls }], next);
    });
    await assert.rejects(client.read(), /read/);
    assert.ok(calls <= 2);
  }
  for (const bad of [
    () => page([project, project]),
    () => page([{}]),
    () => page([null]),
    () => new Response("invalid json"),
    () => page(Array.from({ length: 101 }, (_, i) => ({ ...project, id: i + 1 }))),
    () => page([{ id: 1, name: "x".repeat(2 ** 20) }]),
    () => new Response(null, { status: 204 }),
  ])
    await assert.rejects(deployed(async () => bad()).read(), /read|limit/);
  for (const row of [
    { ...task, status: "unknown" },
    { ...task, version: 0 },
    { ...task, dueDate: "2027-02-30" },
  ])
    await assert.rejects(
      deployed(async (path) => page(path === "/api/tasks" ? [row] : [project])).read(),
      /read/,
    );
});

test("no retry or invented success after a partial write response", async () => {
  const input = command(task);
  for (const [reply, reason] of [
    [() => page([{ code: "applied" }]), /unknown/],
    [
      () =>
        page([
          { code: "applied", id: 1, version: 2 },
          { code: "applied", id: 1, version: 2 },
        ]),
      /unknown/,
    ],
    [() => new Response(null, { status: 504 }), /unknown/],
    [() => new Response(null, { status: 403 }), /access/],
    [() => new Response(null, { status: 429 }), /rate/],
    [() => Response.json({ error: { code: "FREE_ALLOWANCE_EXHAUSTED" } }, { status: 503 }), /allowance/],
    [() => new Response("invalid receipt"), /unknown/],
  ] as const) {
    let writes = 0;
    const api = deployed(async () => {
      writes++;
      return reply();
    });
    await assert.rejects(api.write(input), reason);
    assert.equal(writes, 1);
  }
});
