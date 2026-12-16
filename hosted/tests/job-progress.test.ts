import { test } from "node:test";
import assert from "node:assert/strict";
import { prepared } from "./workflow-fixture.ts";
import { checkSteps, dispatch } from "../packages/github/actions.ts";
import { GitHubError } from "../packages/github/api.ts";
import { jobProgress } from "../packages/github/job-progress.ts";

test("read verification steps for one attempt without reading logs, storing payloads or dispatching another job", async () => {
  const calls: string[] = [];
  let reading = false;
  const f = await prepared({
    async intercept(method, path, response) {
      if (!reading) return response;
      calls.push(method + " " + path);
      if (!path.endsWith("/jobs")) return response;
      const result = await response.json();
      const job = result.jobs[0];
      job.html_url = "https://invalid.example.net/untrusted";
      job.runner_name = "private-runner";
      Object.assign(job.steps[0], {
        started_at: "2026-12-10T15:01:01Z",
        completed_at: "2026-12-10T07:02:02.005-08:00",
      });
      job.steps[1].conclusion = "skipped";
      job.steps[2].conclusion = "timed_out";
      job.steps[3] = { name: "unrecognized", conclusion: "success", status: "completed" };
      return Response.json(result);
    },
  });
  const { connection, revision, base } = f;
  const run = await dispatch(connection, base, revision, async () => {});
  const original = structuredClone(run);
  reading = true;
  const report = await jobProgress(connection, revision, run);
  const route = "GET /repos/demo-owner/launch/actions/runs/" + run.id;
  assert.deepEqual(calls, [route, route + "/attempts/1/jobs", route]);
  assert.equal(report.jobs.length, 1);
  const first = report.jobs[0];
  assert.equal(first.job, "verify");
  assert.equal(first.state, "passed");
  assert.deepEqual(
    first.steps.map((s) => s.name),
    checkSteps,
  );
  assert.deepEqual(
    first.steps.map((s) => s.state),
    ["passed", "skipped", "failed", "unreported"],
  );
  assert.equal(first.steps[0].durationMs, 61005);
  assert.doesNotMatch(
    JSON.stringify(report),
    /unrecognized|private-runner|untrusted|demo-owner|[0-9a-f]{40}/,
  );
  assert.deepEqual(run, original);
});

test("jobs from a different attempt, commit or run and ambiguous results cannot describe this check", async () => {
  let fault = "";
  let reads = 0;
  const f = await prepared({
    async intercept(_method, path, response) {
      if (!fault || !path.includes("/actions/runs/")) return response;
      const data = await response.json();
      if (path.endsWith("/jobs")) {
        const job = data.jobs[0];
        if (fault === "jobrun") job.run_id++;
        if (fault === "jobattempt") job.run_attempt++;
        if (fault === "sha") job.head_sha = "f".repeat(40);
        if (fault === "extra") data.total_count++;
        if (fault === "step") job.steps.push(job.steps[0]);
        if (fault === "name") job.name = "deliver / deploy";
        if (fault === "id") job.id = "1/../2";
        if (fault === "empty") {
          data.jobs = [];
          data.total_count = 0;
        }
      } else {
        reads++;
        if (fault === "rerun" && reads === 2) data.run_attempt++;
        if (fault === "mismatch") data.workflow_id++;
      }
      return Response.json(data);
    },
  });
  const run = await dispatch(f.connection, f.base, f.revision, async () => {});
  for (fault of ["jobrun", "jobattempt", "sha", "extra", "step", "name", "id", "rerun", "mismatch"]) {
    reads = 0;
    await assert.rejects(jobProgress(f.connection, f.revision, run), GitHubError, fault);
  }
  fault = "empty";
  assert.deepEqual((await jobProgress(f.connection, f.revision, run)).jobs, []);
  const blocked = {
    ...f.connection,
    installation: { ...f.connection.installation, actionsRead: false, actions: false },
  };
  reads = 0;
  await assert.rejects(jobProgress(blocked, f.revision, run), GitHubError);
  await assert.rejects(
    jobProgress({ ...f.connection, owner: { ...f.connection.owner, id: "88" } }, f.revision, run),
    GitHubError,
  );
  await assert.rejects(jobProgress(f.connection, f.revision, { ...run, id: undefined }), GitHubError);
  assert.equal(reads, 0);
});

test("a protected workflow can be inspected while waiting, without approving or advancing it", async () => {
  const f = await prepared();
  const { run, job } = await f.start();
  const before = structuredClone(f.world);
  const snapshot = await jobProgress(f.connection, f.revision, run);
  assert.deepEqual(
    snapshot.jobs.map((j) => [j.job, j.state]),
    [
      ["review", "passed"],
      ["deploy", "waiting"],
    ],
  );
  assert.equal(snapshot.jobs[1].steps[0].state, "unreported");
  assert.deepEqual(f.world, before);
  job.conclusion = "success";
  job.status = "completed";
  const completed = await jobProgress(f.connection, f.revision, run);
  assert.deepEqual(
    completed.jobs.map((j) => j.job),
    ["review", "deploy", "record"],
  );
  assert.ok(completed.jobs.every((j) => j.steps[0].state === "passed"));
  assert.equal(run.result, "queued");
});
