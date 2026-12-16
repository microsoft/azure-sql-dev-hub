import { test } from "node:test";
import assert from "node:assert/strict";
import { command, emptyTask, filterTasks, overdue, validDate, validField } from "../dab/ui/src/data/board.ts";
import { fixture } from "../dab/ui/src/data/fixture.ts";
import { deployed } from "../dab/ui/src/data/runtime.ts";

test("combined filters, punctuation, missing dates and a date-only boundary", async () => {
  const { tasks } = await fixture().read();
  assert.equal(tasks.length, 30);
  const today = "2027-03-15";
  assert.deepEqual(
    filterTasks(tasks, { projectId: 1, memberId: 3, overdue: true }, today).map((t) => t.id),
    [8],
  );
  assert.deepEqual(
    filterTasks(tasks, { search: "%" }, today).map((t) => t.id),
    [13],
  );
  assert.deepEqual(
    filterTasks(tasks, { search: "_" }, today).map((t) => t.id),
    [19],
  );
  assert.equal(overdue(tasks[0], today), false);
  assert.equal(overdue(tasks[2], today), false);
  assert.equal(overdue(tasks[5], today), false);
  assert.equal(overdue(tasks[7], today), true);
  assert.ok(validDate("2028-02-29"));
  assert.ok(!validDate("2027-02-29"));
  assert.ok(!validField("integer", 1.2));
  assert.ok(!validField("boolean", "true"));
  assert.ok(!validField("shortText", "x".repeat(81)));
});

test("fixture creates, moves, replays and rejects stale or changed requests", async () => {
  const api = fixture();
  const row = emptyTask(1);
  row.title = "Call the team";
  const create = command(row);
  const receipt = await api.write(create);
  assert.equal(receipt.code, "applied");
  assert.deepEqual(await api.write(create), receipt);
  assert.equal((await api.write({ ...create, payload: create.payload + " " })).code, "request_id_conflict");
  const task = (await api.read()).tasks.find((t) => t.id === receipt.id)!;
  task.status = "doing";
  assert.equal((await api.write(command(task))).code, "applied");
  assert.equal((await api.write(command(task))).code, "version_conflict");
  assert.equal((await api.read()).tasks.find((t) => t.id === task.id)?.status, "doing");
  assert.equal((await api.write(command({ ...task, version: 2 }, true))).code, "applied");
  assert.equal((await api.read()).tasks.length, 30);
});

test("sample updates keep omitted fields, clear nulls and report the same receipt only for an identical retry", async () => {
  const extras = [{ id: "legacyRef", label: "Reference", kind: "shortText", card: true }] as const;
  const touched: number[] = [];
  const api = fixture(undefined, (id) => touched.push(id), extras);
  const first = (await api.read()).tasks[0];
  assert.equal(first.legacyRef, null);
  const save = command({ ...first, legacyRef: "Value" });
  const receipt = await api.write(save);
  assert.equal(receipt.code, "applied");
  assert.equal(receipt.version, 2);
  receipt.version = 9;
  const again = await api.write({ ...save, requestId: save.requestId.toUpperCase() });
  assert.equal(again.version, 2);
  assert.equal((await api.write({ ...save, payload: save.payload + " " })).code, "request_id_conflict");
  const current = (await api.read()).tasks[0];
  const { legacyRef, ...older } = current;
  assert.equal(legacyRef, "Value");
  const edit = command({ ...current, title: "From an earlier app" });
  const old = { ...edit, payload: JSON.stringify({ ...older, title: "From an earlier app" }) };
  assert.equal((await api.write(old)).code, "applied");
  assert.equal((await api.write(edit)).code, "request_id_conflict");
  const after = (await api.read()).tasks[0];
  assert.equal(after.title, "From an earlier app");
  assert.equal(after.legacyRef, "Value");
  assert.equal((await api.write(command(current))).code, "version_conflict");
  assert.equal((await api.write(command({ ...after, legacyRef: null }))).code, "applied");
  assert.equal((await api.read()).tasks[0].legacyRef, null);
  assert.deepEqual(touched, [1, 1, 1]);
});

test("sample rejects invalid typed writes before checking version or replay and leaves the rows alone", async () => {
  const api = fixture();
  const before = await api.read();
  const first = before.tasks[0];
  const update = command(first);
  for (const patch of [
    { status: undefined },
    { priority: undefined },
    { projectId: undefined },
    { status: ["todo"] },
    { priority: ["normal"] },
    { id: 2147483648 },
    { version: -2 },
    { version: 2, title: "" },
    { memberId: 0 },
    { dueDate: "2027-02-29" },
    { other: true },
  ]) {
    assert.equal(
      (await api.write({ ...update, payload: JSON.stringify({ ...first, ...patch }) })).code,
      "invalid_request",
    );
  }
  const create = command({ ...emptyTask(1), title: "New" });
  for (const patch of [{ priority: undefined }, { status: undefined }, { id: null }, { version: 1 }]) {
    const payload = JSON.stringify({ ...JSON.parse(create.payload), ...patch });
    assert.equal((await api.write({ ...create, payload })).code, "invalid_request");
  }
  assert.equal(
    (
      await api.write({
        ...update,
        action: "delete",
        payload: JSON.stringify({ id: first.id, version: 1, other: true }),
      })
    ).code,
    "invalid_request",
  );
  assert.deepEqual(await api.read(), before);
  assert.equal((await api.write(update)).code, "applied");
  assert.equal((await api.write({ ...update, payload: "{}" })).code, "invalid_request");
});

test("cold reads retry for at most 90 seconds and stop on denial or exhaustion", async () => {
  let time = 0,
    wakes = 0,
    calls = 0;
  const cold = deployed(
    async (path) => {
      calls++;
      return calls < 3
        ? new Response(null, { status: 503 })
        : Response.json({ value: path === "/api/tasks" ? [] : [{ id: 1, name: "Board" }] });
    },
    async (ms) => {
      time += ms;
    },
    () => time,
  );
  assert.equal((await cold.read(() => wakes++)).projects.length, 1);
  assert.equal(wakes, 2);
  assert.equal(calls, 5);
  assert.equal(time, 3000);
  time = 0;
  const paused = deployed(
    async () => new Response(null, { status: 502 }),
    async (ms) => {
      time += ms;
    },
    () => time,
  );
  await assert.rejects(paused.read(), /waking/);
  assert.equal(time, 90000);
  for (const status of [401, 403, 429]) {
    let requests = 0;
    const blocked = deployed(async () => {
      requests++;
      return Response.json({ error: { code: "FREE_ALLOWANCE_EXHAUSTED" } }, { status });
    });
    await assert.rejects(blocked.read(), status === 429 ? /allowance/ : /access/);
    assert.equal(requests, 1);
  }
});

test("writes use the guard header and are sent once even if a response is lost", async () => {
  const c = command(emptyTask(1));
  const requests: RequestInit[] = [];
  const api = deployed(async (url, options) => {
    assert.equal(url, "/api/task-commands");
    requests.push(options!);
    throw new Error("lost");
  });
  await assert.rejects(api.write(c), /unknown/);
  assert.equal(requests.length, 1);
  assert.equal(new Headers(requests[0].headers).get("X-Board-Command"), "1");
  assert.deepEqual(JSON.parse(requests[0].body as string), c);
});
