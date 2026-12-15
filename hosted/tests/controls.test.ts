import { test } from "node:test";
import assert from "node:assert/strict";
import { available, check, ControlError, controls, pauses, switches } from "../packages/checks/controls.ts";

const hash = "sha256:" + "1".repeat(64);
const origin = "https://workspace.example.org";
const expected = { workspace: origin, starterHash: hash, build: "stage-123" };
const active = controls(hash, expected.build);
const issue = (issue: ControlError["issue"]) => (e: unknown) =>
  e instanceof ControlError && e.issue === issue;
test("release controls accept only named operations, including distinct migration and rollback choices", () => {
  for (const action of switches) {
    assert.doesNotThrow(() => check(active, action));
    assert.throws(() => check(controls(hash, expected.build, action), action), issue("paused"));
    assert.throws(() => check(controls(hash, expected.build, "package"), action), issue("paused"));
  }
  const paused = controls(hash, expected.build, "deploy, start");
  for (const action of ["create", "migrate", "update", "rollback", "start"] as const)
    assert.throws(() => check(paused, action), issue("paused"));
  for (const action of ["launch", "save", "verify", "agent", "github"] as const)
    assert.doesNotThrow(() => check(paused, action));
  check(controls(hash, expected.build, "migrate"), "rollback");
  for (const value of ["all", "create,create", "go", "update,", ",", "save,unrecognized"])
    assert.throws(() => pauses(value));
});
test("recheck every time without sending credentials or client data to the operator", async () => {
  let requests = 0;
  const send: typeof fetch = async (input, options) => {
    assert.equal(input, origin + "/controls.json");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.cache, "no-store");
    assert.equal(options?.referrerPolicy, "no-referrer");
    assert.equal(options?.credentials, "omit");
    assert.ok(!options?.body && !options?.headers);
    return Response.json(++requests === 1 ? active : controls(hash, expected.build, "create"));
  };
  await available(expected, "create", send);
  await assert.rejects(available(expected, "create", send), issue("paused"));
  assert.equal(requests, 2);
  await available({ workspace: origin, starterHash: hash }, "migrate", async () =>
    Response.json({ ...active, build: "new" }),
  );
  await assert.rejects(
    available(expected, "migrate", async () => Response.json({ ...active, build: "new" })),
    issue("outdated"),
  );
  await assert.rejects(
    available({ workspace: origin, starterHash: hash }, "create", async () =>
      Response.json({ ...active, starterHash: "sha256:" + "2".repeat(64) }),
    ),
    issue("outdated"),
  );
});
test("invalid, oversized, redirected, missing or unreachable controls never grant permission", async () => {
  for (const answer of [
    Response.json(null),
    Response.json({ ...active, paused: ["other"] }),
    Response.json({ ...active, unknown: true }),
    Response.json({ ...active, v: 2 }),
    Response.json({ ...active, build: "a".repeat(2100) }),
    new Response(JSON.stringify(active)),
    Response.redirect(origin + "/other"),
    new Response(null, { status: 404 }),
    new Response("invalid", { headers: { "content-type": "application/json" } }),
  ])
    await assert.rejects(
      available(expected, "save", async () => answer),
      issue("unavailable"),
    );
  await assert.rejects(
    available(expected, "save", async () => {
      throw Error("source private");
    }),
    issue("unavailable"),
  );
  for (const workspace of [
    "http://workspace.example.org",
    origin + "/app",
    "https://test@workspace.example.org",
    "data:,invalid",
  ]) {
    let called = false;
    await assert.rejects(
      available({ ...expected, workspace }, "save", async () => {
        called = true;
        return Response.json(active);
      }),
      issue("unavailable"),
    );
    assert.equal(called, false);
  }
});
