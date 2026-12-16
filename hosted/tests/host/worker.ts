// Runs the actual Functions worker with temporary values. Never uses a real OAuth code.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { dirname, delimiter } from "node:path";
import { usageReport } from "../../packages/checks/usage.ts";

export const trialSettings = {
  WORKSPACE_ORIGIN: "https://workspace.example.org",
  GITHUB_APP_CLIENT_ID: "Iv23SampleClient",
  ENABLE_METRICS: "true",
  PAUSED_OPERATIONS: "",
  BUILD_VERSION: "loopback",
};

export async function exerciseWorker(
  api: string,
  exercise?: (address: string, watch: (...markers: string[]) => void) => Promise<void>,
) {
  const node = process.env.FUNC_NODE22 || process.execPath;
  assert.equal(
    execFileSync(node, ["-p", "process.versions.node.split('.')[0]"], {
      encoding: "utf8",
      windowsHide: true,
    }).trim(),
    "22",
    "Use Node 22 for Functions or set FUNC_NODE22 to that executable.",
  );
  const baseline: NodeJS.ProcessEnv = {};
  for (const key of [
    "HOME",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "TMPDIR",
    "SystemRoot",
    "SystemDrive",
    "WINDIR",
    "ComSpec",
    "PATHEXT",
    "ProgramFiles",
    "DOTNET_ROOT",
    "LANG",
  ]) {
    if (process.env[key]) baseline[key] = process.env[key];
  }

  const lease = createServer();
  lease.listen(0, "127.0.0.1");
  await once(lease, "listening");
  const binding = lease.address();
  assert(binding && typeof binding !== "string");
  const { port } = binding;
  lease.close();
  await once(lease, "close");
  const origin = trialSettings.WORKSPACE_ORIGIN;
  const marker = randomBytes(32).toString("base64url");
  const transport = fileURLToPath(new URL("./github-transport.cjs", import.meta.url)).replaceAll("\\", "/");
  const env = {
    ...baseline,
    PATH: dirname(node) + delimiter + process.env.PATH,
    FUNCTIONS_WORKER_RUNTIME: "node",
    FUNCTIONS_CORE_TOOLS_TELEMETRY_OPTOUT: "1",
    DOTNET_CLI_TELEMETRY_OPTOUT: "1",
    AzureWebJobsSecretStorageType: "files",
    ...trialSettings,
    ...(exercise
      ? { NODE_OPTIONS: '--require="' + transport + '"', SQL_WORKSPACE_TEST_VALUE: marker }
      : { GITHUB_APP_CLIENT_SECRET: marker }),
  };
  const job = spawn(
    process.env.FUNC_EXE || "func",
    ["start", "--no-build", "--address", "127.0.0.1", "--port", String(port)],
    {
      cwd: api,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  const values = new Set([marker, "fake_code_1234", "excluded-from-exchange", "private-provider-data"]);
  let leaked = false;
  let exchanged = false;
  const watch = (...markers: string[]) => {
    for (const value of markers) if (value) values.add(value);
  };
  for (const stream of [job.stdout, job.stderr]) {
    let tail = "";
    stream.on("data", (chunk) => {
      const recent = tail + chunk;
      if ([...values].some((value) => recent.includes(value))) leaked = true;
      if (recent.includes('"action":"github_exchange","status":200')) exchanged = true;
      tail = recent.slice(-512);
      output = (output + chunk).slice(-16000);
    });
  }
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
    watch(pair.random, pair.challenge);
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
          [...values].reduce((log, value) => log.replaceAll(value, "[test]"), output).slice(-2000),
      );
    assert.match(ready.headers.get("cache-control") || "", /no-store/);
    assert.equal(ready.headers.get("referrer-policy"), "no-referrer");
    assert.equal(ready.headers.get("x-content-type-options"), "nosniff");
    assert.match(ready.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
    assert(!ready.headers.has("set-cookie"));
    assert(!ready.headers.has("access-control-allow-origin"));
    const { state } = await ready.json();
    watch(state);
    assert.equal(state.split(".")[1], pair.random);
    assert.equal((await post("auth/github/begin", pair, "https://different.example.org")).status, 403);
    const invalidVerifier = randomBytes(32).toString("base64url");
    watch(invalidVerifier);
    assert.equal(
      (
        await post("auth/github/exchange", {
          code: "fake_code_1234",
          state,
          verifier: invalidVerifier,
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
    const report = usageReport("loopback");
    for (const message of messages) report.add(JSON.stringify(message));
    const { rows } = report.finish();
    assert.equal(rows.find((row) => row.action === "open")?.current?.p95Ms, 25);
    assert.equal(rows.find((row) => row.action === "metrics_rejected")?.current?.highestCounter, 1);
    assert.ok(rows.some((row) => row.action === "github_exchange" && row.cause === "state"));
    await exercise?.("http://127.0.0.1:" + port, watch);
    if (exercise) {
      for (let i = 0; i < 60 && !exchanged; i++) await delay(50);
      assert.ok(exchanged, "Missing exchange metric");
    }
    assert(!output.includes("personal"));
  } finally {
    if (job.exitCode === null && !failed) {
      const closed = once(job, "exit");
      job.kill();
      await closed;
    }
    assert(!leaked, "Sensitive test value appeared in worker output");
  }
}
