import { test } from "node:test";
import assert from "node:assert/strict";
import { command } from "../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import { fixture } from "../templates/task-board/react-dab/dab/ui/src/data/fixture.ts";
import { is } from "../packages/contracts/index.ts";
import {
  activityLimit,
  appendActivity,
  observe,
  type Activity,
  type Exchange,
} from "../packages/preview-data/activity.ts";

test("observe the sample client with the existing protocol, including replay, stale and rejected writes", async () => {
  const messages: Exchange[] = [];
  const client = observe(fixture(), (m) => messages.push(m));
  const board = await client.read();
  assert.deepEqual(
    messages.map((m) => m.path),
    ["/api/projects", "/api/members", "/api/tasks"],
  );
  const update = { ...board.tasks[0], title: "Never put my title in activity" };
  const input = command(update);
  const applied = await client.write(input);
  assert.equal(applied.code, "applied");
  assert.deepEqual(await client.write(input), applied);
  assert.equal((await client.write({ ...input, payload: input.payload + " " })).code, "request_id_conflict");
  assert.equal((await client.write({ ...input, payload: "{}" })).code, "invalid_request");
  assert.equal((await client.write(command(update))).code, "version_conflict");
  assert.equal((await client.write({ ...input, requestId: "invalid" })).code, "invalid_request");
  assert.deepEqual(
    messages.map((m) => m.status),
    [200, 200, 200, 200, 200, 409, 400, 409, 400],
  );
  for (const m of messages) assert.ok(is("PreviewMessage", m));
  assert.equal(messages.filter((m) => m.method === "POST").length, 6);
  assert.doesNotMatch(JSON.stringify(messages), /title|Never|requestId|payload|version|token|subject/i);
  assert.ok(!JSON.stringify(messages).includes(input.requestId));
  assert.equal((await client.read()).tasks[0].title, update.title);
});

test("observation failures never change a receipt or misrepresent a lost response", async () => {
  const store = fixture();
  const ignored = observe(store, () => {
    throw Error("disconnected");
  });
  const update = command((await ignored.read()).tasks[0]);
  const applied = await ignored.write(update);
  assert.equal(applied.code, "applied");
  assert.deepEqual(await store.write(update), applied);
  const seen: Exchange[] = [];
  const reporting = observe(
    {
      ...store,
      async write() {
        return { code: "access_denied", id: null, version: null };
      },
    },
    (m) => seen.push(m),
  );
  await reporting.write(update);
  assert.equal(seen[0].status, 403);
  const broken = observe(
    {
      ...store,
      async write() {
        throw Error("lost");
      },
    },
    (m) => seen.push(m),
  );
  await assert.rejects(broken.write(update), /lost/);
  assert.equal(seen.length, 1);
});

test("keep at most 24 calls, allow only sample method and code combinations", () => {
  let rows: Activity[] = [];
  const query = { v: 1, type: "request", method: "GET", path: "/api/tasks", status: 200 } as const;
  for (let i = 0; i < 90; i++) rows = appendActivity(rows, query);
  assert.equal(rows.length, activityLimit);
  assert.equal(rows.at(-1)?.index, 90 - activityLimit + 1);
  const next = appendActivity(rows, { ...query, path: "/api/task-commands", method: "POST", status: 409 });
  assert.deepEqual(next[0], {
    index: 91,
    entity: "task-commands",
    method: "POST",
    status: 409,
    example: "Conflict",
  });
  for (const bad of [
    { ...query, status: 400 },
    { ...query, path: "/api/task-commands" },
    { ...query, method: "POST", path: "/api/projects" },
    { ...query, method: "POST", path: "/api/task-commands", status: 500 },
  ] as const)
    assert.equal(appendActivity(rows, bad), rows);
  for (const bad of [
    { ...query, title: "unknown" },
    { ...query, path: "/api/tasks?term=example" },
    { ...query, path: "/api/other" },
    { ...query, type: "authorization" },
  ])
    assert.equal(is("PreviewMessage", bad), false);
});
