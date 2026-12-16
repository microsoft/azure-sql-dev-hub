import { starter } from "../../scripts/starter.ts";
import { historyFixture } from "./fixtures.ts";
import { previousStarters } from "../../packages/contracts/previous.ts";
import { type Revision } from "../../packages/github/repository.ts";
import { dispatch, refreshRun } from "../../packages/github/actions.ts";
import { type Files } from "../../packages/contracts/index.ts";
import { workflowPin } from "../../packages/azure/workflow.ts";
import { azureSimulation, demoAccount, demoPolicy } from "../../packages/rehearsal/azure.ts";
import { approve } from "../../packages/azure/plan.ts";
import { discover } from "../../packages/azure/preflight.ts";
import { begin, openOperation } from "../../packages/azure/operation.ts";
import { readLedger, recent } from "../../packages/azure/history.ts";
import { consent } from "../azure-fixture.ts";
const remember = async () => {};
const base = starter();
export async function rotatingRelease() {
  const old = Object.keys(previousStarters).find(
    (key) => previousStarters[key].workflow !== workflowPin(base),
  )!;
  const { saved, previous, world, connection } = await historyFixture(old);
  const { repo } = saved;
  const { arm, cloud } = azureSimulation();
  const { api } = connection;
  async function stage(files: Files, revision: Revision, rollback = false) {
    const prior = await readLedger(api, repo);
    const history = recent(prior);
    if (!rollback) delete history.rollback;
    const discovery = await discover(arm, repo, demoAccount, history.current?.plan);
    const policy = demoPolicy(repo, discovery.target, workflowPin(files));
    const verify = await refreshRun(
      connection,
      revision,
      await dispatch(connection, files, revision, remember),
    );
    const plan = await approve({ base: files, revision, verify, policy, history }, discovery, consent);
    const context = { arm, connection, base: files, revision, policy };
    const job = await openOperation(context, begin(plan, prior), { remember });
    await job.launch();
    return { context, job };
  }
  const first = await stage(previous, saved);
  const policy = demoPolicy(repo, first.job.current().plan, workflowPin(base));
  return { world, cloud, arm, connection, api, saved, first, policy, repo, stage, previous };
}
