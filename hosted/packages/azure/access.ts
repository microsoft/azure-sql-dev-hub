import { canonical, digest, type PublishPlan } from "../contracts/index.ts";
import { type Repo, identifier, operatorOf } from "../github/api.ts";
import { type Run } from "../github/actions.ts";
import { type Write } from "../github/repository.ts";
import { Arm, checkedResource, ensure, equalId, record, rows, uuid, type Data } from "./arm.ts";
import { addresses, marker, targetOf } from "./inventory.ts";
import { admissionKey, fresh, type Access, type Client, type Published } from "./plan.ts";
import { audience, issuer, policyHash, role, subject, type Pilot } from "./policy.ts";

// Proposed custom operations, subject to provider operation discovery at
// qualification. Any extra permission, wildcard, condition or data action fails.
const releaseReads = [
  "Microsoft.Resources/subscriptions/resourceGroups/read",
  "Microsoft.Resources/subscriptions/resourceGroups/resources/read",
  "Microsoft.ManagedIdentity/userAssignedIdentities/read",
  "Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials/read",
  "Microsoft.Authorization/roleAssignments/read",
  "Microsoft.Authorization/roleDefinitions/read",
  "Microsoft.Sql/servers/read",
  "Microsoft.Sql/servers/administrators/read",
  "Microsoft.Sql/servers/azureADOnlyAuthentications/read",
  "Microsoft.Sql/servers/firewallRules/read",
  "Microsoft.Sql/servers/databases/read",
  "Microsoft.Web/builderApps/read",
  "Microsoft.Web/builderApps/authConfigs/read",
  "Microsoft.Web/builderApps/operationStatuses/read",
];
export const releaseActions = [
  ...releaseReads,
  "Microsoft.Web/builderApps/write",
  "Microsoft.Web/builderApps/beginSourceUpload/action",
  "Microsoft.Web/builderApps/deploy/action",
  "Microsoft.Web/builderApps/stop/action",
];
export const setupOperations = [
  ...releaseActions,
  "Microsoft.Resources/deployments/read",
  "Microsoft.Resources/deployments/write",
  "Microsoft.Resources/deployments/validate/action",
  "Microsoft.Resources/deployments/whatIf/action",
  "Microsoft.Resources/deployments/operations/read",
  "Microsoft.Resources/deployments/operationStatuses/read",
  "Microsoft.ManagedIdentity/userAssignedIdentities/write",
  "Microsoft.ManagedIdentity/userAssignedIdentities/assign/action",
  "Microsoft.Sql/servers/write",
  "Microsoft.Sql/servers/administrators/write",
  "Microsoft.Sql/servers/azureADOnlyAuthentications/write",
  "Microsoft.Sql/servers/firewallRules/write",
  "Microsoft.Sql/servers/databases/write",
  "Microsoft.Web/builderApps/authConfigs/write",
  "Microsoft.Web/builderApps/identityOperationStatuses/read",
];

export interface Binding {
  repo: Repo;
  policy: Pilot;
  plan: PublishPlan;
}
export interface Assignment extends Binding {
  access: Access;
  runId: string;
}
export interface Setup {
  group?: boolean;
  access?: Access;
}

