import { test } from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { canonical, digest, is, parse, release, sha256 } from "../packages/contracts/index.ts";
import { archive, checkFiles, fileIndex, verifyPackage } from "../packages/contracts/integrity.ts";

test("canonical data and digests are independent of key ordering and preserve Unicode", async () => {
  assert.equal(canonical({ b: [true, -0, "£"], a: null }), '{"a":null,"b":[true,0,"£"]}');
  assert.equal(await digest({ π: 1, a: 2 }), await digest({ a: 2, π: 1 }));
  assert.equal(
    await sha256("abc"),
    "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  for (const value of [NaN, undefined, Infinity, "\ud800", new Date(), Array(2)]) {
    assert.throws(() => canonical(value));
  }
});

test("load only the shipped release and detect a change, revoked release or missing entry", async () => {
  const files = { "src/tasks.tsx": "Hello 🏁", "model/app.json": "{}" };
  const manifest = parse("PackageManifest", {
    schema: 1,
    release,
    workspace: "1",
    compiler: "1.0.0",
    dab: "2.1.5",
    esbuild: "0.28.2",
    monaco: "0.55.1",
    revoked: false,
    files: await fileIndex(files),
  });
  const key = await digest(manifest);
  assert.deepEqual((await verifyPackage({ files, manifest }, key)).files, files);
  for (const replacement of [
    { ...files, other: "1" },
    { ...files, "src/tasks.tsx": "Bye" },
    { "model/app.json": "{}" },
  ]) {
    await assert.rejects(verifyPackage({ files: replacement, manifest }, key));
  }
  await assert.rejects(verifyPackage({ files, manifest }, "unknown"));
  manifest.revoked = true;
  await assert.rejects(verifyPackage({ files, manifest }, await digest(manifest)));
});

test("bound projects, reject unsafe paths, and produce reproducible ZIPs", () => {
  for (const name of [
    "../x",
    "foo/../x",
    "/tmp",
    "C:/src",
    "x\\y",
    "foo//src",
    "x/.git/hooks",
    ".env.local",
    "a.",
    "aux",
    "constructor",
  ]) {
    assert.throws(() => checkFiles({ [name]: "x" }));
  }
  for (const invalid of [{ a: "a", A: "b" }, { a: 3 }, { a: "☀".repeat(200000) }, {}])
    assert.throws(() => checkFiles(invalid));
  const zip = archive({ z: "🌿", a: "test" });
  assert.deepEqual(zip, archive({ a: "test", z: "🌿" }));
  assert.equal(strFromU8(unzipSync(zip).z), "🌿");
});

test("preview messages are closed, bounded and versioned", () => {
  const msg = { v: 1, type: "selection", slotId: "card", modelId: "tasks" };
  assert.ok(is("PreviewMessage", msg));
  for (const extra of [
    { v: 2 },
    { type: "publish" },
    { slotId: "other" },
    { url: "https://example.org" },
    { modelId: "x".repeat(100) },
  ]) {
    assert.equal(is("PreviewMessage", { ...msg, ...extra }), false);
  }
  assert.equal(
    is("PreviewMessage", { v: 1, type: "request", method: "GET", path: "/api/auth", status: 200 }),
    false,
  );
});

test("agent and release records reject authority and unknown fields", () => {
  const operation = {
    schema: 1,
    requestId: "rq_" + "a".repeat(32),
    repoId: "123",
    baseSha: "a".repeat(40),
    provider: "codex",
    launchMode: "guided",
    state: "handoff",
    source: "local",
    retry: "none",
    observedAt: new Date().toISOString(),
  };
  assert.ok(is("AgentOperation", operation));
  for (const extra of [{ token: "private" }, { state: "published" }, { repoId: 123 }, { baseSha: "short" }])
    assert.ok(!is("AgentOperation", { ...operation, ...extra }));
  for (const kind of ["Proposal", "AgentRequest", "PublishPlan", "Receipt", "CheckRecord"] as const)
    assert.throws(() => parse(kind, operation));
});
