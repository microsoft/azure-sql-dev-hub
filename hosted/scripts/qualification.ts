// Operator-only, offline comparison. No network clients, token readers,
// enrollment writes or imports from this module into the release path.
import { canonical } from "../packages/contracts/index.ts";
import { releaseActions, setupOperations } from "../packages/azure/access.ts";
import { ensure, equalId, record, rows, uuid, versions, type Data } from "../packages/azure/arm.ts";
import { region } from "../packages/azure/inventory.ts";
import { audience, claims, environment, issuer, subject, workflowPath } from "../packages/azure/policy.ts";
import { setupActions } from "../packages/azure/preflight.ts";
import { branchName, identifier, sha } from "../packages/github/api.ts";

const proposed = {
  organizationId: "101",
  repositoryId: "202",
  operatorId: "303",
  reviewerId: "404",
  branch: "main",
  commit: "1".repeat(40),
  runId: "505",
  subscription: "11111111-1111-4111-8111-111111111111",
  setupRoleId: "22222222-2222-4222-8222-222222222222",
  updateRoleId: "33333333-3333-4333-8333-333333333333",
  sqlRegion: region as string,
};
function only(value: unknown, keys: string[]) {
  const input = record(value);
  ensure(Object.keys(input).every((k) => keys.includes(k)));
  return input;
}

class Missing extends Error {}

// Evaluate each check using just its own inputs. An operator can check
// provider operations before choosing a repository or running any job.
function proposal(raw: unknown) {
  const data = only(raw, Object.keys(proposed));
  function value(key: keyof typeof proposed) {
    if (!Object.hasOwn(data, key)) throw new Missing();
    return data[key];
  }
  const id = (key: keyof typeof proposed) => identifier(value(key));
  const branch = () => branchName(value("branch"));
  const role = (setup: boolean) => {
    const subscription = uuid(value("subscription"));
    const setupId = uuid(value("setupRoleId"));
    const updateId = uuid(value("updateRoleId"));
    ensure(setupId !== updateId);
    return definition(subscription, setup ? setupId : updateId, setup ? setupOperations : releaseActions);
  };
  return { value, id, branch, role };
}

const required = [...new Set([...setupOperations, ...releaseActions, ...setupActions])].sort();
function provider(namespace: string, resourceType: string, version: string, location: string) {
  return {
    namespace,
    registrationState: "Registered",
    resourceTypes: [{ resourceType, apiVersions: [version], locations: [location] }],
  };
}
function definition(subscription: string, role: string, actions: string[]) {
  const scope = "/subscriptions/" + subscription;
  return {
    id: scope + "/providers/Microsoft.Authorization/roleDefinitions/" + role,
    properties: {
      type: "CustomRole",
      assignableScopes: [scope],
      permissions: [{ actions: [...actions], notActions: [], dataActions: [], notDataActions: [] }],
    },
  };
}

function expected(raw: unknown, pin: string) {
  const { value, id, branch, role } = proposal(raw);
  return {
    repository: () => ({
      id: id("repositoryId"),
      private: true,
      default_branch: branch(),
      owner: { type: "Organization", id: id("organizationId") },
    }),
    reviewers: () => {
      const reviewer = id("reviewerId");
      ensure(new Set([reviewer, id("organizationId"), id("operatorId")]).size === 3);
      return {
        name: environment,
        protection_rules: [
          {
            type: "required_reviewers",
            prevent_self_review: true,
            reviewers: [{ type: "User", reviewer: { id: reviewer } }],
          },
        ],
      };
    },
    branches: () => ({
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      total_count: 1,
      branch_policies: [{ name: branch() }],
    }),
    settingsReview: () => ({ adminsCanBypass: false, selectorType: "branch" }),
    subjectTemplate: () => ({ use_default: false, include_claim_keys: [...claims] }),
    runFields: () => {
      // The subject uses numeric IDs and the branch. Do not ask for GitHub
      // logins, a repository URL, an encoded assertion or signing keys.
      const repo = {
        id: id("repositoryId"),
        branch: branch(),
        name: "example",
        owner: { id: id("organizationId"), login: "example-org" },
        operator: { id: id("operatorId"), login: "example-operator" },
      };
      ensure(repo.owner.id !== repo.operator.id);
      const runId = id("runId");
      const commit = sha(value("commit"));
      return {
        iss: issuer,
        aud: audience,
        sub: subject(repo, pin, runId, commit),
        repository_owner_id: repo.owner.id,
        repository_id: repo.id,
        repository_visibility: "private",
        ref: "refs/heads/" + repo.branch,
        ref_type: "branch",
        environment,
        job_workflow_ref: workflowPath + "@" + pin,
        job_workflow_sha: pin,
        run_id: runId,
        run_attempt: "1",
        sha: commit,
        workflow_sha: commit,
        actor_id: repo.operator.id,
        runner_environment: "github-hosted",
        event_name: "workflow_dispatch",
      };
    },
    builder: () => provider("Microsoft.Web", "builderApps", versions.builder, region),
    managedIdentity: () =>
      provider("Microsoft.ManagedIdentity", "userAssignedIdentities", versions.identity, region),
    sql: () => {
      const location = value("sqlRegion");
      ensure(typeof location === "string" && /^[a-z0-9]{2,32}$/.test(location));
      return provider("Microsoft.Sql", "servers", versions.sql, location);
    },
    operations: () => required.map((name) => ({ name, isDataAction: false })),
    setupRole: () => role(true),
    updateRole: () => role(false),
  };
}

