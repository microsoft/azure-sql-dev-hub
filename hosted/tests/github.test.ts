import { test } from "node:test";
import assert from "node:assert/strict";
import { starter } from "../scripts/starter.ts";
import { GitHubError, GitHub, repoName, type Issue } from "../packages/github/api.ts";
import {
  simulation,
  simulatedSlug,
  simulatedGrant,
  contents,
  initRepo,
  commitFiles,
  type Scenario,
} from "../packages/rehearsal/github.ts";
import {
  save,
  prepareSave,
  guidedTarget,
  inspect,
  readFiles,
  type Connection,
  type Revision,
  type SaveIntent,
} from "../packages/github/repository.ts";
import { dispatch, refreshRun, requirePassed, runRecord, type Run } from "../packages/github/actions.ts";
import { compile, getModel } from "../packages/compiler/model.ts";

const base = starter();
const name = "northwind";
const isIssue = (issue: Issue) => (e: unknown) => e instanceof GitHubError && e.issue === issue;
async function setup(options: Scenario = {}) {
  const calls: string[] = [];
  const { api, world } = simulation({
    delay: 0,
    ...options,
    intercept(method, path, reply) {
      calls.push(method + " " + path);
      return options.intercept ? options.intercept(method, path, reply) : reply;
    },
  });
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug);
  assert.ok(installation);
  const connection: Connection = { api, owner, installation };
  let operation = await prepareSave(base, base, owner, name);
  const write = async (op: SaveIntent) => {
    operation = structuredClone(op);
  };
  async function resume(prior?: Revision) {
    return save(connection, base, prior, operation, write);
  }
  const start = async (revision: Revision) => {
    let run: Run | undefined;
    await dispatch(connection, base, revision, async (item) => {
      run = item;
    });
    assert.ok(run);
    return run;
  };
  return {
    connection,
    world,
    api,
    owner,
    calls,
    resume,
    start,
    write,
    get operation() {
      return operation;
    },
  };
}
test("one private save, safe subsequent edit and readback on the actual default branch", async () => {
  const f = await setup();
  const first = await f.resume();
  assert.equal(first.repo.branch, "trunk");
  const target = f.world.repos[0];
  assert.deepEqual(contents(target), base);
  assert.equal(target.meta.private, true);
  assert.equal(target.runs.length, 0);
  assert.equal(f.calls.filter((c) => c.includes("POST /user/repos")).length, 1);
  const edited = compile(base, { ...getModel(base), businessName: "Fabrikam" });
  await f.write(await prepareSave(base, edited, f.owner, name, first));
  const next = await f.resume(first);
  assert.equal(target.head, next.head);
  assert.equal(target.commits[next.head].parents[0].sha, first.head);
  assert.deepEqual(contents(target), edited);
  const tree = await inspect(f.api, next.repo, next.head);
  assert.deepEqual({ ...(await readFiles(f.api, next.repo, tree.entries, base)) }, edited);
  await f.write(await prepareSave(base, edited, f.owner, name, next));
  assert.deepEqual(await f.resume(next), next);
  assert.equal(f.calls.filter((c) => c.startsWith("PATCH")).length, 2);
});
test("lost create and reference responses recover the same operation, repo and commit", async () => {
  const fault = new Set(["POST /user/repos", "PATCH /repos/demo-owner/northwind/git/refs/heads/trunk"]);
  const f = await setup({
    intercept(method, path, reply) {
      if (fault.delete(method + " " + path)) throw Error("lost acknowledgement");
      return reply;
    },
  });
  await assert.rejects(f.resume(), isIssue("unconfirmed"));
  assert.equal(f.operation.repo, undefined);
  assert.equal(f.world.repos.length, 1);
  await assert.rejects(f.resume(), isIssue("network"));
  const expected = f.operation.candidate;
  assert.equal((await f.resume()).head, expected);
  assert.equal(
    f.calls.filter((c) => c === "POST /user/repos" || c.endsWith("/git/commits") || c.startsWith("PATCH"))
      .length,
    3,
  );
});
test("no network mutation when persistence fails, the actor changes, or a sensitive value appears", async () => {
  const f = await setup();
  await assert.rejects(
    save(f.connection, base, undefined, f.operation, async () => {
      throw Error("quota");
    }),
    /quota/,
  );
  await assert.rejects(
    save({ ...f.connection, owner: { ...f.owner, id: "999" } }, base, undefined, f.operation, f.write),
    isIssue("account"),
  );
  await assert.rejects(
    prepareSave(base, { ...base, "dab/ui/src/theme.css": "pwd=example" }, f.owner, name),
    isIssue("policy"),
  );
  assert.equal(f.world.repos.length, 0);
  for (const bad of [
    "..",
    "a..b",
    "redacted/target",
    "target.git",
    "foo?other",
    "@user",
    "a b",
    "ghp_" + "x".repeat(24),
    "github_pat_" + "q".repeat(28),
  ])
    assert.throws(() => repoName(bad));
});
test("a collision cannot be adopted on retry. Only explicit review of a clean initial README is eligible", async () => {
  const f = await setup();
  const repo = await initRepo(f.world, name);
  await assert.rejects(f.resume(), isIssue("conflict"));
  await assert.rejects(f.resume(), isIssue("conflict"));
  assert.ok(!f.calls.some((c) => c.startsWith("PATCH")));
  const target = await guidedTarget(f.connection, name);
  assert.equal(target.readme, "# northwind\n");
  await f.write(await prepareSave(base, base, f.owner, name, undefined, target));
  const saved = await f.resume();
  assert.equal(saved.repo.id, String(repo.meta.id));
  await assert.rejects(guidedTarget(f.connection, name), isIssue("policy"));
});
test("a moved head and additional automation block writes even for non-overlapping edits", async () => {
  const f = await setup();
  const saved = await f.resume();
  const repo = f.world.repos[0];
  const moved = await commitFiles(repo, { ...base, ".github/workflows/other.yml": "name: Unexpected" });
  repo.head = moved;
  await f.write(await prepareSave(base, base, f.owner, name, saved));
  await assert.rejects(f.resume(saved), isIssue("stale"));
  assert.equal(repo.head, moved);
  await assert.rejects(f.start(saved), isIssue("stale"));
  assert.equal(repo.runs.length, 0);
});
test("reconfirm private installation access by numeric ID and reject unsafe, altered and truncated trees", async () => {
  for (const fault of ["noAccess", "public", "link", "truncated", "changed", "moved", "foreign"]) {
    const f = await setup({
      async intercept(method, path, reply) {
        if (!reply.ok) return reply;
        const row = await reply.json();
        if (path.endsWith("/repositories") && fault === "noAccess") row.repositories = [];
        if (method === "POST" && path === "/user/repos" && fault === "public") row.private = false;
        if (method === "GET" && path.endsWith("/northwind") && fault === "foreign") row.id++;
        if (method === "GET" && path.includes("/git/trees/") && row.tree.length > 1) {
          if (fault === "link") row.tree[0].mode = "120000";
          if (fault === "truncated") row.truncated = true;
          if (fault === "changed") row.tree[0].sha = "f".repeat(40);
        }
        if (path.endsWith("/git/commits") && fault === "moved") f.world.repos[0].head = "a".repeat(40);
        return Response.json(row);
      },
    });
    await assert.rejects(f.resume(), GitHubError, fault);
    assert.equal(f.calls.filter((c) => c.startsWith("PATCH")).length, 0, fault);
    if (fault === "noAccess") assert.equal(f.operation.repo?.id, "1000");
  }
});
test("track verification against an exact revision, job, attempt and four successful steps", async () => {
  const f = await setup();
  const saved = await f.resume();
  const run = await f.start(saved);
  const checked = await refreshRun(f.connection, saved, run);
  assert.equal(checked.result, "passed");
  assert.equal(runRecord(checked).environment, "simulation");
  assert.equal((await requirePassed(f.connection, base, saved, checked)).attempt, 1);
  const raw = f.world.repos[0].runs[0];
  raw.run_attempt++;
  await assert.rejects(requirePassed(f.connection, base, saved, checked), isIssue("stale"));
  raw.head_sha = "a".repeat(40);
  await assert.rejects(refreshRun(f.connection, saved, checked), isIssue("stale"));
});
test("skips, other failures and identity drift never turn a green workflow into SQL evidence", async () => {
  let fault = "step";
  const f = await setup({
    async intercept(method, path, reply) {
      if (!path.includes("/actions/runs/")) return reply;
      const row = await reply.json();
      if (path.endsWith("/jobs")) {
        if (fault === "run") row.jobs[0].run_id++;
        if (fault === "step") row.jobs[0].steps[2].conclusion = "skipped";
        if (fault === "job") row.jobs[0].conclusion = "skipped";
      } else {
        if (fault === "failure") row.conclusion = "failure";
        if (fault === "other") row.triggering_actor.id = 20;
        if (fault === "wrong") row.repository.id = 21;
      }
      return Response.json(row);
    },
  });
  const saved = await f.resume();
  const run = await f.start(saved);
  for (fault of ["step", "job", "failure", "run"])
    assert.equal((await refreshRun(f.connection, saved, run)).result, "failed");
  for (fault of ["other", "wrong"])
    await assert.rejects(refreshRun(f.connection, saved, run), isIssue("stale"));
});
test("a lost dispatch response reconciles by operation before any further attempt", async () => {
  const f = await setup({
    intercept(method, path, reply) {
      if (path.endsWith("/dispatches")) throw Error("lost reply");
      return reply;
    },
  });
  const saved = await f.resume();
  let intent: Run | undefined;
  await assert.rejects(
    dispatch(f.connection, base, saved, async (run) => {
      intent = run;
    }),
    isIssue("unconfirmed"),
  );
  assert.ok(intent);
  assert.equal(intent.result, "unconfirmed");
  const confirmed = await refreshRun(f.connection, saved, intent);
  assert.equal(confirmed.result, "passed");
  const { runs } = f.world.repos[0];
  assert.equal(runs.length, 1);
  runs.push({ ...runs[0], id: 777 });
  await assert.rejects(refreshRun(f.connection, saved, intent), isIssue("unconfirmed"));
});
test("rate limits, revocation, hostile redirects, invalid JSON and secret-bearing errors are bounded", async () => {
  let calls = 0;
  const api = new GitHub(simulatedGrant(), async (_url, init) => {
    assert.equal(init?.redirect, "error");
    const status = [429, 200, 401][calls++];
    return new Response("opaque private data", {
      status,
      headers: { "retry-after": "99999", "X-GitHub-Request-Id": "ABA12:FFF1" },
    });
  });
  await assert.rejects(api.get("/user/../repos"), isIssue("invalid"));
  await assert.rejects(
    api.user(),
    (e) =>
      e instanceof GitHubError &&
      e.issue === "rate" &&
      e.retrySeconds === 3600 &&
      e.requestId === "ABA12:FFF1",
  );
  await assert.rejects(api.user(), isIssue("provider"));
  await assert.rejects(api.user(), isIssue("expired"));
  await assert.rejects(api.user(), isIssue("expired"));
  assert.equal(calls, 3);
});