export function rolePath(plan: PublishPlan, roleId: string) {
  return addresses(plan).sub + "/providers/Microsoft.Authorization/roleDefinitions/" + uuid(roleId);
}
export function assignmentPath(plan: PublishPlan, assignment: string) {
  return addresses(plan).rg + "/providers/Microsoft.Authorization/roleAssignments/" + uuid(assignment);
}
async function assignmentId(plan: PublishPlan, client: Client, roleId: string) {
  const hash = await digest({
    group: addresses(plan).rg,
    principal: client.principalId,
    operation: plan.operationId,
    roleId,
  });
  return admissionKey(hash.slice(7, 39));
}
export function validateIdentity(resource: Data, path: string, plan: PublishPlan, expected?: Client) {
  const props = checkedResource(resource, path);
  const client = { clientId: uuid(props.clientId), principalId: uuid(props.principalId) };
  ensure(
    resource.location === plan.region &&
      equalId(props.tenantId, plan.tenant) &&
      client.clientId !== client.principalId &&
      (!expected || (expected.clientId === client.clientId && expected.principalId === client.principalId)),
    "identity",
  );
  return client;
}
export async function validateBinding({ repo, policy, plan }: Binding) {
  const target = await targetOf(repo, plan, plan.sqlRegion);
  ensure(
    plan.repoId === repo.id &&
      plan.githubOwnerId === repo.owner.id &&
      plan.githubActorId === operatorOf(repo).id &&
      plan.workflow === policy.workflow &&
      addresses(target).rg === addresses(plan).rg &&
      target.region === plan.region &&
      (await policyHash(policy, repo, target)) === plan.policyDigest,
    "binding",
  );
}
export async function checkRole(arm: Arm, { policy, plan }: Binding, scoped = false) {
  const roleId = role(policy, plan);
  const path = rolePath(plan, roleId);
  const endpoint = scoped
    ? addresses(plan).rg + "/providers/Microsoft.Authorization/roleDefinitions/" + roleId
    : path;
  const data = await arm.get(endpoint, "authorization");
  ensure(equalId(data.id, path) || equalId(data.id, endpoint), "roles");
  const properties = record(data.properties);
  const permissions = rows(properties.permissions);
  ensure(properties.type === "CustomRole" && permissions.length === 1, "roles");
  const { actions, dataActions, notActions, notDataActions, condition } = permissions[0];
  const required = roleId === policy.setupRole ? setupOperations : releaseActions;
  ensure(
    Array.isArray(actions) &&
      actions.every((a) => typeof a === "string") &&
      canonical(actions.map((a) => a.toLowerCase()).sort()) ===
        canonical(required.map((a) => a.toLowerCase()).sort()) &&
      !condition &&
      [dataActions, notActions, notDataActions].every(
        (items) => items == null || (Array.isArray(items) && !items.length),
      ),
    "roles",
  );
  return roleId;
}
export async function checkGroup(arm: Arm, plan: PublishPlan, setup: string) {
  const { rg } = addresses(plan);
  const group = await arm.get(rg, "resources");
  const props = checkedResource(group, rg);
  const tags = record(group.tags, "ownership");
  ensure(
    group.location === plan.region &&
      !group.managedBy &&
      props.provisioningState === "Succeeded" &&
      tags.project === setup &&
      tags.purpose === "sql-board-test",
    "ownership",
  );
}

export async function inspectResources(arm: Arm, plan: PublishPlan, expected: string[]) {
  const { rg } = addresses(plan);
  const resources = await arm.list(rg + "/resources", "resources", 50);
  ensure(
    resources.every((resource) => expected.some((id) => equalId(resource.id, id))),
    "ownership",
  );
  return resources;
}
export function owned(plan: PublishPlan) {
  const { builder, sql, db, deploy, runtime, firewall, admin, auth, deployment, federation } =
    addresses(plan);
  return [
    builder,
    sql,
    db,
    deploy,
    runtime,
    firewall,
    admin,
    auth,
    deployment,
    federation,
    sql + "/azureADOnlyAuthentications/Default",
  ];
}

