import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { gateway } from "../services/auth/src/gateway.ts";

const environment = {
  origin: "https://workspace.example.org",
  appId: "Iv23SampleClient",
  secret: randomBytes(32).toString("hex"),
  build: "test-123",
  metrics: true,
};
const secret = () => randomBytes(32).toString("base64url");
const random = secret(),
  verifier = secret(),
  code = secret();
const challenge = createHash("sha256").update(verifier).digest("base64url");
const req = (input: unknown, extra: Record<string, string> = {}) =>
  new Request(environment.origin, {
    method: "POST",
    headers: {
      Origin: environment.origin,
      "Content-Type": "application/json",
      "Sec-Fetch-Site": "same-origin",
      ...extra,
    },
    body: JSON.stringify(input),
  });

test("the exchange binds state to S256, the exact callback and owner application, returning no refresh credential", async () => {
  const records: unknown[] = [];
  const session = {
    access_token: secret(),
    expires_in: 28800,
    refresh_token: secret(),
    token_type: "bearer",
  };
  const send = gateway(environment, async (url, init) => {
    assert.equal(url, "https://github.com/login/oauth/access_token");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.method, "POST");
    assert.deepEqual(Object.fromEntries(init!.body as URLSearchParams), {
      client_id: environment.appId,
      client_secret: environment.secret,
      code,
      code_verifier: verifier,
      redirect_uri: environment.origin + "/github.html",
    });
    return Response.json(session);
  });
  const start = await send("begin", req({ random, challenge }), (e) => records.push(e));
  assert.equal(start.status, 200);
  const state = start.jsonBody!.state as string;
  assert.equal(state.split(".")[1], random);
  const reply = await send("exchange", req({ state, code, verifier }), (e) => records.push(e));
  assert.equal(reply.status, 200);
  assert.match(reply.headers["Cache-Control"], /no-store/);
  assert.deepEqual(reply.jsonBody, { token: session.access_token, expiresIn: 28800 });
  const observed = JSON.stringify(records);
  for (const forbidden of [
    environment.secret,
    challenge,
    verifier,
    code,
    state,
    session.access_token,
    session.refresh_token,
  ])
    assert(!observed.includes(forbidden));
});

test("reject wrong origin, type, intent, challenge, state and stale attempts before a network call", async () => {
  let time = Date.now(),
    calls = 0;
  const send = gateway(
    environment,
    async () => {
      calls++;
      throw Error();
    },
    () => time,
  );
  const pair = { challenge, random };
  const badHeaders: Record<string, string>[] = [
    { Origin: "null" },
    { Origin: environment.origin + "/" },
    { Origin: "https://other.example.org" },
    { "Sec-Fetch-Site": "cross-site" },
  ];
  for (const headers of badHeaders) {
    assert.equal((await send("begin", req(pair, headers))).status, 403);
  }
  assert.equal((await send("begin", req(pair, { "Content-Type": "text/plain" }))).status, 415);
  assert.equal((await send("begin", req({ ...pair, personal: "x".repeat(3000) }))).status, 400);
  assert.equal((await send("begin", req({ ...pair, context: "agent" }))).status, 400);
  assert.equal((await send("begin", new Request(environment.origin))).status, 405);
  const state = (await send("begin", req(pair))).jsonBody!.state as string;
  const data = { state, verifier, code };
  for (const bad of [
    { state: "wrong" },
    { verifier: secret() },
    { state: state + ".trailing" },
    { state: state.replace(random, secret()) },
    { redirect_uri: "https://other.example.org" },
  ]) {
    assert((await send("exchange", req({ ...data, ...bad }))).status >= 400);
  }
  time += 601000;
  assert.equal((await send("exchange", req(data))).status, 403);
  assert.equal(calls, 0);
  assert.equal((await gateway({ ...environment, secret: "" })("begin", req(pair))).status, 503);
});

