import { test } from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { archive, fileIndex } from "../packages/contracts/integrity.ts";
import { starter } from "../scripts/starter.ts";
import { desktopStarter } from "../scripts/desktop-starter.mjs";

test("the VS Code reference includes every original download entry, with the same bytes", async () => {
  const zip = unzipSync(archive(starter()));
  const files = Object.fromEntries(Object.entries(zip).map(([path, bytes]) => [path, strFromU8(bytes)]));
  const expected = Object.fromEntries((await fileIndex(files)).map((entry) => [entry.path, entry.digest]));
  assert.deepEqual(
    desktopStarter(),
    expected,
    "Review the paths in scripts/desktop-starter.mjs and export again",
  );
});
