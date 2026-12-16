import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { readFileSync } from "node:fs";
import type { Controls } from "../../packages/checks/controls.ts";
import { starter, packageStarter } from "../../scripts/starter.ts";
import { main } from "../../scripts/release/run.ts";
import { GitHub } from "../../packages/github/api.ts";
import { guidedTarget } from "../../packages/github/repository.ts";
import { remoteRevision } from "../../packages/github/compare.ts";
import { readLedger } from "../../packages/azure/history.ts";
import { targetOf, type Target } from "../../packages/azure/inventory.ts";
import {
  simulation,
  ensurePilot,
  simulatedGrant,
  simulatedSlug,
  pilotName,
  simulatedOrg,
} from "../../packages/rehearsal/github.ts";
import { azureSimulation, demoAccount } from "../../packages/rehearsal/azure.ts";
import { workflowPin } from "../../packages/azure/workflow.ts";
import { qualified } from "../../packages/azure/policy.ts";
import { readAccess } from "../../packages/azure/access.ts";
export interface Launch {
  github: ReturnType<typeof simulation>;
  azure: ReturnType<typeof azureSimulation>;
  target: Target;
}
export async function prepare(t: TestContext, launch: (context: Launch) => Promise<string>) {
  const base = starter();
  // Hold verification open until the isolated checkout completes.
  const github = simulation({ delay: 1200000 });
  const azure = azureSimulation();
  const controls: Controls = JSON.parse(
    readFileSync(new URL("../../.cache/host/web/controls.json", import.meta.url), "utf8"),
  );
  assert.deepEqual<Controls>(controls, {
    v: 1,
    build: "test-stage",
    paused: [],
    starterHash: (await packageStarter(base)).hash,
  });
  const services: { request: typeof fetch } = {
    request: async () => {
      throw new Error("Unexpected network request");
    },
  };
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "https://api.github.com") return github.send(input, init);
    if (url.href === "https://studio.example.org/controls.json") {
      assert.equal(init?.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.ok(!new Headers(init.headers).has("authorization"));
      assert.equal(init.cache, "no-store");
      assert.equal(init.referrerPolicy, "no-referrer");
      return Response.json(controls);
    }
    return services.request(input, init);
  };
  const network = t.mock.method(globalThis, "fetch", transport);
  const api = new GitHub(simulatedGrant());
  t.after(() => {
    api.disconnect();
    github.api.disconnect();
    azure.arm.close();
  });
  await ensurePilot(github.world);
  const team = github.world.repos[0];
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug, simulatedOrg.login);
  assert.ok(installation?.organization);
  const connection = { api, owner, installation };
  const destination = await guidedTarget(connection, pilotName);
  const target = await targetOf(destination.repo, demoAccount);
  const approval = await launch({ github, azure, target });
  const revision = await remoteRevision(connection, base, pilotName);
  const { repo } = revision;
  assert.deepEqual(repo, destination.repo);
  const policy = await qualified(repo, target, workflowPin(base));
  assert.ok(policy);
  const ledger = await readLedger(api, repo);
  assert.ok(ledger);
  const { plan, access } = ledger.snapshot;
  const run = team.runs.find((r) => r.inputs);
  assert.ok(run?.inputs);
  const grant = { repo, policy, plan, access, runId: String(run.id) };
  const active = await readAccess(azure.arm, grant);
  assert.ok(active.assignment && active.credential);
  return {
    base,
    revision,
    policy,
    plan,
    approval,
    checkAccess: () => readAccess(azure.arm, grant),
    grant,
    run,
    inputs: run.inputs,
    main,
    team,
    azure,
    api,
    services,
    controls,
    endJobs: () => network.mock.restore(),
  };
}