test("sanitize denial, timeouts, invalid provider responses and non-expiring grants", async () => {
  for (const [status, handler] of [
    [401, () => Response.json({ error: "bad_verification_code", error_description: code })],
    [502, () => Response.json({ access_token: secret(), token_type: "bearer" })],
    [
      502,
      () => {
        throw new Error("untrusted " + code);
      },
    ],
    [429, () => new Response(code, { status: 429 })],
    [503, () => Response.json({ error: "incorrect_client_credentials" })],
  ] as const) {
    const send = gateway(environment, async () => handler());
    const state = (await send("begin", req({ challenge, random }))).jsonBody!.state;
    const reply = await send("exchange", req({ state, code, verifier }));
    assert.equal(reply.status, status);
    assert(!JSON.stringify(reply).includes(code));
  }
});

test("metrics require explicit deployment opt-in and closed dimensions including an exact build version", async () => {
  const events: unknown[] = [];
  const send = gateway(environment);
  const metric = {
    v: 1,
    action: "deploy",
    result: "fail",
    cause: "network",
    durationMs: 400,
    build: environment.build,
  };
  const log = (event: unknown) => events.push(event);
  assert.equal((await send("metrics", req(metric), log)).status, 204);
  for (const patch of [
    { message: "name" },
    { build: "other" },
    { cause: code },
    { durationMs: 1.3 },
    { url: "https://example.com" },
  ])
    assert.equal((await send("metrics", req({ ...metric, ...patch }), log)).status, 400);
  assert.equal((await gateway({ ...environment, metrics: false })("metrics", req(metric), log)).status, 404);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], metric);
  assert.equal((events[1] as Record<string, unknown>).action, "metrics_rejected");
  assert.ok(!JSON.stringify(events).includes(code));
});

test("bound per-worker intake without retaining caller identifiers", async () => {
  let now = Date.now();
  const send = gateway(environment, undefined, () => now);
  for (let count = 0; count < 300; count++)
    assert.equal((await send("begin", req({ random, challenge }))).status, 200);
  assert.equal((await send("begin", req({ random, challenge }))).status, 429);
  now += 60000;
  assert.equal((await send("begin", req({ random, challenge }))).status, 200);
});

test("the Function independently rejects new authorization and code exchange during a GitHub pause", async () => {
  let calls = 0;
  const send = gateway({ ...environment, pauseGitHub: true }, async () => {
    calls++;
    return Response.json({});
  });
  for (const route of ["begin", "exchange"] as const) {
    const result = await send(route, req({ challenge, random }));
    assert.equal(result.status, 503);
    assert.deepEqual(result.jsonBody, { error: "paused" });
  }
  assert.equal(calls, 0);
});

test("reserve capacity before reading and keep metrics and sign-in requests independent", async () => {
  const service = gateway(environment);
  const events: Array<Record<string, unknown>> = [];
  const record = (entry: object) => events.push({ ...entry });
  const starts = Array.from({ length: 44 }, () => service("begin", req({ challenge, random }), record));
  const m = {
    v: 1,
    build: environment.build,
    action: "compile",
    durationMs: 87,
    result: "pass",
    cause: "none",
  };
  const metrics = Array.from({ length: 12 }, () => service("metrics", req(m), record));
  const replies = await Promise.all([...starts, ...metrics]);
  assert.equal(replies.filter((r) => r.status === 200).length, 32);
  assert.equal(replies.filter((r) => r.status === 204).length, 8);
  assert.equal(replies.filter((r) => r.status === 429).length, 16);
  assert.deepEqual(
    events.filter((e) => e.action === "github_begin" && e.status === 429).map((e) => e.count),
    [1, 10],
  );
  assert.ok(events.filter((e) => e.action === "compile").every((e) => e.durationMs === 100));
  assert.ok(!JSON.stringify(events).includes(random));
  assert.equal((await service("begin", req({ challenge, random }))).status, 200);
});
test("oversized provider reply fails without disclosing its contents or accepting a token", async () => {
  const events: unknown[] = [];
  const bearer = secret();
  const send = gateway(environment, async () =>
    Response.json({
      access_token: bearer,
      refresh_token: "x".repeat(18000),
      token_type: "bearer",
      expires_in: 3600,
    }),
  );
  const state = (await send("begin", req({ challenge, random }))).jsonBody!.state;
  const reply = await send("exchange", req({ code, state, verifier }), (e) => events.push(e));
  assert.equal(reply.status, 502);
  assert.equal((events[0] as Record<string, unknown>).cause, "provider");
  assert.ok(!JSON.stringify([reply, events]).includes(bearer));
});
