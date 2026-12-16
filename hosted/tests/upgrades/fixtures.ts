import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
import { compile, getModel } from "../../packages/compiler/model.ts";
import { fingerprint } from "../../packages/github/upgrade.ts";
import { previousStarters } from "../../packages/contracts/previous.ts";
import { workflowPin } from "../../packages/azure/workflow.ts";
import { simulation, simulatedSlug } from "../../packages/rehearsal/github.ts";
import { save, prepareSave } from "../../packages/github/repository.ts";

// Read only tracked bytes from a reviewed commit. No checkout or package
// scripts from a previous version are ever run.
export async function historyFixture(revision: string) {
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.ok(Object.hasOwn(previousStarters, revision));
  const archive = execFileSync("git", [
    "-C",
    "..",
    "archive",
    "--format=zip",
    revision + ":hosted/templates/task-board/react-dab",
  ]);
  const previous = Object.fromEntries(
    Object.entries(unzipSync(archive))
      .filter(([path]) => !path.endsWith("/"))
      .map(([path, bytes]) => [path, strFromU8(bytes).replaceAll("\r\n", "\n")]),
  );
  assert.equal(await fingerprint(previous), previousStarters[revision].source);
  assert.equal(workflowPin(previous), previousStarters[revision].workflow);
  const records = compile(previous, {
    ...getModel(previous),
    businessName: "Earlier board",
    fields: [{ id: "campaign", label: "Campaign", kind: "shortText", card: true }],
  });
  const files = {
    ...records,
    "dab/ui/src/theme.css": records["dab/ui/src/theme.css"] + "\n/* Preserved edit */\n",
  };
  const { api, world } = simulation({ delay: 0 });
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug);
  assert.ok(installation);
  const connection = { api, owner, installation };
  const first = await prepareSave(previous, files, owner, "earlier-board");
  const saved = await save(connection, previous, undefined, first, async () => {});
  return { connection, world, previous, saved };
}
