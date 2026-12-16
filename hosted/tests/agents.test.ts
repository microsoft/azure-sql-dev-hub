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
  PullStateError,
  recordReview,
  resolveProposal,
} from "../packages/agent-handoff/proposal.ts";

import { findPulls, checkActivity } from "../packages/agent-handoff/activity.ts";
import { repoRoute } from "../packages/github/api.ts";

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
  assert.deepEqual(draft.changed, [modelPath, "tests/agent-reference.test.ts"]);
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

test("recent pull discovery is a bounded read and matches only the request in both sides of this repo", async () => {
  const log: string[] = [];
  const f = await project("github", "ui", {
    intercept(method, path, response) {
      log.push(method + " " + path);
      return response;
    },
  });
  log.length = 0;
  const find = () => findPulls(f.conn, f.saved, f.op);
  assert.deepEqual((await find()).matches, []);
  const n = await examplePull(f.api, f.saved, f.request);
  const original = f.repo.pulls[0];
  const another = (number: number) => ({
    ...structuredClone(original),
    number,
    html_url: original.html_url.replace(/1$/, String(number)),
  });
  const foreign = another(2);
  foreign.head.repo = { ...foreign.head.repo, id: 88 };
  const renamed = another(3);
  renamed.base.ref = "other";
  const similar = another(4);
  similar.title += "extra";
  const irrelevant = another(5);
  irrelevant.title = "private unrelated title";
  const wrongLink = another(6);
  wrongLink.html_url += "?example";
  const duplicate = structuredClone(original);
  const match = another(7);
  match.title = "private title";
  match.body = "private body " + f.op.requestId + ".";
  match.draft = false;
  const old = another(8);
  old.base.sha = "b".repeat(40);
  const closed = another(9);
  closed.state = "closed";
  const merged = another(10);
  merged.state = "closed";
  merged.merged_at = new Date().toISOString();
  const broken = another(11);
  broken.head.sha = "not_a_sha";
  f.repo.pulls.push(
    foreign,
    renamed,
    similar,
    irrelevant,
    wrongLink,
    duplicate,
    match,
    old,
    closed,
    merged,
    broken,
  );
  const page = await find();
  assert.deepEqual(
    page.matches.map(({ number, status }) => [number, status]),
    [
      [10, "merged"],
      [9, "closed"],
      [8, "different-base"],
      [7, "open"],
      [n, "draft"],
    ],
  );
  assert.equal(page.matches.at(-1)?.head, original.head.sha);
  assert.equal(page.limited, false);
  assert.doesNotMatch(JSON.stringify(page), /private|demo-owner|rq_|https:|fixture/i);
  for (let i = 0; i < 25; i++) f.repo.pulls.push(irrelevant);
  assert.ok((await find()).limited);
  assert.deepEqual((await find()).matches, []);
  assert.ok(log.some((p) => p.endsWith("/pulls")));
  assert.ok(log.every((p) => p.startsWith("GET ") && !p.includes("/pulls/") && !p.includes("rq_")));
  const before = log.length;
  await assert.rejects(
    findPulls({ ...f.conn, installation: { ...f.conn.installation, pullRequests: false } }, f.saved, f.op),
    /access/,
  );
  await assert.rejects(findPulls(f.conn, f.saved, { ...f.op, baseSha: f.initial.head }), /stale/);
  assert.equal(log.length, before);
  assert.equal(f.repo.head, f.saved.head);
});

