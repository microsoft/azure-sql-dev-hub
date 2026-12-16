import { canonical, digest, type PublishPlan } from "../contracts/index.ts";
import { previousStarters } from "../contracts/previous.ts";
import { branchName, identifier, operatorOf, sha, type Repo } from "../github/api.ts";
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
  "run_attempt",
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
    "1",
    sha(revision),
    identifier(operatorOf(repo).id),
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
  githubActorId: string;
  branch: string;
  reviewerId: string;
  sqlRegions: string[];
  uploadOrigin: string;
  workspace: string;
  appDomain: string;
  setupRole: string;
  updateRole: string;
  adminSid: "principalId" | "clientId";
  workflow: string;
}
type Scope = Pick<
  Pilot,
  "owner" | "tenant" | "subscription" | "repoId" | "githubOwnerId" | "githubActorId" | "branch"
>;
type Qualification = Omit<Pilot, keyof Scope | "workflow" | "mode"> & { scopeDigest: string };
const approvedPilots: readonly Qualification[] = [];

export async function qualified(repo: Repo, target: Target, workflow: string) {
  // Keep account identifiers out of a public tooling checkout. A release
  // maintainer enrolls the digest of an independently approved inventory.
  // Required environment reviewers for private projects need an eligible
  // organization. Never qualify a personal repository for the live pilot.
  if (!repo.operator) return;
  const scope: Scope = {
    tenant: target.tenant,
    owner: target.owner,
    subscription: target.subscription,
    repoId: repo.id,
    githubOwnerId: repo.owner.id,
    githubActorId: operatorOf(repo).id,
    branch: repo.branch,
  };
  const hash = await digest(scope);
  const candidate = approvedPilots.find(
    (p) => p.scopeDigest === hash && p.sqlRegions.includes(target.sqlRegion),
  );
  if (!candidate) return;
  const { scopeDigest, ...configuration } = candidate;
  // The workspace obtains this pin from the immutable caller. The job obtains
  // it independently from the reusable workflow ref in GitHub's OIDC token.
  return { mode: "azure" as const, ...scope, ...configuration, workflow: sha(workflow) };
}
function matches(policy: Pilot, repo: Repo, target: Target) {
  return (
    policy.repoId === repo.id &&
    policy.githubOwnerId === repo.owner.id &&
    policy.githubActorId === operatorOf(repo).id &&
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
      policy.reviewerId !== operatorOf(repo).id &&
      uuid(policy.setupRole) !== uuid(policy.updateRole) &&
      ["principalId", "clientId"].includes(policy.adminSid),
    "binding",
  );
  const origin = new URL(policy.uploadOrigin);
  const workspace = new URL(policy.workspace);
  ensure(
    workspace.origin === policy.workspace &&
      workspace.protocol === "https:" &&
      !workspace.port &&
      workspace.origin !== origin.origin &&
      origin.origin === policy.uploadOrigin &&
      origin.protocol === "https:" &&
      !origin.port &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(policy.appDomain),
    "binding",
  );
  if (policy.mode === "azure") {
    const approved = await qualified(repo, target, policy.workflow);
    ensure(approved && canonical(approved) === canonical(policy), "binding");
  } else
    ensure(
      policy.mode === "simulation" &&
        workspace.hostname.endsWith(".invalid") &&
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
// For an existing record only. Keep every current enrollment value except
// the historical workflow pin. Callers also verify the entire policy hash
// against that record. Never use a recorded policy for a new grant or job.
export function recordedPolicy(policy: Pilot, plan: PublishPlan): Pilot {
  if (policy.workflow === plan.workflow) return policy;
  ensure(
    Object.values(previousStarters).some((item) => item.workflow === plan.workflow),
    "binding",
  );
  return { ...policy, workflow: plan.workflow };
}
export function role(policy: Pilot, plan: PublishPlan) {
  return plan.mode === "create" || plan.mode === "migrate" ? uuid(policy.setupRole) : uuid(policy.updateRole);
}
