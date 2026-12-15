// Runs the actual Functions worker with temporary values. Never uses a real OAuth code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { once } from "node:events";
import { resolve } from "node:path";

test("Node Functions host enforces state and collects only bounded metrics", { timeout: 90000 }, async () => {
  const lease = createServer();
  lease.listen(0, "127.0.0.1");
  await once(lease, "listening");
  const binding = lease.address();
  assert(binding && typeof binding !== "string");
  const { port } = binding;
  lease.close();
  await once(lease, "close");
  const origin = "https://workspace.example.org";
  const marker = randomBytes(32).toString("base64url");
  const env = {
    ...process.env,
    FUNCTIONS_WORKER_RUNTIME: "node",
    FUNCTIONS_CORE_TOOLS_TELEMETRY_OPTOUT: "1",
    DOTNET_CLI_TELEMETRY_OPTOUT: "1",
    AzureWebJobsSecretStorageType: "files",
    WORKSPACE_ORIGIN: origin,
    GITHUB_APP_CLIENT_ID: "Iv23SampleClient",
    GITHUB_APP_CLIENT_SECRET: marker,
    ENABLE_METRICS: "true",
    PAUSED_OPERATIONS: "",
    BUILD_VERSION: "loopback",
    APPLICATIONINSIGHTS_CONNECTION_STRING: "",
    APPINSIGHTS_INSTRUMENTATIONKEY: "",
  };
  const job = spawn(
    process.env.FUNC_EXE || "func",
    ["start", "--no-build", "--address", "127.0.0.1", "--port", String(port)],
    {
      cwd: resolve("services/auth"),
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  for (const stream of [job.stdout, job.stderr])
    stream.on("data", (chunk) => {
      output = (output + chunk).slice(-16000);
    });
  let failed = false;
  job.on("error", () => {
    failed = true;
  });
  async function post(path: string, data: unknown, site = origin) {
    return fetch("http://127.0.0.1:" + port + "/api/" + path, {
      method: "POST",
      headers: { origin: site, "content-type": "application/json" },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(2000),
    });
  }
  try {
    const pair = {
      challenge: randomBytes(32).toString("base64url"),
      random: randomBytes(32).toString("base64url"),
    };
    let ready: Response | undefined;
    for (let i = 0; i < 120 && job.exitCode === null && !failed; i++) {
      ready = await post("auth/github/begin", pair).catch(() => undefined);
      if (ready && ready.status !== 404 && ready.status !== 503) break;
      await delay(500);
    }
    if (ready?.status !== 200)
      throw Error(
        "Function unavailable (" +
          (ready?.status || job.exitCode || "start") +
          ") " +
          output.replaceAll(marker, "[test]").slice(-2000),
      );
    assert.match(ready.headers.get("cache-control") || "", /no-store/);
    const { state } = await ready.json();
    assert.equal(state.split(".")[1], pair.random);
    assert.equal((await post("auth/github/begin", pair, "https://different.example.org")).status, 403);
    assert.equal(
      (
        await post("auth/github/exchange", {
          code: "fake_code_1234",
          state,
          verifier: randomBytes(32).toString("base64url"),
        })
      ).status,
      403,
    );
    const metric = { v: 1, build: "loopback", action: "open", result: "pass", durationMs: 25, cause: "none" };
    assert.equal((await post("metrics", metric)).status, 204);
    assert.equal((await post("metrics", { ...metric, personal: marker })).status, 400);
    for (let i = 0; i < 60 && !output.includes('"metrics_rejected"'); i++) await delay(50);
    const messages = Array.from(output.matchAll(/sql_workspace (\{[^\r\n]*\})/g), (m) => JSON.parse(m[1]));
    assert.ok(messages.some((m) => m.action === "github_begin" && m.status === 200 && m.count === 1));
    assert.ok(messages.some((m) => m.action === "github_exchange" && m.status === 403));
    assert.ok(messages.some((m) => m.action === "metrics_rejected" && m.status === 400));
    assert.deepEqual(
      messages.find((m) => m.action === "open"),
      metric,
    );
    for (const value of [marker, pair.random, pair.challenge, state, "fake_code_1234", "personal"])
      assert(!output.includes(value));
  } finally {
    if (job.exitCode === null && !failed) {
      const closed = once(job, "exit");
      job.kill();
      await closed;
    }
  }
});
