import { test } from "node:test";
import assert from "node:assert/strict";
import type { Files } from "../packages/contracts/index.ts";
import { starter } from "../scripts/starter.ts";
import { compare, combine, remoteRevision } from "../packages/github/compare.ts";
import { simulation, simulatedSlug, initRepo, commitFiles } from "../packages/rehearsal/github.ts";
import { apply, compile, getModel, modelPath } from "../packages/compiler/model.ts";

const base = starter();
const theme = "dab/ui/src/theme.css";
const rename = (name: string) => compile(base, { ...getModel(base), businessName: name });

test("three-way comparison combines disjoint source edits after explicit review", async () => {
  const mine = { ...base, [theme]: base[theme] + "/* draft */\n" };
  const latest = rename("Latest");
  const summary = compare(base, base, mine, latest);
  assert.deepEqual(summary.mine, [theme]);
  assert.deepEqual(summary.theirs, [modelPath]);
  assert.deepEqual(summary.overlaps, []);
  const merged = await combine(base, base, mine, latest, {});
  assert.equal(merged[theme], mine[theme]);
  assert.equal(getModel(merged).businessName, "Latest");
});
test("overlaps are choices and a stale draft cannot remove a remote field", async () => {
  const mine = rename("Here"),
    remote = rename("There");
  assert.deepEqual(compare(base, base, mine, remote).overlaps, [modelPath]);
  await assert.rejects(combine(base, base, mine, remote, {}), /conflict/);
  assert.deepEqual(await combine(base, base, mine, remote, { [modelPath]: "local" }), mine);
  assert.deepEqual(await combine(base, base, mine, remote, { [modelPath]: "remote" }), remote);
  const addition = compile(
    base,
    apply(getModel(base), {
      op: "addField",
      field: { id: "newAttribute", label: "New attribute", kind: "shortText", card: true },
    }),
  );
  await assert.rejects(combine(base, base, mine, addition, { [modelPath]: "local" }));
});
test("second-device import inspects a private project without writing or trusting altered scripts", async () => {
  const { world, api } = simulation({});
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug);
  assert.ok(installation);
  const connection = { api, owner, installation };
  const mock = await initRepo(world, "review");
  const expected = rename("On GitHub");
  mock.head = await commitFiles(mock, expected);
  const remote = await remoteRevision(connection, base, "review");
  assert.equal(remote.head, mock.head);
  assert.deepEqual({ ...remote.files }, expected);
  mock.head = await commitFiles(mock, { ...expected, "package.json": "{}" });
  await assert.rejects(remoteRevision(connection, base, "review", remote), /integrity/);
  assert.equal(mock.runs.length, 0);
});

function add(files: Files, id: string, label = id) {
  return compile(
    files,
    apply(getModel(files), { op: "addField", field: { id, label, kind: "shortText", card: true } }),
  );
}

test("an approved combination keeps the GitHub column order, independent settings, edits and new local fields", async () => {
  const previous = add(base, "company", "Company");
  const theirs = add(previous, "reference", "Reference");
  const mine = add(previous, "codeName", "Code name");
  const l = getModel(mine);
  const r = getModel(theirs);
  l.businessName = "Browser rename";
  l.showDue = false;
  l.fields[0].card = false;
  r.theme = "grape";
  r.fields[0].label = "Business";
  const local = compile({ ...mine, [theme]: mine[theme] + "/* Edited here */\n" }, l);
  const latest = compile(theirs, r);
  const snapshot = structuredClone([local, latest]);
  const { overlaps, model } = compare(base, previous, local, latest);
  assert.deepEqual(overlaps, [modelPath]);
  assert.equal(model?.allowLocal, false);
  assert.ok(model?.combined);
  assert.equal(model.combined[theme], latest[theme]);
  const merged = await combine(base, previous, local, latest, { [modelPath]: "combined" });
  const m = getModel(merged);
  assert.equal(m.businessName, l.businessName);
  assert.equal(m.theme, "grape");
  assert.equal(m.showDue, false);
  assert.deepEqual(m.fields, [{ ...r.fields[0], card: false }, r.fields[1], l.fields[1]]);
  assert.equal(merged[theme], local[theme]);
  assert.equal(merged[modelPath], model.combined[modelPath]);
  assert.equal(merged["db/migrations/0003_reference.sql"], latest["db/migrations/0003_reference.sql"]);
  assert.equal(merged["db/migrations/0003_codeName.sql"], undefined);
  assert.match(merged["db/migrations/0004_codeName.sql"], /codeName/);
  assert.match(merged["db/generated/task-command.sql"], /reference/);
  assert.match(merged["db/generated/task-command.sql"], /codeName/);
  assert.deepEqual([local, latest], snapshot);
  await assert.rejects(combine(base, previous, local, latest, {}), /conflict/);
  await assert.rejects(combine(base, previous, local, latest, { [modelPath]: "local" }), /conflict/);
  const usingRemote = await combine(base, previous, local, latest, { [modelPath]: "remote" });
  assert.equal(usingRemote[modelPath], latest[modelPath]);
  assert.equal(usingRemote[theme], local[theme]);
});

test("a shared new field is kept once, conflicting edits require a choice and existing columns remain immutable", async () => {
  const left = add(rename("New name"), "tracking");
  const right = add(base, "tracking");
  const same = await combine(base, base, left, right, { [modelPath]: "combined" });
  assert.deepEqual(getModel(same).fields, getModel(right).fields);
  assert.equal(getModel(same).businessName, "New name");
  const invalid = { ...right, [modelPath]: "{" };
  const cap = Array.from({ length: 11 }, (_, i) => "field" + i).reduce(addOne, base);
  function addOne(files: Files, id: string) {
    return add(files, id);
  }
  for (const [previous, local, latest, issue] of [
    [base, rename("Here"), rename("There"), "setting"],
    [base, left, add(base, "tracking", "Other label"), "columns"],
    [base, left, add(base, "Tracking", "Different"), "columns"],
    [base, left, add(base, "other", "TRACKING"), "columns"],
    [base, invalid, right, "invalid"],
    [cap, add(cap, "local"), add(cap, "github"), "columns"],
    [right, rename("Discard saved field"), add(right, "next"), "invalid"],
  ] as const) {
    const plan = compare(base, previous, local, latest);
    assert.equal(plan.model?.issue, issue);
    assert.equal(plan.model?.combined, undefined);
    await assert.rejects(combine(base, previous, local, latest, { [modelPath]: "combined" }), /conflict/);
  }
  const changedType = getModel(right);
  changedType.fields[0].kind = "date";
  assert.equal(compare(base, right, compile(right, changedType), add(right, "next")).model?.issue, "invalid");
  assert.throws(() => compare(base, base, left, invalid));
  const own = { ...base, [theme]: "/* mine */" };
  const other = { ...base, [theme]: "/* theirs */" };
  await assert.rejects(combine(base, base, own, other, { [theme]: "combined" }), /conflict/);
});
