import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { starter } from "./starter.ts";
import { workflowPin, callerPath } from "../packages/azure/workflow.ts";
import { fullTree } from "../packages/github/source.ts";

// Run in a full Git checkout. Read the pinned blobs, never execute older code.
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 });
const base = starter();
const workflow = workflowPin(base);
const file = ".github/workflows/sql-app-release.yml";
const yaml = git("show", workflow + ":" + file).replaceAll("\r\n", "\n");
assert.equal(
  yaml,
  readFileSync("../" + file, "utf8").replaceAll("\r\n", "\n"),
  "Pin the reviewed workflow revision",
);
const references = [...yaml.matchAll(/^\s+ref: ([0-9a-f]{40})$/gm)].map((m) => m[1]);
assert.equal(references.length, 3);
const tools = references[0];
assert.ok(references.every((value) => value === tools));
assert.ok(!/secrets:\s*inherit|pull_request_target|workflow_run:|uses: .+@(?!(?:[0-9a-f]{40})\b)/.test(yaml));
const prefix = "hosted/templates/task-board/react-dab/";
const entries = git("ls-tree", "-r", "--full-tree", tools, "--", ":(top)" + prefix)
  .trim()
  .split("\n");
const files = await fullTree(base);
for (const item of files) {
  if (item.path === callerPath) continue;
  assert.ok(
    entries.includes("100644 blob " + item.sha + "\t" + prefix + item.path),
    "The pinned tools have different starter bytes for " + item.path,
  );
}
const changes = git(
  "diff",
  "--name-only",
  tools,
  "--",
  "packages/compiler",
  "scripts/release",
  "scripts/starter.ts",
  "packages/contracts/schemas",
  "packages/azure/plan.ts",
  "packages/azure/policy.ts",
  "packages/azure/workflow.ts",
  "packages/azure/history.ts",
  "packages/github/source.ts",
  "package-lock.json",
).trim();
assert.equal(changes, "", "Review and repin changed release inputs");
console.log("Verified caller, reusable workflow", workflow, "and trusted checkout", tools);
