import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse, release } from "../packages/contracts/index.ts";

test("Hub offers only the packaged preview and makes no cloud claim", () => {
  const descriptor = parse(
    "BrowserDescriptor",
    JSON.parse(readFileSync("../_data/sqlapp/browser.json", "utf8")),
  );
  assert.equal(descriptor.items[0].variants[0].release, release);
  assert.deepEqual(descriptor.items[0].variants[0].targets, []);
});
