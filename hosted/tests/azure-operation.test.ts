import { test } from "node:test";
import assert from "node:assert/strict";
import {
  begin,
  openOperation,
  validateOperation,
  activeAssignment,
  type Operation,
} from "../packages/azure/operation.ts";
import { addresses } from "../packages/azure/inventory.ts";
import { pending, readLedger } from "../packages/azure/history.ts";
import { readAccess } from "../packages/azure/access.ts";
import { phases } from "../packages/azure/release.ts";
import { azureSimulation } from "../packages/rehearsal/azure.ts";
import { type Scenario } from "../packages/rehearsal/github.ts";
import { rehearse } from "../packages/rehearsal/release.ts";
import { prepared } from "./workflow-fixture.ts";
import { issue } from "./azure-fixture.ts";

async function rehearsal(options: Scenario = {}) {
  const gh = await prepared(options);
  const ctx = { ...gh, ...azureSimulation() };
  let checkpoint = begin(ctx.plan);
  const reload = () =>
    openOperation(ctx, structuredClone(checkpoint), {
      remember: async (next) => {
        await validateOperation(next, ctx.revision, true);
        checkpoint = structuredClone(next);
      },
    });
  return { ctx, reload, current: () => checkpoint };
}
test("an uncertain dispatch is found by revision and publish ID before granting access", async () => {
  let attempts = 0;
  const { ctx, reload, current } = await rehearsal({
    intercept(method, path, response) {
      if (method === "POST" && path.endsWith("/deploy.yml/dispatches")) {
        attempts++;
        throw Error("response lost");
      }
      return response;
    },
  });
  await assert.rejects((await reload()).launch());
  assert.equal(current().run?.result, "unconfirmed");
  assert.equal(current().run?.id, undefined);
  assert.equal(ctx.cloud.resources[addresses(ctx.plan).federation], undefined);
  const next = await reload();
  await next.launch();
  assert.equal(current().run?.result, "waiting");
  assert.ok(current().grantedAt);
  await (await reload()).launch();
  assert.equal(attempts, 1);
  assert.equal(ctx.world.repos[0].runs.length, 2);
  await next.cancel();
  assert.equal(current().run?.result, "cancelled");
  await (await reload()).close();
  const ledger = await readLedger(ctx.api, ctx.repo);
  assert.ok(ledger?.snapshot.abandoned && !pending(ledger));
  assert.deepEqual(await readAccess(ctx.arm, activeAssignment(ctx, current())), {
    credential: false,
    assignment: false,
  });
  assert.ok(ctx.cloud.resources[addresses(ctx.plan).rg]);
});
test("recover intent write after network loss and resume an interrupted mock job without issuing another grant", async () => {
  let missed = false;
  const { ctx, reload, current } = await rehearsal({
    intercept(method, path, response) {
      if (!missed && method === "POST" && path.endsWith("/git/refs") && response.ok) {
        missed = true;
        throw Error("response lost");
      }
      return response;
    },
  });
  await assert.rejects((await reload()).launch());
  assert.ok(current().setup.access);
  assert.equal(current().intent, undefined);
  const machine = await reload();
  await machine.launch();
  const access = await readAccess(ctx.arm, activeAssignment(ctx, current()));
  assert.deepEqual(access, { credential: true, assignment: true });
  await assert.rejects(machine.close(), issue("pending"));
  await assert.rejects(
    rehearse(ctx, current(), async (phase) => {
      await machine.phase(phase);
      if (phase === "database") throw Error("tab closed");
    }),
    /tab closed/,
  );
  assert.equal(current().phase, "database");
  assert.equal(ctx.cloud.resources[addresses(ctx.plan).builder], undefined);
  const resumed = await reload();
  assert.equal((await resumed.refresh()).result, "running");
  const observed: string[] = [];
  await rehearse(ctx, current(), async (phase) => {
    observed.push(phase);
    await resumed.phase(phase);
  });
  assert.deepEqual(observed, phases);
  const outcome = await (await reload()).settle();
  assert.equal(outcome?.receipt.environment, "simulation");
  assert.equal(outcome?.receipt.sha, ctx.revision.head);
  assert.equal(outcome?.receipt.runId, current().run?.id);
  assert.ok(current().revokedAt);
  assert.equal(ctx.world.repos[0].runs.length, 2);
  assert.deepEqual((await readLedger(ctx.api, ctx.repo))?.snapshot.outcome, outcome);
  assert.deepEqual(await readAccess(ctx.arm, activeAssignment(ctx, current())), {
    credential: false,
    assignment: false,
  });
});
test("reject mismatched local state, cancelled approval and a success flag without independent evidence", async () => {
  const { ctx, current, reload } = await rehearsal();
  await (await reload()).launch();
  const op = current();
  for (const edit of [
    { plan: { ...op.plan, app: "board-000000000000" } },
    { run: { ...op.run, kind: "verify" } },
    { run: { ...op.run, simulation: false } },
    { history: { current: {} } },
    { setup: {} },
    { phase: "invented" },
  ]) {
    await assert.rejects(validateOperation({ ...op, ...edit } as Operation, ctx.revision, true));
  }
  const job = ctx.world.repos[0].runs.at(-1)!;
  job.approval = "other approval";
  await assert.rejects(
    rehearse(ctx, current(), async () => {}),
    issue("approval"),
  );
  job.conclusion = "success";
  job.status = "completed";
  await assert.rejects((await reload()).settle(), issue("history"));
  assert.ok(current().revokedAt);
});
