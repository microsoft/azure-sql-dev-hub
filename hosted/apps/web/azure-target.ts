import type { Files } from "../../packages/contracts/index.ts";
import type { Connection, Revision } from "../../packages/github/repository.ts";
import { requirePassed, type Run } from "../../packages/github/actions.ts";
import { ensure } from "../../packages/azure/arm.ts";
import { discover, type Discovery } from "../../packages/azure/preflight.ts";
import { qualified, type Pilot } from "../../packages/azure/policy.ts";
import { readLedger, recent, pending, type Ledger } from "../../packages/azure/history.ts";
import { workflowPin } from "../../packages/azure/workflow.ts";
import type { Target } from "../../packages/azure/inventory.ts";
import type { AzureSession } from "../../packages/azure/signin.ts";
import { config } from "../config.ts";

export type ReviewedTarget = Selection & { allowAzureServices: boolean; allowCrossRegion: boolean };
export interface Selection {
  discovery: Discovery;
  policy?: Pilot;
  ledger?: Ledger;
  checked: Run;
  label: string;
}
export async function policyFor(saved: Revision, base: Files, azure: AzureSession, target: Target) {
  ensure(
    azure.simulation === config.simulation &&
      target.owner === azure.member.owner &&
      target.tenant === azure.member.tenant,
    "account",
  );
  const workflow = workflowPin(base);
  if (!config.simulation) {
    const pilot = await qualified(saved.repo, target, workflow);
    return pilot?.workspace === config.workspace ? pilot : undefined;
  }
  ensure(/^http:\/\/127\.0\.0\.1:\d+$/.test(location.origin), "binding");
  const { demoPolicy } = await import("../../packages/rehearsal/azure.ts");
  return demoPolicy(saved.repo, target, workflow);
}
export async function inspectTarget(
  connection: Connection,
  azure: AzureSession,
  base: Files,
  saved: Revision,
  check: Run,
  subscription: string,
  label: string,
): Promise<Selection> {
  ensure(connection.api.simulation === azure.simulation && config.simulation === azure.simulation, "binding");
  const checked = await requirePassed(connection, base, saved, check);
  const ledger = await readLedger(connection.api, saved.repo);
  ensure(!ledger || !pending(ledger), "pending");
  const previous = recent(ledger).current?.plan;
  if (previous)
    ensure(
      previous.subscription === subscription &&
        previous.owner === azure.member.owner &&
        previous.tenant === azure.member.tenant,
      "ownership",
    );
  const discovery = await discover(azure.arm, saved.repo, { ...azure.member, subscription }, previous);
  const policy = await policyFor(saved, base, azure, discovery.target);
  return { discovery, policy, ledger, checked, label };
}
