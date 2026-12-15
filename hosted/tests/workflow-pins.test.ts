import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { starter } from "../scripts/starter.ts";
import { workflowPin } from "../packages/azure/workflow.ts";
import { validateSource } from "../packages/github/source.ts";

test("review and record jobs have no Azure authority and deploy cannot write the source repo", async () => {
  const base = starter();
  const pin = workflowPin(base);
  assert.match(pin, /^[0-9a-f]{40}$/);
  const file = readFileSync("../.github/workflows/sql-app-release.yml", "utf8").replaceAll("\r\n", "\n");
  const [prefix, review, deploy, record] = file.split(/^  (?:review|deploy|record):$/gm);
  assert.match(prefix, /^  workflow_call:$/m);
  assert.match(prefix, /^permissions: \{\}$/m);
  assert.doesNotMatch(file, /secrets: inherit|pull_request|workflow_run:|workflow_dispatch:|^\s+push:/m);
  for (const job of [review, deploy, record]) {
    assert.match(job, /repository: microsoft\/azure-sql-dev-hub\n          ref: [0-9a-f]{40}\n/);
    assert.match(job, /persist-credentials: false/);
    assert.match(job, /npm ci --ignore-scripts/);
    assert.equal(job.match(/uses: actions\/[\w-]+@[a-f0-9]{40} /g)?.length, 2);
    assert.doesNotMatch(job, /run:.*\$\{\{/);
  }
  assert.doesNotMatch(review, /write/);
  assert.doesNotMatch(record, /id-token/);
  assert.match(record, /contents: write/);
  assert.match(deploy, /contents: read/);
  assert.match(deploy, /id-token: write/);
  assert.match(deploy, /environment: sql-app-test/);
  const path = ".github/workflows/deploy.yml";
  await assert.rejects(validateSource(base, { ...base, [path]: base[path].replace(pin, "main") }));
});
