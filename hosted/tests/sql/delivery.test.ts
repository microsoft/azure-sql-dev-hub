import { test } from "node:test";
import assert from "node:assert/strict";
import { isolatedRelease } from "../delivery/checkout.ts";
import { readLedger } from "../../packages/azure/history.ts";
import { qualified } from "../../packages/azure/policy.ts";
import { localDatabase } from "../delivery/database.ts";
import { providers } from "../delivery/providers.ts";
import { job } from "../delivery/jobs.ts";
import { buildSite } from "../delivery/browser-site.ts";
import { workspace } from "../delivery/browser.ts";
import { exerciseUpload } from "../delivery/artifact.ts";
import { starter } from "../../scripts/starter.ts";

test(
  "a private save reaches workflow review, deployment on local SQL, recorded result and access removal",
  { timeout: 480000 },
  async (t) => {
    const temporary = await isolatedRelease();
    t.after(temporary.dispose);
    const site = await workspace(t, buildSite(temporary.root), "run");
    const session = await temporary.run.prepare(t, site.launch);
    assert.deepEqual(session.base, starter());
    assert.equal(await qualified(session.revision.repo, session.plan, session.plan.workflow), undefined);
    assert.equal(session.plan.sha, session.revision.head);
    assert.equal(session.policy.mode, "azure");
    const runner = job(session, temporary.root);
    const service = providers(session, runner);
    const reconnect = await site.leave();
    await runner.review();
    assert.deepEqual(service.scopes, []);
    assert.deepEqual(service.writes, []);
    await localDatabase(
      t,
      session,
      async () => {
        try {
          await session.main("deploy", runner.deployment);
        } finally {
          assert.deepEqual(service.unexpected, []);
        }
        service.verify();
      },
      async (login, admin) => {
        const recorded = await runner.record();
        await reconnect(session.approval);
        await site.finish(recorded);
        assert.equal(session.team.runs.length, 2);
        await runner.checkAccessRemoved();
        service.verify();
        session.endJobs();
        await site.checkApp((link) =>
          exerciseUpload(session, service.archive(), recorded, link, login, admin),
        );
      },
    );
  },
);

test(
  "an invalid review fails before Azure access and can be closed after losing the tab",
  { timeout: 120000 },
  async (t) => {
    const temporary = await isolatedRelease();
    t.after(temporary.dispose);
    const site = await workspace(t, buildSite(temporary.root), "simulated");
    const session = await temporary.run.prepare(t, site.launch);
    const runner = job(session, temporary.root);
    const service = providers(session, runner);
    const reconnect = await site.leave();
    await runner.review(false);
    assert.deepEqual(service.unexpected, []);
    assert.deepEqual(service.writes, []);
    assert.deepEqual(service.scopes, []);
    await reconnect(session.approval);
    await site.failed();
    await runner.checkAccessRemoved();
    assert.equal(session.team.runs.length, 2);
    const ledger = await readLedger(session.api, session.revision.repo);
    assert.ok(ledger?.snapshot.abandoned);
    assert.equal(ledger.snapshot.outcome, undefined);
    assert.equal(session.team.head, session.revision.head);
  },
);
