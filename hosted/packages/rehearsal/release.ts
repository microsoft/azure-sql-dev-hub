import { canonical } from "../contracts/index.ts";
import { ensure } from "../azure/arm.ts";
import { recordResult } from "../azure/history.ts";
import { activeAssignment, type Owner, type Operation } from "../azure/operation.ts";
import { execute, type Phase } from "../azure/release.ts";
import { approvalText, confirmJob, dispatchInputs, sourceForJob } from "../azure/workflow.ts";
import { azureSimulation, environments } from "./azure.ts";
import { simulatedProbe } from "./builder.ts";
import { providers } from "./github.ts";

// Replay the protected job using only loopback provider objects. Keep the
// mock job changes isolated until completion so a tab reload can resume it.
// Real Actions runs keep executing independently of the browser.
export async function rehearse(context: Owner, state: Operation, progress: (p: Phase) => Promise<void>) {
  const {
    arm,
    policy,
    connection: { api },
    revision: { repo },
    base,
  } = context;
  const github = providers.get(api);
  const azure = environments.get(arm);
  const { intent, run } = state;
  ensure(
    github &&
      azure &&
      api.simulation &&
      policy.mode === "simulation" &&
      intent &&
      run?.id &&
      state.grantedAt &&
      !state.revokedAt &&
      !state.cancelledAt,
    "binding",
  );
  const repository = github.world.repos.find((item) => String(item.meta.id) === repo.id);
  const job = repository?.runs.find((item) => String(item.id) === run.id);
  const inputs = await dispatchInputs(intent);
  ensure(
    job?.inputs && canonical(job.inputs) === canonical(inputs) && !job.conclusion && job.run_attempt === 1,
    "operation",
  );
  const grant = activeAssignment(context, state);
  const reviewComment = approvalText(inputs.review_digest);
  if (job.approval) ensure(job.approval === reviewComment, "approval");
  job.approval = reviewComment;
  job.status = "in_progress";
  await github.persist?.(github.world);
  let result = azure.cloud.completed;
  if (!result || result.plan.operationId !== state.plan.operationId) {
    const { review } = await sourceForJob(api, repo, inputs, base, policy);
    const candidate = structuredClone(azure.cloud);
    const simulated = azureSimulation({ cloud: candidate });
    result = await execute({
      arm: simulated.arm,
      grant,
      review,
      login: "owner@example.invalid",
      authorize: () => confirmJob(api, repo, grant.runId, inputs, policy, review.revision),
      // SQL is simulated here. The separate test:sql suite covers real SQL
      // and DAB. A rehearsal never reports an Azure SQL read or write.
      migrate: async () => {},
      progress,
      probe: simulatedProbe,
    });
    candidate.completed = result;
    await azure.persist?.(candidate);
    Object.assign(azure.cloud, candidate);
  }
  await recordResult(api, repo, intent, result);
  job.status = "completed";
  job.conclusion = "success";
  await github.persist?.(github.world);
}
