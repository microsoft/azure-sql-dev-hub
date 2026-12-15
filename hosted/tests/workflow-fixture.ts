import { starter } from "../scripts/starter.ts";
import { prepareSave, save } from "../packages/github/repository.ts";
import { dispatch, refreshRun } from "../packages/github/actions.ts";
import { simulation, simulatedSlug, type Scenario } from "../packages/rehearsal/github.ts";
import { azureSimulation, demoAccount, demoPolicy } from "../packages/rehearsal/azure.ts";
import { checkRole, prepareIdentity, type Assignment } from "../packages/azure/access.ts";
import { approve } from "../packages/azure/plan.ts";
import { discover } from "../packages/azure/preflight.ts";
import { caller, callerPath, dispatchInputs } from "../packages/azure/workflow.ts";
import { recordIntent, releaseIntent } from "../packages/azure/history.ts";
import { consent } from "./azure-fixture.ts";
export const pin = "b".repeat(40);
export async function prepared(options: Scenario = {}) {
  const { api, world } = simulation({ delay: 0, ...options });
  const owner = await api.user();
  const connection = { api, owner, installation: (await api.installation(owner, simulatedSlug))! };
  const base = { ...starter(), [callerPath]: caller(pin) };
  const draft = await prepareSave(base, base, owner, "launch");
  const remember = async () => {};
  const revision = await save(connection, base, undefined, draft, remember);
  const { repo } = revision;
  const check = await dispatch(connection, base, revision, remember);
  const verify = await refreshRun(connection, revision, check);
  const { arm, cloud } = azureSimulation();
  const discovery = await discover(arm, repo, demoAccount);
  const policy = demoPolicy(repo, discovery.target, pin);
  const review = { revision, verify, base, history: {}, policy };
  const plan = await approve(review, discovery, consent);
  const binding = { plan, repo, policy };
  await checkRole(arm, binding);
  const access = await prepareIdentity(arm, binding, undefined, {}, remember);
  const intent = releaseIntent(plan, access, {});
  const submit = () => recordIntent(api, repo, undefined, intent);
  const start = async () => {
    const ledger = await submit();
    const inputs = await dispatchInputs(ledger);
    const run = await dispatch(connection, base, revision, remember, { operation: plan.operationId, inputs });
    const grant: Assignment = { ...binding, access, runId: run.id! };
    return { run, ledger, inputs, grant, job: world.repos[0].runs.at(-1)! };
  };
  return {
    arm,
    cloud,
    base,
    repo,
    api,
    connection,
    world,
    revision,
    plan,
    policy,
    access,
    submit,
    start,
    intent,
  };
}
