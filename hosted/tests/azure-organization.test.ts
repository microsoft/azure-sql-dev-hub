import { test } from "node:test";
import assert from "node:assert/strict";
import { starter } from "../scripts/starter.ts";
import {
  simulation,
  simulatedSlug,
  ensurePilot,
  pilotName,
  simulatedOrg,
  initRepo,
} from "../packages/rehearsal/github.ts";
import { examplePull, exampleMerge } from "../packages/rehearsal/requests.ts";
import { azureSimulation, demoAccount, demoPolicy } from "../packages/rehearsal/azure.ts";
import { rehearse } from "../packages/rehearsal/release.ts";
import { guidedTarget, prepareSave, save, confirmConnection } from "../packages/github/repository.ts";
import { remoteRevision } from "../packages/github/compare.ts";
import { dispatch, requirePassed, refreshRun } from "../packages/github/actions.ts";
import { prepare, dueSoon, initialOperation } from "../packages/agent-handoff/request.ts";
import { startTask, refreshTask } from "../packages/agent-handoff/tasks.ts";
import { resolveProposal, recordReview, mergedRevision } from "../packages/agent-handoff/proposal.ts";
import { approve } from "../packages/azure/plan.ts";
import { checkRelease } from "../packages/azure/recovery.ts";
import { discover } from "../packages/azure/preflight.ts";
import { begin, openOperation } from "../packages/azure/operation.ts";
import { workflowPin } from "../packages/azure/workflow.ts";
import { qualified, subject } from "../packages/azure/policy.ts";
import { consent, issue } from "./azure-fixture.ts";

const base = starter();
const remember = async () => {};
async function fixture() {
  const changes: string[] = [];
  const { api, world } = simulation({
    delay: 0,
    intercept(method, path, response) {
      if (method !== "GET") changes.push(method + " " + path);
      return response;
    },
  });
  const personal = await initRepo(world, pilotName);
  await ensurePilot(world);
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug, "Demo-Team");
  assert.ok(installation?.organization);
  assert.equal(installation.create, false);
  const connection = { api, owner, installation };
  const target = await guidedTarget(connection, pilotName);
  const draft = await prepareSave(base, base, owner, pilotName, undefined, target);
  const individual = { api, owner, installation: (await api.installation(owner, simulatedSlug))! };
  return {
    api,
    world,
    personal,
    team: world.repos[1],
    changes,
    owner,
    connection,
    individual,
    target,
    draft,
  };
}

test("keep a selected organization separate from a same-name personal repository", async () => {
  const { api, world, changes, owner, personal, team, connection, individual, target, draft } =
    await fixture();
  const { repo } = target;
  assert.deepEqual(repo.operator, owner);
  assert.equal(repo.owner.login, simulatedOrg.login);
  assert.equal(await api.installation(owner, simulatedSlug, "missing-team"), undefined);
  await assert.rejects(save(individual, base, undefined, draft, remember), /access/);
  await assert.rejects(
    save(connection, base, undefined, await prepareSave(base, base, owner, "other"), remember),
    /access/,
  );
  await assert.rejects(
    save(
      { ...individual, installation: { ...individual.installation, create: false } },
      base,
      undefined,
      await prepareSave(base, base, owner, "other"),
      remember,
    ),
    /access/,
  );
  await assert.rejects(
    confirmConnection({ ...connection, owner: { id: "45", login: "new-user" } }, repo),
    /account/,
  );
  await assert.rejects(confirmConnection(connection, { ...repo, operator: undefined }), /account/);
  await assert.rejects(
    confirmConnection(connection, { ...repo, owner: { ...repo.owner, id: "90" } }),
    /account/,
  );
  team.meta.permissions.push = false;
  await assert.rejects(save(connection, base, undefined, draft, remember), /policy/);
  team.meta.permissions.push = true;
  team.meta.private = false;
  await assert.rejects(save(connection, base, undefined, draft, remember), /policy/);
  team.meta.private = true;
  assert.equal(changes.length, 0);
  const revision = await save(connection, base, undefined, draft, remember);
  assert.equal(revision.head, team.head);
  const imported = await remoteRevision(connection, base, pilotName);
  assert.deepEqual(imported.repo, revision.repo);
  assert.equal(imported.head, revision.head);
  assert.equal(imported.digest, revision.digest);
  assert.equal(world.repos.length, 2);
  assert.equal(Object.keys(personal.commits).length, 1);
  assert.ok(changes.every((path) => path.includes("/repos/demo-team/team-pilot/")));
});

test("bind the organization, operator and independent reviewer across an agent PR, CI and release", async () => {
  const { api, owner, team, connection, draft } = await fixture();
  const first = await save(connection, base, undefined, draft, remember);
  const { files, request } = await prepare(first, { ...dueSoon, provider: "github-copilot" });
  assert.equal(request.actor, owner.id);
  const saved = await save(
    connection,
    base,
    first,
    await prepareSave(base, files, owner, pilotName, first),
    remember,
  );
  const { repo } = saved;
  const op = initialOperation(request, saved.head);
  const started = await startTask(connection, base, saved, op, remember, true);
  const task = await refreshTask(connection, repo, started);
  assert.equal(task.state, "completed");
  assert.equal(team.tasks[0].creator.id, 41);
  assert.equal(team.tasks[0].owner.id, 57);
  const number = await examplePull(api, saved, request);
  const proposal = await resolveProposal(connection, base, saved, task, number);
  const reviewed = await recordReview(connection, base, saved, task, proposal, proposal.proposal.headSha);
  await exampleMerge(api, saved, reviewed);
  const revision = await mergedRevision(connection, base, saved, task, reviewed);
  team.pulls[0].merged_by = { login: "other", id: 44, type: "User" };
  await assert.rejects(mergedRevision(connection, base, saved, task, reviewed), /policy/);
  const verify = await refreshRun(connection, revision, await dispatch(connection, base, revision, remember));
  await requirePassed(connection, base, revision, verify);
  const { arm } = azureSimulation();
  const discovery = await discover(arm, repo, demoAccount);
  const pin = workflowPin(base);
  const policy = demoPolicy(repo, discovery.target, pin);
  assert.equal(await qualified(repo, discovery.target, pin), undefined);
  const review = { base, revision, verify, policy, history: {} };
  const plan = await approve(review, discovery, consent);
  assert.equal(plan.githubOwnerId, "57");
  assert.equal(plan.githubActorId, "41");
  assert.match(subject(repo, pin, "2024", plan.sha), /^repository_owner_id:57:.*:actor_id:41$/);
  for (const change of [
    { githubActorId: "42" },
    { githubOwnerId: "41" },
    { reviewerId: "41" },
    { reviewerId: "57" },
  ])
    await assert.rejects(
      approve({ ...review, policy: { ...policy, ...change } }, discovery, consent),
      issue("binding"),
    );
  const context = { arm, base, revision, connection, policy };
  const operation = await openOperation(context, begin(plan), { remember });
  await operation.launch();
  await rehearse(context, operation.current(), operation.phase);
  const result = await operation.settle();
  assert.ok(result);
  assert.equal(result.receipt.sha, revision.head);
  assert.equal((await checkRelease(arm, connection, repo, policy, result)).origin, result.evidence.origin);
});
