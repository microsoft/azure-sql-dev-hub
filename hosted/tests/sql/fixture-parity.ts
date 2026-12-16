import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  prepare,
  runSample,
  scenarios,
  startingRow,
  startEditing,
  type Scenario,
} from "../../packages/preview-data/commands.ts";
import {
  command,
  emptyTask,
  type Command,
  type Field,
  type Receipt,
} from "../../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import { fixture, sample } from "../../templates/task-board/react-dab/dab/ui/src/data/fixture.ts";
import { deployed } from "../../templates/task-board/react-dab/dab/ui/src/data/runtime.ts";

// Exercise one disposable task after the upgrade test has advanced the SQL
// identity. Match IDs for this comparison only. Never infer the next ID in an app.
export async function compareCommands(
  origin: string,
  principal: Record<string, string>,
  schema: Field[],
  nextId: number,
) {
  const state = sample();
  state.nextId = nextId;
  const local = fixture(state, undefined, schema);
  let status = 0;
  let wire: unknown;
  const remote = deployed(async (path, init) => {
    assert.equal(path, "/api/task-commands");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("X-Board-Command"), "1");
    for (const [name, value] of Object.entries({ ...principal, origin })) headers.set(name, value);
    const response = await fetch(origin + path, { ...init, headers });
    status = response.status;
    wire = await response.clone().json();
    return response;
  });
  async function current() {
    return (await local.read()).tasks.find((item) => item.id === nextId);
  }
  async function verify(change: Command, expected: Receipt, id: number, row: unknown) {
    status = 0;
    wire = undefined;
    const actual = await remote.write(change);
    assert.equal(status, 201, "inspect the command receipt even for an HTTP success");
    assert.deepEqual((wire as { value: unknown }).value, [expected]);
    assert.deepEqual(actual, expected);
    const get = await fetch(origin + "/api/tasks?$filter=id%20eq%20" + id, { headers: principal });
    assert.equal(get.status, 200);
    assert.deepEqual((await get.json()).value, row ? [row] : []);
  }
  async function compare(change: Command, code: Receipt["code"]) {
    const expected = await local.write(change);
    assert.equal(expected.code, code);
    await verify(change, expected, nextId, await current());
  }
  const initial = {
    ...emptyTask(1, schema),
    title: "New row · 🌱",
    customerRef: "Référence",
    renewal: "2028-02-29",
    approved: false,
    score: 0,
    estimate: "9999999999999999.99",
  };
  const create = command(initial, false, schema);
  await compare(create, "applied");
  await compare({ ...create, requestId: create.requestId.toUpperCase() }, "applied");
  await compare({ ...create, payload: create.payload + " " }, "request_id_conflict");
  await compare({ ...create, payload: "{}" }, "invalid_request");
  const created = (await current())!;
  assert.equal(created.id, nextId);
  assert.equal(created.estimate, "9999999999999999.99");
  const match = await fetch(
    origin + "/api/tasks?$filter=estimate%20eq%20'9999999999999999.99'&$select=id,estimate",
    { headers: principal },
  );
  assert.equal(match.status, 200);
  assert.deepEqual((await match.json()).value, [{ id: nextId, estimate: created.estimate }]);
  const update = command(
    { ...created, title: "Review", approved: true, score: -2147483648, estimate: "-0.1" },
    false,
    schema,
  );
  for (const patch of [
    { status: undefined },
    { priority: undefined },
    { version: 0 },
    { dueDate: "2027-02-29" },
    { score: 2147483648 },
    { estimate: 1.25 },
    { estimate: "7.001" },
    { estimate: "10000000000000000.00" },
    { estimate: "00.01" },
    { approved: "true" },
    { memberId: 500 },
  ]) {
    await compare({ ...update, payload: JSON.stringify({ ...created, ...patch }) }, "invalid_request");
  }
  await compare(update, "applied");
  await compare(update, "applied");
  await compare({ ...update, requestId: randomUUID() }, "version_conflict");
  const newer = (await current())!;
  const older = Object.fromEntries(
    Object.entries(newer).filter(([key]) => !schema.some((field) => field.id === key)),
  );
  const fromOlder: Command = {
    action: "update",
    requestId: randomUUID(),
    payload: JSON.stringify({ ...older, title: "Older UI" }),
  };
  await compare(fromOlder, "applied");
  const kept = (await current())!;
  assert.equal(kept.customerRef, "Référence");
  assert.equal(kept.approved, true);
  assert.equal(kept.estimate, "-0.10");
  await compare(
    command(
      { ...kept, customerRef: null, renewal: null, approved: null, score: null, estimate: null },
      false,
      schema,
    ),
    "applied",
  );
  assert.equal((await current())!.estimate, null);
  await compare(command(kept, true), "version_conflict");
  const remove = command((await current())!, true);
  await compare(remove, "applied");
  await compare(remove, "applied");
  await compare(update, "applied");
  await compare({ ...remove, requestId: randomUUID() }, "version_conflict");
  assert.equal(await current(), undefined);

  // A distinct untouched seed row for every scenario keeps the same initial
  // state as the browser dialog. Execute the exact displayed command bytes.
  const { board } = sample();
  let id = 21;
  for (const scenario of Object.keys(scenarios) as Scenario[]) {
    const row = startingRow(schema, board, id++);
    const form = {
      ...startEditing(row),
      title: "Read back an example · 🌿",
      memberId: "",
      dueDate: "",
      score: "0",
      estimate: "9007199254740993.01",
      renewal: "2028-02-29",
      approved: "false",
      customerRef: "Réf. 5",
    };
    const plan = prepare(board, schema, row, form, "update", scenario);
    assert.ok(plan);
    const trial = await runSample(schema, plan);
    for (const turn of trial.turns) await verify(turn.input, turn.receipt, row.id, turn.row);
  }
}