test("review observations use the latest submitted decision per user and only workflows linked to this PR and commit", async () => {
  const log: string[] = [];
  let reviews: unknown[] = [];
  let runs: unknown[] = [];
  let denied = 0;
  let extra = 0;
  const f = await project("github", "ui", {
    intercept(method, path, response) {
      log.push(method + " " + path);
      if (path.endsWith("/reviews"))
        return denied ? Response.json({}, { status: denied }) : Response.json(reviews);
      if (path.endsWith("/actions/runs"))
        return denied
          ? Response.json({}, { status: denied })
          : Response.json({ total_count: runs.length + extra, workflow_runs: runs });
      return response;
    },
  });
  const n = await examplePull(f.api, f.saved, f.request);
  const { proposal } = await resolveProposal(f.conn, base, f.saved, f.op, n);
  const snapshot = structuredClone(proposal);
  const observe = () => checkActivity(f.conn, f.saved, f.op, proposal);
  const pull = f.repo.pulls[0];
  const submit = (id: number, state = "APPROVED") => ({
    user: { type: "User", id, login: "private-name" },
    state,
    body: "sensitive text",
    submitted_at: new Date().toISOString(),
    commit_id: proposal.headSha,
    pull_request_url: "https://api.github.com" + repoRoute(f.saved.repo) + "/pulls/" + n,
  });
  reviews = [
    submit(1),
    submit(1, "CHANGES_REQUESTED"),
    submit(2, "CHANGES_REQUESTED"),
    submit(2),
    submit(3),
    submit(3, "DISMISSED"),
    submit(4, "PENDING"),
    submit(2, "COMMENTED"),
    { ...submit(5), user: { type: "Bot", id: 5 } },
    { ...submit(6), pull_request_url: "https://example.invalid/pulls/1" },
    { ...submit(7), commit_id: f.saved.head },
    { ...submit(8), submitted_at: null },
    { ...submit(9), user: null },
  ];
  const run = (id: number, status = "completed", conclusion: string | null = "success") => ({
    event: "pull_request",
    id,
    status,
    conclusion,
    name: "sensitive run",
    head_sha: proposal.headSha,
    repository: f.repo.meta,
    pull_requests: [{ number: n, head: pull.head, base: pull.base }],
  });
  runs = [
    run(101),
    run(101),
    run(102, "in_progress", null),
    run(103, "waiting", null),
    run(104, "completed", "action_required"),
    run(105, "completed", "failure"),
    { ...run(106), event: "pull_request_target" },
    { ...run(107), head_sha: f.saved.head },
    { ...run(108), repository: { id: 999 } },
    { ...run(109), pull_requests: [] },
    {
      ...run(110),
      pull_requests: [{ number: n, head: { ...pull.head, repo: { id: 999 } }, base: pull.base }],
    },
    { ...run(111), pull_requests: [{ number: n + 1, head: pull.head, base: pull.base }] },
    { ...run(112), pull_requests: [{ number: n, head: pull.head, base: { ...pull.base, ref: "wrong" } }] },
  ];
  log.length = 0;
  const activity = await observe();
  assert.deepEqual(activity.reviews, { approved: 1, changes: 1 });
  assert.deepEqual(activity.workflows, { success: 1, pending: 1, attention: 2, other: 1 });
  assert.equal(activity.head, proposal.headSha);
  assert.doesNotMatch(JSON.stringify(activity), /sensitive|private-name|demo-owner|rq_|https:/);
  assert.equal(log.filter((p) => p.endsWith("/pulls/1")).length, 2);
  assert.ok(log.every((p) => p.startsWith("GET ")));
  assert.deepEqual(proposal, snapshot);
  assert.equal(f.repo.head, f.saved.head);
  assert.equal(f.repo.runs.length, 0);
  reviews = Array.from({ length: 100 }, (_, index) => submit(index + 1));
  extra = 1;
  const partial = await observe();
  assert.equal(partial.reviews, "limited");
  assert.equal(partial.workflows, "limited");
  for (denied of [403, 404]) {
    const value = await observe();
    assert.equal(value.reviews, "unavailable");
    assert.equal(value.workflows, "unavailable");
  }
  denied = 0;
  reviews = [];
  log.length = 0;
  const installation = { ...f.conn.installation, actionsRead: false, actions: false };
  const noActions = await checkActivity({ ...f.conn, installation }, f.saved, f.op, proposal);
  assert.equal(noActions.workflows, "unavailable");
  assert.deepEqual(noActions.reviews, { approved: 0, changes: 0 });
  assert.ok(log.every((path) => !path.includes("/actions/")));
  await assert.rejects(
    checkActivity(
      { ...f.conn, installation: { ...installation, pullRequests: false } },
      f.saved,
      f.op,
      proposal,
    ),
    /access/,
  );
  denied = 401;
  await assert.rejects(observe(), /expired/);
  await assert.rejects(f.api.user(), /expired/);
});

test("a change between GitHub observations invalidates the full report and previously reviewed merge", async () => {
  let move = () => {};
  const f = await project("github", "ui", {
    intercept(_method, path, response) {
      if (path.endsWith("/reviews")) move();
      return response;
    },
  });
  const n = await examplePull(f.api, f.saved, f.request);
  const pull = f.repo.pulls[0];
  pull.mergeable_state = "blocked";
  const candidate = await resolveProposal(f.conn, base, f.saved, f.op, n);
  assert.equal(candidate.mergeWarning, "blocked");
  assert.ok(candidate.draft);
  const proposal = await recordReview(f.conn, base, f.saved, f.op, candidate, candidate.proposal.headSha);
  const reason = (why: PullStateError["reason"]) => (e: unknown) =>
    e instanceof PullStateError && e.reason === why && e.issue === "stale";
  const merge = () => mergedRevision(f.conn, base, f.saved, f.op, proposal);
  const inspect = () => resolveProposal(f.conn, base, f.saved, f.op, n);
  move = () => {
    pull.head.sha = "b".repeat(40);
  };
  await assert.rejects(checkActivity(f.conn, f.saved, f.op, proposal), reason("head"));
  await assert.rejects(merge(), reason("head"));
  pull.head.sha = proposal.headSha;
  pull.base.sha = f.initial.head;
  await assert.rejects(inspect(), reason("base"));
  await assert.rejects(merge(), reason("base"));
  pull.base.sha = f.saved.head;
  pull.state = "closed";
  await assert.rejects(inspect(), reason("closed"));
  await assert.rejects(merge(), reason("closed"));
  await assert.rejects(exampleMerge(f.api, f.saved, proposal), /stale/);
  assert.equal(f.repo.head, f.saved.head);
  pull.state = "open";
  await assert.rejects(exampleMerge(f.api, f.saved, proposal), /stale/);
  pull.mergeable_state = "clean";
  const merged = await exampleMerge(f.api, f.saved, proposal);
  await assert.rejects(inspect(), reason("merged"));
  assert.equal((await merge()).head, merged);
});
