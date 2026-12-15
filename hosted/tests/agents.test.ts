import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { starter } from "../scripts/starter.ts";
import { type AgentOperation } from "../packages/contracts/index.ts";
import { getModel, modelPath } from "../packages/compiler/model.ts";
import { prepareSave, save } from "../packages/github/repository.ts";
import { simulation, simulatedSlug, commitFiles, type Scenario } from "../packages/rehearsal/github.ts";
import { example, exampleMerge, examplePull } from "../packages/rehearsal/requests.ts";
import {
  currentRequest,
  prepare,
  initialOperation,
  dueSoon,
  guidedLink,
  issueLink,
  document,
  type Provider,
} from "../packages/agent-handoff/request.ts";
import { attachTask, handoff, reconcile, refreshTask, startTask } from "../packages/agent-handoff/tasks.ts";
import {
  analyze,
  commitGenerated,
  mergedRevision,
  pullNumber,
  recordReview,
  resolveProposal,
} from "../packages/agent-handoff/proposal.ts";

const base = starter();
const nop = async () => {};
async function project(
  provider: Provider = "github",
  scope: "ui" | "add-field" = "ui",
  scenario: Scenario = {},
) {
  const { api, world } = simulation({ delay: 0, ...scenario });
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug);
  assert.ok(installation);
  const conn = { api, owner, installation };
  const initial = await save(
    conn,
    base,
    undefined,
    await prepareSave(base, base, owner, "test-project"),
    nop,
  );
  const { files, request, text } = await prepare(initial, { ...dueSoon, provider, scope });
  const saved = await save(
    conn,
    base,
    initial,
    await prepareSave(base, files, owner, initial.repo.name, initial),
    nop,
  );
  const op = initialOperation(request, saved.head);
  return { conn, api, world, repo: world.repos[0], initial, saved, op, request, text };
}
test("the reviewed brief links to the prior commit, recovered operation links to the new commit", async () => {
  const f = await project();
  assert.equal(f.request.baseSha, f.initial.head);
  assert.equal(f.op.baseSha, f.saved.head);
  assert.equal(f.saved.files["BRIEF.md"], f.text);
  assert.deepEqual(await currentRequest(f.saved), f.request);
  assert.ok(!f.text.includes(f.saved.head));
  assert.throws(
    () => document({ ...dueSoon, goal: "AccountKey=exampleValue" }, f.request.requestId),
    /policy/,
  );
  assert.throws(() => document({ ...dueSoon, goal: "Use bidi \u202e text" }, f.request.requestId), /invalid/);
  assert.equal(f.repo.tasks.length, 0);
  assert.equal(f.repo.runs.length, 0);
});
test("guided handoff sends a short pointer only and never claims a task started", async () => {
  for (const provider of ["github", "claude", "codex", "manual"] as const) {
    const f = await project(provider);
    const link = guidedLink(f.saved.repo, f.request, false);
    const hand = await handoff(f.conn, base, f.saved, f.op, nop);
    assert.equal(hand.state, "handoff");
    assert.equal(hand.source, "local");
    assert.equal(f.repo.tasks.length, 0);
    if (provider === "claude") {
      assert.ok(link);
      assert.equal(new URL(link).searchParams.has("repositories"), false);
      assert.equal(
        new URL(guidedLink(f.saved.repo, f.request, true)!).searchParams.get("repositories"),
        "demo-owner/test-project",
      );
    }
    if (provider === "manual") assert.equal(link, undefined);
    if (provider === "codex") assert.equal(link, "https://chatgpt.com/codex");
    if (provider === "github") assert.ok(link?.endsWith("/agents"));
    for (const url of [link || "", issueLink(f.saved.repo, f.request)]) {
      assert.doesNotMatch(decodeURIComponent(url), /unfinished|2027|filters|through|assignees/);
    }
    await assert.rejects(startTask(f.conn, base, f.saved, f.op, nop, true), /access/);
  }
});
test("direct start requires separate approval, correct base and task permissions", async () => {
  const f = await project("github-copilot");
  await assert.rejects(startTask(f.conn, base, f.saved, f.op, nop, false), /policy/);
  await assert.rejects(
    startTask(
      { ...f.conn, installation: { ...f.conn.installation, tasks: false } },
      base,
      f.saved,
      f.op,
      nop,
      true,
    ),
    /access/,
  );
  const states: string[] = [];
  const task = await startTask(
    f.conn,
    base,
    f.saved,
    f.op,
    async (data) => {
      states.push(data.state);
    },
    true,
  );
  assert.deepEqual(states, ["unconfirmed", "queued"]);
  assert.equal(f.repo.tasks.length, 1);
  await assert.rejects(startTask(f.conn, base, f.saved, task, nop, true), /policy/);
  const observed = await refreshTask(f.conn, f.saved.repo, task);
  assert.equal(observed.state, "completed");
  assert.ok(task.submittedAt && Date.parse(task.submittedAt) <= Date.parse(observed.observedAt));
  assert.equal(observed.submittedAt, task.submittedAt);
  assert.equal(f.repo.pulls.length, 0);
  f.repo.tasks[0].state = "waiting_for_user";
  assert.equal((await refreshTask(f.conn, f.saved.repo, task)).state, "waiting_for_user");
  f.repo.tasks[0].html_url = "https://example.org";
  await assert.rejects(refreshTask(f.conn, f.saved.repo, task), /account/);
  f.repo.head = await commitFiles(f.repo, f.saved.files);
  await assert.rejects(startTask(f.conn, base, f.saved, f.op, nop, true), /stale/);
  assert.equal(f.repo.tasks.length, 1);
});
test("lost POST stays unconfirmed and only an owner-selected task attaches", async () => {
  const f = await project("github-copilot", "ui", {
    intercept(method, path, res) {
      if (method === "POST" && path.startsWith("/agents/")) throw Error("lost");
      return res;
    },
  });
  const journal: AgentOperation[] = [];
  await assert.rejects(
    startTask(
      f.conn,
      base,
      f.saved,
      f.op,
      async (data) => {
        journal.push(data);
      },
      true,
    ),
    /unconfirmed/,
  );
  const pending = journal.at(-1)!;
  assert.equal(pending.state, "unconfirmed");
  const results = await reconcile(f.conn, f.saved.repo, pending);
  assert.equal(results.length, 1);
  assert.equal(results[0].matches, true);
  await assert.rejects(startTask(f.conn, base, f.saved, pending, nop, true), /policy/);
  await assert.rejects(attachTask(f.conn, f.saved.repo, pending, "other"), /missing/);
  const result = await attachTask(f.conn, f.saved.repo, pending, results[0].operation.providerTaskId!);
  assert.equal(result.state, "completed");
  assert.equal(f.repo.tasks.length, 1);
});
test("parse an exact pull request, preview compatible code, review and inspect actual squash result", async (t) => {
  const f = await project();
  const n = await examplePull(f.api, f.saved, f.request);
  const link = f.repo.pulls[0].html_url;
  assert.equal(pullNumber(f.saved.repo, link), n);
  assert.equal(pullNumber(f.saved.repo, "1"), n);
  for (const bad of [
    "0",
    "https://github.com.evil.invalid/demo-owner/test-project/pull/1",
    link + "?q=1",
    link.replace("demo-owner", "other"),
    "1.5",
    "-1",
    link + "/files",
  ])
    assert.throws(() => pullNumber(f.saved.repo, bad));
  const candidate = await resolveProposal(f.conn, base, f.saved, f.op, n);
  assert.ok(candidate.files);
  assert.equal(candidate.changed.length, 3);
  assert.equal(candidate.proposal.protectedFiles.length, 0);
  const root = mkdtempSync(join(tmpdir(), "board-proposal-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(candidate.files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = execFileSync(
    process.execPath,
    ["--test", "--test-reporter=tap", "tests/agent-due-soon.test.ts"],
    {
      env,
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    },
  );
  assert.match(run, /pass 1/);
  await assert.rejects(recordReview(f.conn, base, f.saved, f.op, candidate, "unknown"), /policy/);
  const review = await recordReview(f.conn, base, f.saved, f.op, candidate, candidate.proposal.headSha);
  await assert.rejects(mergedRevision(f.conn, base, f.saved, f.op, review), /pending/);
  const actual = await exampleMerge(f.api, f.saved, review);
  const merged = await mergedRevision(f.conn, base, f.saved, f.op, review);
  assert.notEqual(actual, review.headSha);
  assert.equal(merged.head, actual);
  assert.notEqual(merged.digest, f.saved.digest);
  assert.deepEqual({ ...merged.files }, { ...candidate.files });
  assert.equal(f.repo.runs.length, 0);
  f.repo.head = await commitFiles(f.repo, { ...merged.files, "dab/ui/src/theme.css": "button {color:red}" });
  f.repo.pulls[0].merge_commit_sha = f.repo.head;
  await assert.rejects(mergedRevision(f.conn, base, f.saved, f.op, review), /stale/);
});
test("reject forks, policy changes, a moved candidate, untrusted checks and unapproved model edits", async () => {
  const f = await project();
  const n = await examplePull(f.api, f.saved, f.request);
  const candidate = await resolveProposal(f.conn, base, f.saved, f.op, n);
  const pull = f.repo.pulls[0];
  const original = pull.head.repo;
  pull.head.repo = { ...original, id: 777 };
  await assert.rejects(resolveProposal(f.conn, base, f.saved, f.op, n), /account/);
  pull.head.repo = original;
  const altered = { ...candidate.files!, ".github/workflows/verify.yml": "name: trust me" };
  pull.head.sha = await commitFiles(f.repo, altered);
  await assert.rejects(
    recordReview(f.conn, base, f.saved, f.op, candidate, candidate.proposal.headSha),
    /stale/,
  );
  const blocked = await resolveProposal(f.conn, base, f.saved, f.op, n);
  assert.equal(blocked.files, undefined);
  assert.deepEqual(blocked.proposal.protectedFiles, [".github/workflows/verify.yml"]);
  for (const path of [
    "dab/ui/src/screens/Verify.tsx",
    "db/grants.sql",
    "../escape",
    "AGENTS.md",
    "BRIEF.md",
    "package.json",
    "tests/board.test.ts",
    modelPath,
    ".devcontainer/setup.sh",
  ]) {
    const finding = await analyze(base, f.saved, f.request, { ...f.saved.files, [path]: "untrusted" });
    assert.ok(finding.protectedFiles.includes(path), path);
    assert.equal(finding.files, undefined);
  }
});
test("generate SQL only for an approved nullable field, write it to the PR branch and review the new SHA", async () => {
  const f = await project("github", "add-field");
  const n = await examplePull(f.api, f.saved, f.request);
  const draft = await resolveProposal(f.conn, base, f.saved, f.op, n);
  assert.ok(draft.files);
  assert.deepEqual(draft.changed, [modelPath]);
  assert.equal(draft.generated.length, 4);
  assert.match(draft.files["db/migrations/0002_reference.sql"], /nvarchar\(80\) NULL/);
  assert.equal(getModel(draft.files).fields.length, 1);
  await assert.rejects(recordReview(f.conn, base, f.saved, f.op, draft, draft.proposal.headSha), /policy/);
  const next = await commitGenerated(f.conn, base, f.saved, f.op, draft);
  assert.notEqual(next, draft.proposal.headSha);
  assert.equal(f.repo.head, f.saved.head);
  const complete = await resolveProposal(f.conn, base, f.saved, f.op, n);
  assert.equal(complete.proposal.headSha, next);
  assert.equal(complete.generated.length, 0);
  const review = await recordReview(f.conn, base, f.saved, f.op, complete, next);
  await exampleMerge(f.api, f.saved, review);
  const merged = await mergedRevision(f.conn, base, f.saved, f.op, review);
  assert.equal(merged.files["db/grants.sql"], base["db/grants.sql"]);
  assert.equal(getModel(merged.files).fields[0].id, "reference");
  const bad = example(f.saved.files, "add-field");
  const policy = await analyze(base, f.saved, f.request, {
    ...bad,
    "db/migrations/0002_reference.sql": "-- unauthorized change",
  });
  assert.ok(policy.protectedFiles.includes("db/migrations/0002_reference.sql"));
});