// Browser. Only after consent. Never adopt a resource found by name. Until the
// 201 creation receipt is committed locally, an uncertain result needs review.
export async function prepareIdentity(
  arm: Arm,
  binding: Binding,
  previous: Published | undefined,
  checkpoint: Setup,
  remember: Write<Setup>,
): Promise<Access> {
  const { plan } = binding;
  fresh(plan);
  await validateBinding(binding);
  const roleId = await checkRole(arm, binding);
  const { rg, deploy } = addresses(plan);
  const setup = previous?.evidence.setup || plan.operationId;
  ensure(
    (plan.mode === "create") === !previous && (!previous || (await digest(previous)) === plan.previousDigest),
    "history",
  );
  if (!previous && !checkpoint.group) {
    ensure(!(await arm.find(rg, "resources")), "name");
    const reply = await arm.request(
      "PUT",
      rg,
      "resources",
      { location: plan.region, tags: marker(plan) },
      { "If-None-Match": "*" },
    );
    ensure(reply.response.status === 201 && equalId(reply.data.id, rg), "ownership");
    await remember({ group: true });
  }
  await checkGroup(arm, plan, setup);
  const expected = checkpoint.access || previous?.access;
  await inspectResources(arm, plan, previous ? owned(plan) : expected ? [deploy] : []);
  if (!expected) {
    ensure(!(await arm.find(deploy, "identity")), "name");
    const reply = await arm.request(
      "PUT",
      deploy,
      "identity",
      { location: plan.region, tags: marker(plan) },
      { "If-None-Match": "*" },
    );
    ensure(reply.response.status === 201 && equalId(reply.data.id, deploy), "ownership");
  }
  const identity = await arm.get(deploy, "identity");
  const client = validateIdentity(identity, deploy, plan, expected);
  ensure(record(identity.tags, "ownership").project === setup, "ownership");
  const access: Access = { setup, roleId, ...client, assignment: await assignmentId(plan, client, roleId) };
  if (checkpoint.access) ensure(canonical(checkpoint.access) === canonical(access), "ownership");
  await remember({ group: true, access });
  return access;
}

async function checkIdentity(arm: Arm, binding: Assignment) {
  await validateBinding(binding);
  const { plan, access } = binding;
  ensure(
    role(binding.policy, plan) === access.roleId &&
      access.assignment === (await assignmentId(plan, access, access.roleId)),
    "binding",
  );
  await checkGroup(arm, plan, access.setup);
  const { deploy } = addresses(plan);
  const identity = await arm.get(deploy, "identity");
  validateIdentity(identity, deploy, plan, access);
  ensure(record(identity.tags, "ownership").project === access.setup, "ownership");
}

export function credential({ repo, plan, runId }: Assignment) {
  return { issuer, subject: subject(repo, plan.workflow, runId, plan.sha), audiences: [audience] };
}
function matchCredential(value: Data, binding: Assignment) {
  const path = addresses(binding.plan).federation;
  const props = checkedResource(value, path);
  const expected = credential(binding);
  ensure(
    props.issuer === expected.issuer &&
      props.subject === expected.subject &&
      Array.isArray(props.audiences) &&
      canonical(props.audiences) === canonical(expected.audiences) &&
      !props.claimsMatchingExpression,
    "binding",
  );
}
function matchRole(value: Data, { plan, access }: Assignment) {
  const path = assignmentPath(plan, access.assignment);
  const props = checkedResource(value, path);
  ensure(
    equalId(props.scope, addresses(plan).rg) &&
      equalId(props.roleDefinitionId, rolePath(plan, access.roleId)) &&
      equalId(props.principalId, access.principalId) &&
      props.principalType === "ServicePrincipal" &&
      !props.condition,
    "roles",
  );
}
export async function readAccess(arm: Arm, binding: Assignment) {
  await checkIdentity(arm, binding);
  const { plan, access } = binding;
  const { rg, deploy, federation } = addresses(plan);
  const assignment = assignmentPath(plan, access.assignment);
  const fic = await arm.find(federation, "identity");
  const role = await arm.find(assignment, "authorization");
  if (fic) matchCredential(fic, binding);
  if (role) matchRole(role, binding);
  const scoped = await arm.list(rg + "/providers/Microsoft.Authorization/roleAssignments", "authorization");
  const others = scoped.filter(
    (value) =>
      equalId(record(value.properties).principalId, access.principalId) && !equalId(value.id, assignment),
  );
  const grants = await arm.list(deploy + "/federatedIdentityCredentials", "identity", 20);
  ensure(others.length === 0 && grants.every((value) => equalId(value.id, federation)), "binding");
  ensure(
    !!fic === (grants.length === 1) && !!role === scoped.some((value) => equalId(value.id, assignment)),
    "pending",
  );
  return { credential: !!fic, assignment: !!role };
}

