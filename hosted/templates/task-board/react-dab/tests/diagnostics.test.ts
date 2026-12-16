import { test } from "node:test";
import assert from "node:assert/strict";
import { command, emptyTask, type Board, type Client, type Receipt } from "../dab/ui/src/data/board.ts";
import { BoardError } from "../dab/ui/src/data/runtime.ts";
import { diagnostics } from "../dab/ui/src/data/diagnostics.ts";

const row = { ...emptyTask(1), title: "Private task 840532" };
const board = { projects: [{ id: 1, name: "Private board" }], members: [], tasks: [row] };
const change = command(row);
const applied = { code: "applied", id: 840532, version: 1462 } as const;
const working: Client = { read: async () => board, write: async () => applied };

test("SQL activity contains only bounded outcomes and duration bands and never changes client behavior", async () => {
  let now = 0,
    waits = 0,
    refreshes = 0;
  const session = diagnostics(
    {
      async read(wait) {
        now += 2759;
        wait?.();
        return board;
      },
      async write(request) {
        assert.equal(request, change);
        now += 51000;
        return applied;
      },
    },
    () => now,
  );
  const unsubscribe = session.subscribe(() => {
    refreshes++;
  });
  const before = session.snapshot();
  assert.equal(
    await session.client.read(() => {
      waits++;
    }),
    board,
  );
  assert.equal(waits, 1);
  assert.equal(await session.client.write(change), applied);
  assert.equal(refreshes, 2);
  assert.deepEqual(before, []);
  assert.deepEqual(session.snapshot(), [
    { operation: "read", result: "loaded", duration: "1-5s", waited: true },
    { operation: "write", result: "applied", duration: "30-90s", waited: false },
  ]);
  const report = session.report(false, true);
  assert.deepEqual(JSON.parse(report), {
    schema: 1,
    environment: "app",
    screen: "verify",
    events: session.snapshot(),
  });
  assert.ok(!report.includes(change.requestId));
  assert.doesNotMatch(report, /Private|840532|1462|2759|51000|payload|https?:/);
  unsubscribe();
  session.clear();
  assert.equal(refreshes, 2);
  assert.equal(session.snapshot().length, 0);
  assert.deepEqual(JSON.parse(session.report(true, false)), {
    schema: 1,
    environment: "local-sql",
    screen: "board",
    events: [],
  });
});

test("record known failures, never exception text or arbitrary receipt fields", async () => {
  for (const [error, result] of [
    [new BoardError("allowance"), "allowance"],
    [new BoardError("read"), "invalid_response"],
    [new BoardError("access"), "access"],
    [new BoardError("waking"), "waking"],
    [new BoardError("__proto__"), "unknown"],
    [new BoardError("private-value"), "unknown"],
    [new Error("https://private-value.example"), "unknown"],
  ] as const) {
    const fail = async () => {
      throw error;
    };
    const session = diagnostics({ read: fail, write: fail });
    await assert.rejects(session.client.read(), (e) => e === error);
    assert.equal(session.snapshot()[0].result, result);
    await assert.rejects(session.client.write(change), (e) => e === error);
    assert.equal(session.snapshot()[1].result, result);
    assert.doesNotMatch(session.report(false, false), /private-value|__proto__|https?:/);
  }
  for (const code of [
    "access_denied",
    "version_conflict",
    "invalid_request",
    "request_id_conflict",
    "private-value",
    "loaded",
  ]) {
    const receipt = { ...applied, code } as Receipt;
    const session = diagnostics({ ...working, write: async () => receipt });
    assert.equal(await session.client.write(change), receipt);
    assert.equal(session.snapshot()[0].result, ["private-value", "loaded"].includes(code) ? "unknown" : code);
  }
});

test("keep the last 32 completions in this page only and drop pending outcomes on clear", async () => {
  const session = diagnostics(working);
  session.subscribe(() => {
    throw new Error("support pane unavailable");
  });
  await session.client.read();
  for (let i = 0; i < 32; i++) assert.equal(await session.client.write(change), applied);
  assert.equal(session.snapshot().length, 32);
  assert.ok(session.snapshot().every((event) => event.operation === "write"));
  assert.equal(diagnostics(working).snapshot().length, 0);
  const pending = Promise.withResolvers<Board>();
  const active = diagnostics({ ...working, read: () => pending.promise });
  await active.client.write(change);
  const inFlight = active.client.read();
  active.clear();
  await active.client.write(change);
  pending.resolve(board);
  assert.equal(await inFlight, board);
  assert.deepEqual(
    active.snapshot().map((event) => event.operation),
    ["write"],
  );
});
