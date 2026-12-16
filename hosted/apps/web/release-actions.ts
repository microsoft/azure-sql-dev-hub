import { type Files } from "../../packages/contracts/index.ts";
import { type Connection } from "../../packages/github/repository.ts";
import { active } from "../../packages/github/actions.ts";
import { ensure } from "../../packages/azure/arm.ts";
import { type AzureSession } from "../../packages/azure/signin.ts";
import { approve, type Consent } from "../../packages/azure/plan.ts";
import { checkRole } from "../../packages/azure/access.ts";
import { begin, openOperation, type Owner } from "../../packages/azure/operation.ts";
import { recent } from "../../packages/azure/history.ts";
import { withPhaseTimes } from "../../packages/azure/phase-times.ts";
import { type Phase } from "../../packages/azure/release.ts";
import type { Action } from "../../packages/checks/events.ts";
import { policyFor, type Selection } from "./azure-target.ts";
import { type Environment, type Journal } from "./journal.ts";
import { jobResult, milestone, note } from "./diagnostics.ts";
import { available } from "../../packages/checks/controls.ts";
import { config } from "../config.ts";
import { carryReview } from "./review-date.ts";

export interface Accounts {
  base: Files;
  azure: AzureSession;
  connection: Connection;
}
export type Command = "deploy" | "releaseStatus" | "cancelRun" | "revoke" | "cleanup" | "review";

const phaseEvents: Record<Phase, Action> = {
  approval: "review",
  resources: "resources",
  authentication: "access",
  database: "sql",
  build: "activate",
  probe: "probe",
  receipt: "receipt",
};
async function prepare(book: Journal, { base, connection, azure }: Accounts) {
  const { saved, deployment } = book.current();
  ensure(saved && deployment, "history");
  const policy = await policyFor(saved, base, azure, deployment.plan);
  ensure(policy, "binding");
  const context: Owner = { base, connection, policy, arm: azure.arm, revision: saved };
  const job = await openOperation(context, deployment, {
    remember: async (deployment) => {
      const prior = book.current().deployment?.run;
      await book.commit({ deployment });
      jobResult(prior, deployment.run);
    },
    started: (action) => note(action, "start"),
  });
  return { job, context };
}
export async function launch(
  book: Journal,
  accounts: Accounts,
  choice: Selection,
  consent: Consent,
  rollback: boolean,
) {
  const { base, azure, connection } = accounts;
  const { saved, check, task, pending, deployment } = book.current();
  ensure(!book.current().changing, "cleanup");
  ensure(
    saved &&
      check &&
      !pending &&
      !task &&
      !deployment &&
      connection.installation.actions &&
      connection.installation.write,
    "approval",
  );
  const { discovery, ledger, checked } = choice;
  ensure(
    check.id === checked.id &&
      check.attempt === checked.attempt &&
      checked.revision === saved.head &&
      check.result === "passed",
    "stale",
  );
  const policy = await policyFor(saved, base, azure, discovery.target);
  ensure(policy, "binding");
  const history = recent(ledger);
  if (rollback) ensure(history.rollback, "history");
  else delete history.rollback;
  const plan = await approve({ base, revision: saved, verify: checked, policy, history }, discovery, consent);
  await available(config, plan.mode);
  await checkRole(azure.arm, { repo: saved.repo, policy, plan });
  // Keep enough information to resume without replaying an uncertain write.
  await book.commit({ deployment: begin(plan, ledger) });
  milestone("deployApproved");
  const { job } = await prepare(book, accounts);
  await job.launch();
}
export async function act(
  book: Journal,
  accounts: Accounts,
  command: Command,
  noMatchingRun = false,
): Promise<Environment | undefined> {
  const { job, context } = await prepare(book, accounts);
  switch (command) {
    case "deploy":
      await available(config, job.current().plan.mode);
      await job.launch();
      return;
    case "revoke":
      await job.removeAccess();
      return;
    case "cleanup": {
      await job.close(noMatchingRun);
      const interrupted = job.current();
      await book.commit({ deployment: undefined, ...(interrupted.setup.group ? { interrupted } : {}) });
      return;
    }
    case "cancelRun":
      await job.cancel();
      break;
    case "review": {
      ensure(
        config.simulation &&
          context.connection.api.simulation &&
          context.policy.mode === "simulation" &&
          context.policy.workflow === job.current().plan.workflow,
        "binding",
      );
      const { rehearse } = await import("../../packages/rehearsal/release.ts");
      const status = await job.refresh();
      ensure(active(status), "operation");
      await available(config, job.current().plan.mode);
      await withPhaseTimes(
        (progress) => rehearse(context, job.current(), progress),
        async (phase) => {
          await job.phase(phase);
          await new Promise((resolve) => setTimeout(resolve, 270));
        },
        ({ phase, result, durationMs }) => {
          note(phaseEvents[phase], result === "pass" ? "simulated" : "fail", "none", durationMs);
        },
      );
      break;
    }
  }
  const release = await job.settle();
  if (!release) return;
  const environment = {
    release,
    review: carryReview(book.current(), release),
    confirmedAt: new Date().toISOString(),
  };
  await book.commit({ deployment: undefined, environment, interrupted: undefined, inventory: undefined });
  milestone("activeRelease", Date.now() - Date.parse(release.plan.createdAt));
  return environment;
}
