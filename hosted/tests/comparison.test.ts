import { test } from "node:test";
import assert from "node:assert/strict";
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