// After the deployment identity is retired, independently confirm its absence.
// Deleting a principal alone can leave a role assignment behind. An empty
// result from one lookup must never permit re-authorization or an update.
export async function checkRemovedIdentity(arm: Arm, plan: PublishPlan, access: Access) {
  const { rg, deploy, federation } = addresses(plan);
  const path = assignmentPath(plan, access.assignment);
  const scoped = await arm.list(rg + "/providers/Microsoft.Authorization/roleAssignments", "authorization");
  ensure(
    !scoped.some(
      (value) => equalId(value.id, path) || equalId(record(value.properties).principalId, access.principalId),
    ) &&
      !(await arm.find(path, "authorization")) &&
      !(await arm.find(federation, "identity")) &&
      !(await arm.find(deploy, "identity")),
    "cleanup",
  );
}
export async function confirmReleased(arm: Arm, binding: Assignment) {
  const { plan, access } = binding;
  const { deploy } = addresses(plan);
  if (await arm.find(deploy, "identity")) {
    const remaining = await readAccess(arm, binding);
    ensure(!remaining.assignment && !remaining.credential, "cleanup");
    return;
  }
  await validateBinding(binding);
  await checkGroup(arm, plan, access.setup);
  const resources = await inspectResources(arm, plan, owned(plan));
  ensure(!resources.some((resource) => equalId(resource.id, deploy)), "pending");
  await checkRemovedIdentity(arm, plan, access);
}

// A protected environment gates the trusted job. Authorize just that run,
// assigning the role before creating its only matching federated credential.
export async function authorize(arm: Arm, binding: Assignment, run: Run) {
  const { plan, access, repo, policy } = binding;
  fresh(plan);
  ensure(
    run.id &&
      identifier(run.id) === binding.runId &&
      run.kind === "deploy" &&
      run.attempt === 1 &&
      run.repoId === repo.id &&
      run.operation === plan.operationId &&
      run.actorId === operatorOf(repo).id &&
      run.revision === plan.sha &&
      run.digest === plan.digest &&
      run.simulation === (policy.mode === "simulation") &&
      ["waiting", "queued", "running"].includes(run.result),
    "approval",
  );
  await checkRole(arm, binding);
  const state = await readAccess(arm, binding);
  const { federation } = addresses(plan);
  const assignment = assignmentPath(plan, access.assignment);
  if (!state.assignment) {
    ensure(!state.credential, "binding");
    await arm.request(
      "PUT",
      assignment,
      "authorization",
      {
        properties: {
          roleDefinitionId: rolePath(plan, access.roleId),
          principalId: access.principalId,
          principalType: "ServicePrincipal",
        },
      },
      { "If-None-Match": "*" },
    );
    matchRole(await arm.get(assignment, "authorization"), binding);
  }
  if (!state.credential) {
    fresh(plan);
    await arm.request(
      "PUT",
      federation,
      "identity",
      { properties: credential(binding) },
      { "If-None-Match": "*" },
    );
  }
  await confirmAccess(arm, binding);
}
export async function confirmAccess(arm: Arm, binding: Assignment) {
  const state = await readAccess(arm, binding);
  ensure(state.credential && state.assignment, "binding");
  await checkRole(arm, binding, true);
}

// Expired plans are still revocable. Check exact ownership before each
// independent delete. Never remove an unexpected credential or assignment.
export async function revoke(arm: Arm, binding: Assignment) {
  await checkIdentity(arm, binding);
  const { plan, access } = binding;
  const { federation } = addresses(plan);
  const assignment = assignmentPath(plan, access.assignment);
  const fic = await arm.find(federation, "identity");
  if (fic) {
    matchCredential(fic, binding);
    await arm.request("DELETE", federation, "identity");
  }
  const role = await arm.find(assignment, "authorization");
  if (role) {
    matchRole(role, binding);
    await arm.request("DELETE", assignment, "authorization");
  }
  const remaining = await readAccess(arm, binding);
  ensure(!remaining.credential && !remaining.assignment, "pending");
}
