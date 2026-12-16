import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const usage =
  "From hosted/ run node scripts/validate.ts [checks] [browser] [gallery] [export] [host] [--accept-sql-container-terms]";
type Step = { id: string; tool: "npm" | "node"; args: string[] };
const npm = (id: string, script: string, ...options: string[]): Step => ({
  id,
  tool: "npm",
  args: ["run", script, ...options],
});
const tests = (id: string, ...options: string[]): Step => ({
  id,
  tool: "node",
  args: ["--test", ...options],
});
const groups = {
  checks: [
    npm("Hub", "test", "--prefix", ".."),
    npm("Types", "check"),
    npm("Pins and history", "test:pins"),
    npm("Workspace", "test"),
    npm("Starter", "check", "--prefix", "templates/task-board/react-dab"),
  ],
  browser: [
    npm("Preview parity", "test:parity"),
    npm("Editor", "test:browser"),
    npm("Starter updates", "test:upgrade"),
    npm("HTTPS rehearsal", "test:stage"),
  ],
  gallery: [npm("Gallery", "test:hub")],
  export: [npm("Independent ZIP", "test:export")],
  host: [tests("Packaging, Bicep and Functions", "--test-concurrency=1", "tests/host/*.test.ts")],
  "--accept-sql-container-terms": [npm("Disposable SQL Server and DAB", "test:sql")],
};

export function plan(options: string[]): Step[] {
  const selected = new Set(options.length ? options : ["checks"]);
  for (const group of selected) if (!Object.hasOwn(groups, group)) throw Error(usage);
  const steps = Object.entries(groups)
    .filter(([name]) => selected.has(name))
    .flatMap(([, items]) => items);
  if (["checks", "gallery", "browser", "host"].some((key) => selected.has(key))) {
    const buildAt = selected.has("checks") ? groups.checks.length : 0;
    steps.splice(buildAt, 0, npm("Build", "build"));
    if (selected.has("checks") && !selected.has("host"))
      steps.splice(buildAt + 1, 0, tests("Static package", "tests/host/package.test.ts"));
  }
  if (selected.has("browser") && selected.has("--accept-sql-container-terms"))
    steps.push(
      npm("Browser release to SQL", "test:browser", "--", "--config", "tests/journey/playwright.config.ts"),
    );
  return steps;
}

// Keep deployment settings out of local builds even in a configured shell.
// Use a fresh test environment without credentials or access to production data.
export function localSettings(source: NodeJS.ProcessEnv) {
  const env = { ...source };
  for (const key of Object.keys(env)) {
    if (
      /^(?:GITHUB_APP_.*|GITHUB_TOKEN|GH_TOKEN|AZURE_.*|ARM_.*|ACTIONS_ID_TOKEN_REQUEST_.*|BUILD_VERSION|WORKSPACE_ORIGIN|PREVIEW_ORIGIN|HUB_URL|HUB_REPOSITORY|SIMULATE_PROVIDERS|ENABLE_COPILOT_TASKS|ENABLE_METRICS|PAUSED_OPERATIONS|NODE_TEST_CONTEXT)$/i.test(
        key,
      )
    )
      delete env[key];
  }
  return env;
}

function execute({ tool, args }: Step) {
  const env = localSettings(process.env);
  const options = { env, stdio: "inherit", windowsHide: true } as const;
  if (tool === "node") return spawnSync(process.execPath, args, options).status;
  // Windows npm is a batch file. Use only fixed tokens from the plan.
  if (process.platform === "win32") {
    if (!args.every((arg) => /^[a-zA-Z0-9.\\/:_-]+$/.test(arg))) throw Error("Unexpected npm argument");
    return spawnSync("cmd.exe", ["/d", "/c", "npm.cmd", ...args], options).status;
  }
  return spawnSync("npm", args, options).status;
}

function source() {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const revision = git("rev-parse", "HEAD");
  if (!/^[0-9a-f]{40}$/.test(revision)) throw Error("Run in a full checkout.");
  return { revision, dirty: git("status", "--porcelain").length > 0 };
}

type Outcome = { id: string; state: "pending" | "running" | "passed" | "failed"; durationMs: number };
export function validate(
  steps: Step[],
  run: (step: Step) => number | null,
  record: (steps: Outcome[]) => void,
) {
  const results = steps.map<Outcome>(({ id }) => ({ id, state: "pending", durationMs: 0 }));
  for (const [index, step] of steps.entries()) {
    const result = results[index];
    result.state = "running";
    record(results);
    const start = performance.now();
    const status = run(step);
    result.durationMs = Math.round(performance.now() - start);
    result.state = status === 0 ? "passed" : "failed";
    record(results);
    if (status !== 0) return false;
  }
  return true;
}

if (import.meta.main) {
  const steps = plan(process.argv.slice(2));
  if (process.versions.node.split(".")[0] !== "24") throw Error("Use Node.js 24.");
  const meta = {
    version: 1,
    node: process.versions.node,
    platform: process.platform,
    started: new Date().toISOString(),
    before: source(),
  };
  mkdirSync(".cache", { recursive: true });
  const path = join(mkdtempSync(".cache/validation-"), "report.json");
  console.log("Local validation report", path);
  const ok = validate(steps, execute, (results) => {
    // Never serialize command output, environment values or file names.
    writeFileSync(
      path,
      JSON.stringify(
        {
          ...meta,
          steps: results,
          ...(results.every((r) => r.state === "passed") ? { after: source() } : {}),
        },
        null,
        2,
      ) + "\n",
    );
    const current = results.find((r) => r.state === "running");
    if (current) console.log("Checking", current.id);
  });
  console.log(ok ? "Passed" : "Failed", path);
  if (!ok) process.exitCode = 1;
}
