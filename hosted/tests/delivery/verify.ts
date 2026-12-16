import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { promisify } from "node:util";
import { apply, compile, getModel } from "../../packages/compiler/model.ts";
import type { Files } from "../../packages/contracts/index.ts";
import { contents } from "../../packages/rehearsal/github.ts";
import { snapshotDigest } from "../../packages/github/source.ts";
import { starter } from "../../scripts/starter.ts";
import { temp } from "../temp.ts";
import type { Launch } from "./run.ts";

export function compareFiles(actual: Files, expected: Files) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  for (const name of Object.keys(expected))
    assert.ok(actual[name] === expected[name], "Unexpected bytes in " + name);
}

export function knownProject(actual: Files) {
  const base = starter();
  const model = apply(getModel(base), {
    op: "addField",
    field: { id: "reference", label: "Reference", kind: "shortText", card: true },
  });
  const expected = compile(base, model);
  compareFiles(actual, expected);
  return { expected, model };
}

// Fixed fixture only. Never run a project supplied by a user or an agent.
// Keep this list independent of the workflow. Do not execute YAML commands.
async function cleanCheckout(t: TestContext, files: Files, digest: string) {
  const npm = process.env.npm_execpath;
  assert.ok(npm, "Use npm run test:delivery.");
  const dir = temp(),
    cwd = dir.root;
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|TEMP|TMP|TMPDIR|LANG|LC_[A-Z_]+|DOTNET_ROOT|DOTNET_ROOT_X64|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|NUGET_PACKAGES|NUGET_HTTP_CACHE_PATH|HOMEDRIVE|HOMEPATH|BOARD_CONTAINER_ENGINE|XDG_RUNTIME_DIR)$/i.test(
        key,
      ),
    ),
  );
  Object.assign(env, {
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(cwd, ".git", "test-config"),
    SNAPSHOT_DIGEST: digest,
    DOTNET_CLI_TELEMETRY_OPTOUT: "1",
    npm_config_audit: "false",
    npm_config_fund: "false",
  });
  const run = async (program: string, args: string[]) => {
    const step =
      program === "git" ? "git " + args[0] : args[0] === npm ? "npm " + args.slice(1).join(" ") : "snapshot";
    const start = performance.now();
    const { stdout } = await promisify(execFile)(program, args, {
      cwd,
      env,
      windowsHide: true,
      timeout: 240000,
      encoding: "utf8",
      maxBuffer: 2 * 1024 * 1024,
    });
    t.diagnostic("Verified checkout · " + step + " · " + Math.round(performance.now() - start) + " ms");
    return stdout;
  };
  const install = (...args: string[]) => run(process.execPath, [npm, ...args]);
  try {
    for (const [name, body] of Object.entries(files)) {
      const path = join(cwd, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, body, { flag: "wx" });
    }
    await run("git", ["init", "--quiet", "--template=", "--object-format=sha1"]);
    await run("git", ["add", "--all"]);
    const hash = await run(process.execPath, ["scripts/snapshot.ts"]);
    assert.equal(hash.trim(), digest);
    await install("ci", "--ignore-scripts");
    const sql = await install("run", "test:sql");
    assert.match(sql, /migrations, claims, grants, stale writes and replay on SQL Server/);
    assert.match(sql, /pass [1-9]\d*\b/);
    await install("run", "setup");
    await install("run", "build");
    assert.ok(existsSync(join(cwd, "dab", "ui", "dist", "verify", "index.html")));
    const checks = await install("run", "check");
    assert.match(checks, /pass [1-9]\d*\b/);
    assert.equal((await run(process.execPath, ["scripts/snapshot.ts"])).trim(), digest);
  } finally {
    dir.dispose();
  }
}

export type Checks = "run" | "simulated";
export function verification(t: TestContext, { send, world }: Launch["github"], checks: Checks) {
  const dispatches: {
    inputs: { expected_sha: string; snapshot_digest: string; publish_id: string };
    ref: string;
  }[] = [];
  const transport: typeof fetch = async (input, init) => {
    const response = await send(input, init);
    if (
      init?.method === "POST" &&
      response.ok &&
      new URL(String(input)).pathname.endsWith("/actions/workflows/verify.yml/dispatches")
    ) {
      assert.equal(typeof init.body, "string");
      dispatches.push(JSON.parse(String(init.body)));
    }
    return response;
  };
  async function complete() {
    assert.equal(dispatches.length, 1);
    const { inputs, ref } = dispatches[0];
    const [repo] = world.repos;
    const [run] = repo.runs;
    assert.equal(repo.runs.length, 1);
    assert.equal(run.head_branch, ref);
    assert.equal(run.head_sha, inputs.expected_sha);
    assert.equal(run.display_title, "Verify " + inputs.publish_id);
    assert.equal(run.conclusion, null);
    const files = contents(repo, run.head_sha);
    knownProject(files);
    assert.equal(inputs.snapshot_digest, await snapshotDigest(files));
    if (checks === "run") await cleanCheckout(t, files, inputs.snapshot_digest);
    assert.equal(repo.head, run.head_sha);
    run.status = "completed";
    run.conclusion = "success";
  }
  return { transport, complete };
}
