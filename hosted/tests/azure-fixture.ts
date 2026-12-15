import { starter } from "../scripts/starter.ts";
import { type Files } from "../packages/contracts/index.ts";
import { type Review, type History } from "../packages/azure/plan.ts";
import { type Discovery, discover } from "../packages/azure/preflight.ts";
import { AzureError, type AzureIssue } from "../packages/azure/arm.ts";
import { azureSimulation, demoAccount, demoPolicy, type AzureScenario } from "../packages/rehearsal/azure.ts";
import { snapshotDigest } from "../packages/github/source.ts";
import { type Repo } from "../packages/github/api.ts";

export const repo: Repo = {
  id: "1000",
  owner: { id: "41", login: "demo-owner" },
  branch: "trunk",
  name: "demo",
};
export const base = starter();
export const consent = {
  allowCrossRegion: false,
  allowAzureServices: true,
  allowCosts: true,
  syntheticOnly: true,
};
export const issue = (expected: AzureIssue) => (e: unknown) =>
  e instanceof AzureError && e.issue === expected;
export async function review(
  discovery: Discovery,
  files: Files = base,
  history: History = {},
): Promise<Review> {
  const digest = await snapshotDigest(files);
  const head = digest.slice(7, 47);
  return {
    base,
    revision: { repo, files, head, digest },
    policy: demoPolicy(repo, discovery.target),
    history,
    verify: {
      repoId: repo.id,
      id: "208",
      actorId: repo.owner.id,
      operation: "c".repeat(32),
      kind: "verify",
      workflowId: "201",
      revision: head,
      digest,
      simulation: true,
      attempt: 1,
      result: "passed",
      observedAt: new Date().toISOString(),
    },
  };
}
export async function staged(options: AzureScenario = {}) {
  const provider = azureSimulation(options);
  const discovery = await discover(provider.arm, repo, demoAccount);
  const input = await review(discovery);
  return { ...provider, discovery, input };
}
