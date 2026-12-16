import { test } from "node:test";
import assert from "node:assert/strict";
import { canonical } from "../packages/contracts/index.ts";
import { packageStarter } from "../scripts/starter.ts";
import { loadStarter, StarterError } from "../apps/web/starter-loader.ts";

test("the starter stream measures decoded bytes, verifies the expected manifest and omits referrers", async () => {
  const { manifest, files, hash } = await packageStarter();
  const bytes = new TextEncoder().encode(canonical({ manifest, files }));
  const send: typeof fetch = async (url, options) => {
    assert.equal(url, "/starter.json");
    assert.equal(options?.referrerPolicy, "no-referrer");
    assert.equal(options?.credentials, "omit");
    assert.equal(options?.redirect, "error");
    assert.ok(options?.signal);
    return new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 241) controller.enqueue(bytes.slice(i, i + 241));
          controller.close();
        },
      }),
      { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Length": "42" } },
    );
  };
  assert.deepEqual(await loadStarter(hash, bytes.length, send), files);
  const bad = (cause: string) => (e: unknown) => e instanceof StarterError && e.cause === cause;
  await assert.rejects(loadStarter(hash, bytes.length + 1, send), bad("integrity"));
  await assert.rejects(loadStarter("wrong", bytes.length, send), bad("integrity"));
  await assert.rejects(
    loadStarter(hash, 2, async () => new Response("[]")),
    bad("unavailable"),
  );
  await assert.rejects(
    loadStarter(hash, 2, async () => {
      throw new Error("private");
    }),
    bad("network"),
  );
});
test("stop reading an oversized starter immediately and leave its text out of the error", async () => {
  let cancelled = false;
  const reply = new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"name":"private"}'));
      },
      cancel() {
        cancelled = true;
      },
    }),
    { headers: { "content-type": "application/json" } },
  );
  await assert.rejects(
    loadStarter("expected", 3, async () => reply),
    (e) => e instanceof StarterError && e.cause === "integrity" && !JSON.stringify(e).includes("private"),
  );
  assert.ok(cancelled);
});
