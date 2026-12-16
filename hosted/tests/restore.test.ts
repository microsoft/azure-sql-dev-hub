import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { archive } from "../packages/contracts/integrity.ts";
import { readArchive, zipLimit } from "../packages/contracts/read-archive.ts";
import { inspectProject } from "../packages/github/restore.ts";
import { modelPath, cardPath } from "../packages/compiler/model.ts";
import { starter } from "../scripts/starter.ts";
import { exportedBoard } from "./restore-fixture.ts";

const base = starter();
const dos = { level: 6, mtime: new Date(2000, 0, 1) } as const;

test("read only workspace ZIP bytes, including Unicode, empty files, and a sliced buffer", async () => {
  const files = { "a.ts": "\ufeffconst name = '今日'", "b.ts": "", "c.json": "a".repeat(512 * 1024) };
  const bytes = archive(files);
  const larger = new Uint8Array(bytes.length + 8);
  larger.set(bytes, 4);
  assert.deepEqual({ ...(await readArchive(larger.subarray(4, bytes.length + 4))) }, files);
  assert.deepEqual({ ...(await readArchive(archive(base))) }, { ...base });
});

test("reject malformed and ambiguous archives before using their contents", async () => {
  const bytes = archive({ "a.ts": "abc", "b.ts": "def" });
  const end = bytes.length - 22;
  const index = new DataView(bytes.buffer).getUint32(end + 16, true);
  for (const offset of [
    0,
    4,
    6,
    8,
    10,
    14,
    18,
    22,
    26,
    28,
    30,
    34,
    index,
    index + 8,
    index + 14,
    index + 28,
    index + 30,
    index + 38,
    index + 42,
    index + 46,
    end,
    end + 4,
    end + 8,
    end + 12,
    end + 16,
    end + 20,
  ]) {
    const other = bytes.slice();
    other[offset] ^= 1;
    await assert.rejects(readArchive(other), "offset " + offset);
  }
  const both = (at: number, value: number) => {
    const result = bytes.slice();
    const v = new DataView(result.buffer);
    v.setUint32(at, value, true);
    v.setUint32(index + at + 2, value, true);
    return result;
  };
  for (const invalid of [
    bytes.subarray(1),
    bytes.slice(0, -1),
    new Uint8Array(),
    new Uint8Array(zipLimit + 1),
    both(14, 0),
    both(10, 0),
    both(18, 0xffffffff),
    both(22, 0xffffffff),
    both(22, 2),
    both(22, 4),
    zipSync({ "a.ts": strToU8("x") }, { ...dos, level: 0 }),
    zipSync({ "a.ts": new Uint8Array([0xff]) }, dos),
    zipSync({ "a.ts": strToU8("\0") }, dos),
    zipSync({ "a.ts": strToU8("x"), "A.ts": strToU8("y") }, dos),
    zipSync({ "b.ts": strToU8("x"), "a.ts": strToU8("y") }, dos),
    zipSync({ "large.ts": new Uint8Array(512 * 1024 + 1) }, dos),
    zipSync(
      Object.fromEntries(
        Array.from({ length: 201 }, (_, i) => ["a" + String(i).padStart(3, "0"), strToU8("file")]),
      ),
      dos,
    ),
    zipSync(
      Object.fromEntries(
        Array.from({ length: 11 }, (_, i) => ["b" + String(i).padStart(3, "0"), new Uint8Array(512 * 1024)]),
      ),
      dos,
    ),
  ])
    await assert.rejects(readArchive(invalid));
  for (const path of [
    "../a.ts",
    "/a.ts",
    "dir\\a.ts",
    "a//b.ts",
    ".git/x",
    ".env",
    "constructor/x",
    "prototype/x",
    "__proto__/x",
    "a./x",
    "abc/",
    "node_modules/x",
    "a".repeat(181),
  ]) {
    await assert.rejects(readArchive(zipSync({ [path]: strToU8("x") }, dos)), path);
  }
});

test("stop expanding a compressed file when its declared byte count is reached", async () => {
  const input = archive({ "x.ts": "a".repeat(512 * 1024) });
  const view = new DataView(input.buffer);
  const index = view.getUint32(input.length - 6, true);
  view.setUint32(22, 10, true);
  view.setUint32(index + 24, 10, true);
  await assert.rejects(readArchive(input));
});

test("a saved desktop ZIP restores only source and regenerated files", async () => {
  const { files, saved, receipt, bytes } = await exportedBoard();
  const result = await inspectProject(base, bytes);
  assert.deepEqual(result, { review: { files, updated: [], hasRequest: true, hasReceipt: true } });
  assert.doesNotMatch(JSON.stringify(result), /operation_1234|private-project|rq_[a-f0-9]{32}/);
  const path = ".azuresql/receipt.json";
  for (const patch of [{ digest: "sha256:" + "0".repeat(64) }, { extra: "value" }, { release: "other" }]) {
    assert.deepEqual(
      await inspectProject(
        base,
        archive({ ...saved.files, [path]: JSON.stringify({ ...receipt, ...patch }, null, 2) + "\n" }),
      ),
      { problem: "integrity" },
    );
  }
  const formatted = { ...files, [modelPath]: JSON.stringify(JSON.parse(files[modelPath])) + "\n" };
  const draft = await inspectProject(base, archive(formatted));
  assert.deepEqual(draft, {
    review: { files: formatted, updated: [], hasRequest: false, hasReceipt: false },
  });
});

test("an intact ZIP does not qualify unknown projects, edited automation, credentials or broken models", async () => {
  for (const name of [
    "package.json",
    ".github/workflows/verify.yml",
    "db/grants.sql",
    "scripts/other.ts",
    "README.md",
    "db/generated/views.sql",
    ".azuresql/receipt.json",
    "BRIEF.md",
  ]) {
    const input = archive({ ...base, [name]: "changed" });
    assert.deepEqual(await inspectProject(base, input), { problem: "integrity" }, name);
  }
  assert.deepEqual(await inspectProject(base, archive({ ...base, [modelPath]: "{" })), {
    problem: "validation",
  });
  assert.deepEqual(await inspectProject(base, archive({ ...base, [cardPath]: "// Password=examplevalue" })), {
    problem: "policy",
  });
  assert.deepEqual(await inspectProject(base, new Uint8Array()), { problem: "invalid" });
});
