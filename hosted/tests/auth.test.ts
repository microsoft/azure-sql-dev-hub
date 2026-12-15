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
  assert.deepEqual(events, [metric]);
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