test("accept bounded lists only on the two PR reads, never on individual pulls or mutations", async () => {
  const path = "/repos/octo/board/pulls";
  let response: unknown = [{ number: 2 }];
  const api = new GitHub(simulatedGrant(), async () => Response.json(response));
  for (const suffix of ["", "?state=all&base=release%2Fspring", "/2/reviews?per_page=100"])
    assert.deepEqual(await api.get(path + suffix), { items: response });
  await assert.rejects(api.get(path + "/2"), isIssue("integrity"));
  await assert.rejects(api.post(path, {}), isIssue("integrity"));
  await assert.rejects(api.post(path + "/2/reviews", {}), isIssue("integrity"));
  for (response of [Array(101).fill({}), { items: [] }, [null], ["title"]])
    await assert.rejects(api.get(path), isIssue("integrity"));
});

test("visibility of action runs cannot authorize a workflow dispatch", async () => {
  const { api } = simulation({
    async intercept(_method, path, reply) {
      if (path !== "/user/installations") return reply;
      const data = await reply.json();
      data.installations[0].permissions.actions = "read";
      return Response.json(data);
    },
  });
  const install = await api.installation(await api.user(), simulatedSlug);
  assert.equal(install?.actionsRead, true);
  assert.equal(install?.actions, false);
});