type Evidence = ReturnType<typeof expected>;
type Section = keyof Evidence;
export function example(pin: string) {
  const checks = expected(proposed, pin);
  const sample = Object.fromEntries(Object.entries(checks).map(([name, read]) => [name, read()])) as {
    [K in Section]: ReturnType<Evidence[K]>;
  };
  return { version: 1, source: "example", proposed: { ...proposed }, ...sample };
}
type Status = "match" | "missing" | "different";
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
function names(raw: unknown) {
  ensure(Array.isArray(raw) && raw.length <= 2048);
  return raw
    .map((name) => {
      ensure(typeof name === "string" && name.length <= 512);
      return name.toLowerCase();
    })
    .sort();
}
function roleMatches(input: unknown, expected: ReturnType<typeof definition>) {
  const role = only(input, ["id", "properties"]);
  const props = only(role.properties, ["type", "assignableScopes", "permissions"]);
  const permissions = rows(props.permissions, 1);
  const grant = only(permissions[0], ["actions", "notActions", "dataActions", "notDataActions"]);
  return (
    equalId(role.id, expected.id) &&
    props.type === "CustomRole" &&
    equal(names(props.assignableScopes), names(expected.properties.assignableScopes)) &&
    equal(names(grant.actions), names(expected.properties.permissions[0].actions)) &&
    [grant.notActions, grant.dataActions, grant.notDataActions].every(
      (items) => Array.isArray(items) && !items.length,
    )
  );
}
function registered(input: unknown, expected: ReturnType<typeof provider>) {
  const p = only(input, ["namespace", "registrationState", "resourceTypes"]);
  const t = only(rows(p.resourceTypes, 1)[0], ["resourceType", "apiVersions", "locations"]);
  const expectedType = expected.resourceTypes[0];
  return (
    equalId(p.namespace, expected.namespace) &&
    p.registrationState === expected.registrationState &&
    equalId(t.resourceType, expectedType.resourceType) &&
    Array.isArray(t.apiVersions) &&
    t.apiVersions.every((v) => typeof v === "string") &&
    t.apiVersions.includes(expectedType.apiVersions[0]) &&
    names(t.locations).some((name) => name.replaceAll(" ", "") === expectedType.locations[0])
  );
}

function operations(raw: unknown) {
  const found = new Map<string, boolean>();
  for (const entry of rows(raw, 4096)) {
    const { name, isDataAction } = only(entry, ["name", "isDataAction"]);
    ensure(typeof name === "string" && name.length <= 512 && typeof isDataAction === "boolean");
    const key = name.toLowerCase();
    // Conflicting or duplicate evidence cannot confirm a management operation.
    found.set(key, !found.has(key) && !isDataAction);
  }
  // Never print an unknown operation supplied by the operator.
  return required.filter((name) => !found.get(name.toLowerCase()));
}

export function compare(raw: unknown, pin: string) {
  const v = record(raw);
  ensure(v.version === 1 && (v.source === "example" || v.source === "owner"));
  const compareTo = expected(v.proposed === undefined ? {} : v.proposed, pin);
  const sections = Object.keys(compareTo) as Section[];
  only(v, ["version", "source", "proposed", ...sections]);
  const checks = {} as Record<Section, Status>;
  let unconfirmedOperations: string[] = [];
  function matches(key: Section) {
    const data = v[key];
    switch (key) {
      case "setupRole":
      case "updateRole":
        return roleMatches(data, compareTo[key]());
      case "builder":
      case "managedIdentity":
      case "sql":
        return registered(data, compareTo[key]());
      case "operations":
        unconfirmedOperations = operations(data);
        return !unconfirmedOperations.length;
      default:
        return equal(data, compareTo[key]());
    }
  }
  for (const key of sections) {
    try {
      checks[key] = !Object.hasOwn(v, key) ? "missing" : matches(key) ? "match" : "different";
    } catch (e) {
      checks[key] = e instanceof Missing ? "missing" : "different";
    }
  }
  return {
    version: 1,
    mode: "offline",
    source: v.source,
    matches: sections.every((k) => checks[k] === "match"),
    liveVerified: false,
    checks,
    unconfirmedOperations,
    stillRequired: [
      "Independent review of origin, completeness and freshness",
      "Effective branch, reviewer, bypass and runner protections",
      "Actual federation, deny policies, inherited grants and removal",
      "Builder and SQL eligibility, network, identity, data and recovery checks",
      "Separate release enrollment and approval",
    ],
  };
}
