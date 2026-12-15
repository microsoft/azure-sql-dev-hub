import { digest, type PublishPlan } from "../contracts/index.ts";
import { branchName, identifier, sha, type Repo } from "../github/api.ts";
import { ensure, uuid, versions } from "./arm.ts";
import { type Target } from "./inventory.ts";

export const toolsRepository = "microsoft/azure-sql-dev-hub";
export const workflowPath = toolsRepository + "/.github/workflows/sql-app-release.yml";
export const environment = "sql-app-test";
export const issuer = "https://token.actions.githubusercontent.com";
export const audience = "api://AzureADTokenExchange";
export const claims = [
  "repository_owner_id",
  "repository_id",
  "ref",
  "environment",
  "job_workflow_ref",
  "run_id",
  "sha",
  "actor_id",
] as const;
export const subject = (repo: Repo, pin: string, runId: string, revision: string) => {
  const parts = [
    identifier(repo.owner.id),
    identifier(repo.id),
    "refs/heads/" + branchName(repo.branch),
    environment,
    workflowPath + "@" + sha(pin),
    identifier(runId),
    sha(revision),
    identifier(repo.owner.id),
  ];
  const value = claims.map((name, i) => name + ":" + parts[i]).join(":");
  ensure(value.length <= 600, "binding");
  return value;
};

// Qualification is a release decision made outside the editable repository.
// Browser configuration, workflow inputs, a repo variable or a green job cannot
// grant access to the live path. Keep the cohort empty until host qualification.
export interface Pilot {
  mode: "simulation" | "azure";
  tenant: string;
  owner: string;
  subscription: string;
  repoId: string;
  githubOwnerId: string;
  branch: string;
  reviewerId: string;
  sqlRegions: string[];
  uploadOrigin: string;
  appDomain: string;
  setupRole: string;
  updateRole: string;
  adminSid: "principalId" | "clientId";
  workflow: string;
}
const approvedPilots: readonly Pilot[] = [];

export function qualified(repo: Repo, target: Target) {
  return approvedPilots.find((policy) => policy.mode === "azure" && matches(policy, repo, target));
}
function matches(policy: Pilot, repo: Repo, target: Target) {
  return (
    policy.repoId === repo.id &&
    policy.githubOwnerId === repo.owner.id &&
    policy.branch === repo.branch &&
    policy.tenant === target.tenant &&
    policy.owner === target.owner &&
    policy.subscription === target.subscription &&
    policy.sqlRegions.includes(target.sqlRegion)
  );
}
export async function policyHash(policy: Pilot, repo: Repo, target: Target) {
  ensure(
    matches(policy, repo, target) &&
      identifier(policy.reviewerId) !== repo.owner.id &&
      uuid(policy.setupRole) !== uuid(policy.updateRole) &&
      ["principalId", "clientId"].includes(policy.adminSid),
    "binding",
  );
  const origin = new URL(policy.uploadOrigin);
  ensure(
    origin.origin === policy.uploadOrigin &&
      origin.protocol === "https:" &&
      !origin.port &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(policy.appDomain),
    "binding",
  );
  if (policy.mode === "azure") ensure(qualified(repo, target) === policy, "binding");
  else
    ensure(
      policy.mode === "simulation" &&
        origin.hostname.endsWith(".invalid") &&
        policy.appDomain.endsWith(".invalid"),
      "binding",
    );
  return digest({
    profile: 1,
    policy,
    versions,
    issuer,
    audience,
    claims,
    environment,
    workflowPath,
    workflow: sha(policy.workflow),
  });
}
export function role(policy: Pilot, plan: PublishPlan) {
  return plan.mode === "create" || plan.mode === "migrate" ? uuid(policy.setupRole) : uuid(policy.updateRole);
}
