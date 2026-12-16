import { test } from "node:test";
import assert from "node:assert/strict";
import { testHosts } from "../scripts/test-hosts.ts";

test("accept exactly the configured test sites, including nonadjacent ports", () => {
  const a = "http://127.0.0.1:5931",
    b = "http://127.0.0.1:5951";
  const local = testHosts({ WORKSPACE_ORIGIN: a, PREVIEW_ORIGIN: b });
  assert.ok(local.includes(a + "/starter.json"));
  assert.ok(local.includes(b + "/?sample"));
  for (const other of [
    "http://127.0.0.1:4173/",
    "http://127.0.0.1:5932/",
    a + "1/",
    a + "@example.org/",
    "http://other@127.0.0.1:5931/",
    "https://127.0.0.1:5931/",
    "blob:" + a + "/id",
  ])
    assert.equal(local.includes(other), false);
  assert.equal(testHosts({}).workspace, "http://127.0.0.1:4173");
  assert.equal(testHosts({}).preview, "http://127.0.0.1:4174");
  for (const [WORKSPACE_ORIGIN, PREVIEW_ORIGIN] of [
    [a, a],
    [a, b + "/preview"],
    ["https://one.example", "https://two.example"],
    ["http://localhost:4173", b],
    [a, "https://preview.example"],
    [a, "http://127.0.0.1:65536"],
    [a, "http://127.0.0.1:0"],
  ]) {
    assert.throws(() => testHosts({ WORKSPACE_ORIGIN, PREVIEW_ORIGIN }));
  }
});
