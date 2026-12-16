import { canonical, digest, type PublishPlan } from "../contracts/index.ts";
import { type Repo } from "../github/api.ts";
import { readLedger, pending, retire } from "./history.ts";
import { type Write, type Connection, confirmConnection } from "../github/repository.ts";
import {
  Arm,
  AzureError,
  checkedResource,
  equalId,
  ensure,
  record,
  uuid,
  type Service,
  type Data,
} from "./arm.ts";
import {
  checkGroup,
  checkRemovedIdentity,
  inspectResources,
  owned,
  readAccess,
  revoke,
  validateBinding,
  validateIdentity,
  type Assignment,
  type Binding,
} from "./access.ts";
import { checkAttached, currentApp, enforceAuth, origin, readApp, verifyNames } from "./builder.ts";
import { running } from "./delivery.ts";
import { addresses, database, firewall, manifest } from "./inventory.ts";
import { type Operation } from "./operation.ts";
import type { Published, Access } from "./plan.ts";
import { recordedPolicy, type Pilot } from "./policy.ts";
import { observe } from "./release.ts";
import { administrator, inspectDatabase } from "./sql.ts";

export interface Managed extends Binding {
  groupConfirmed: boolean;
  access?: Access;
  runId?: string;
  release?: Published;
}
export function managed(repo: Repo, current: Pilot, source: Operation | Published): Managed {
  const policy = recordedPolicy(current, source.plan);
  if ("receipt" in source)
    return {
      repo,
      policy,
      plan: source.plan,
      groupConfirmed: true,
      access: source.access,
      runId: source.receipt.runId,
      release: source,
    };
  return {
    repo,
    policy,
    plan: source.plan,
    groupConfirmed: !!source.setup.group,
    access: source.setup.access,
    runId: source.run?.id,
    release: source.history.current,
  };
}
function grant(target: Managed): Assignment {
  ensure(target.access && target.runId, "ownership");
  return {
    repo: target.repo,
    policy: target.policy,
    plan: target.plan,
    access: target.access,
    runId: target.runId,
  };
}
type AppState = "absent" | "running" | "stopped" | "checking" | "deleting" | "unconfirmed";
type DatabaseState = "absent" | "online" | "paused" | "busy";
interface Inventory {
  group: boolean;
  deploy: boolean;
  assignment: boolean;
  credential: boolean;
  runtime: boolean;
  server: boolean;
  database: DatabaseState;
  free: boolean;
  ownerAdmin: boolean;
  firewall: boolean;
  app: AppState;
  versionMatch: boolean;
  etag: string;
  ownerOnly: boolean;
  review: string;
}
export type Scan = { state: Inventory; fingerprint: string; checkedAt: number; operation: string };
const empty: Inventory = {
  group: false,
  deploy: false,
  assignment: false,
  credential: false,
  runtime: false,
  server: false,
  database: "absent",
  free: false,
  ownerAdmin: false,
  firewall: false,
  app: "absent",
  versionMatch: false,
  etag: "",
  ownerOnly: false,
  review: "",
};
const refs = (x: Managed) => x.access?.setup || x.plan.operationId;
function tagged(resource: Data, path: string, target: Managed) {
  const properties = checkedResource(resource, path);
  ensure(record(resource.tags, "ownership").project === refs(target), "ownership");
  return properties;
}
async function identities(arm: Arm, target: Managed, state: Inventory) {
  const { plan, access, release } = target;
  const { deploy, runtime } = addresses(plan);
  const deployIdentity = await arm.find(deploy, "identity");
  if (deployIdentity) {
    tagged(deployIdentity, deploy, target);
    ensure(access, "ownership");
    validateIdentity(deployIdentity, deploy, plan, access);
    state.deploy = true;
    if (target.runId) {
      const actual = await readAccess(arm, grant(target));
      state.assignment = actual.assignment;
      state.credential = actual.credential;
    } else {
      const roles = await arm.list(
        addresses(plan).rg + "/providers/Microsoft.Authorization/roleAssignments",
        "authorization",
      );
      const credentials = await arm.list(deploy + "/federatedIdentityCredentials", "identity", 20);
      ensure(
        !roles.some((r) => equalId(record(r.properties).principalId, access.principalId)) &&
          !credentials.length,
        "binding",
      );
    }
  } else if (access) await checkRemovedIdentity(arm, plan, access);
  const appIdentity = await arm.find(runtime, "identity");
  if (appIdentity) {
    tagged(appIdentity, runtime, target);
    validateIdentity(appIdentity, runtime, plan, release?.evidence.runtime);
    state.runtime = true;
  }
}
async function sql(arm: Arm, target: Managed, state: Inventory) {
  const { plan, release } = target;
  const { sql, db, firewall } = addresses(plan);
  const server = await arm.find(sql, "sql");
  if (!server) return;
  const system = tagged(server, sql, target);
  ensure(
    server.location === plan.sqlRegion &&
      equalId(system.fullyQualifiedDomainName, plan.server + ".database.windows.net"),
    "ownership",
  );
  state.server = true;
  state.ownerAdmin = (await administrator(arm, plan)) === plan.owner;
  const rules = await arm.list(sql + "/firewallRules", "sql", 20);
  ensure(rules.length <= 1, "ownership");
  if (rules.length) {
    const rule = checkedResource(rules[0], firewall);
    const known = manifest(plan).rule;
    ensure(
      rule.startIpAddress === known.startIpAddress && rule.endIpAddress === known.endIpAddress,
      "ownership",
    );
    state.firewall = true;
  }
  const databases = await arm.list(sql + "/databases", "sql", 10);
  ensure(
    databases.every((row) => equalId(row.id, db) || equalId(row.id, sql + "/databases/master")),
    "ownership",
  );
  const data = await arm.find(db, "sql");
  ensure(!!data === databases.some((row) => equalId(row.id, db)), "pending");
  if (!data) return;
  const info = tagged(data, db, target);
  ensure(
    data.location === plan.sqlRegion && (!release || uuid(info.databaseId) === release.evidence.databaseId),
    "ownership",
  );
  state.database = info.status === "Online" ? "online" : info.status === "Paused" ? "paused" : "busy";
  state.free = info.useFreeLimit === true && info.freeLimitExhaustionBehavior === "AutoPause";
}
async function builder(arm: Arm, target: Managed, state: Inventory) {
  const { plan, release } = target;
  const app = await arm.find(addresses(plan).builder, "builder");
  if (!app) return;
  const binding = grant(target);
  const live = readApp(app, binding);
  ensure(!release || live.created === release.evidence.appCreated, "ownership");
  if (live.props.deletion || live.props.provisioningState === "Deleting") {
    state.app = "deleting";
    return;
  }
  const runtime = live.runtime;
  const actual = runtime.runState;
  state.app =
    actual !== runtime.desiredRunState
      ? "checking"
      : actual === "running" || actual === "stopped"
        ? actual
        : "unconfirmed";
  state.etag =
    typeof app.etag === "string" && app.etag !== "*" && /^\S{2,255}$/.test(app.etag) ? app.etag : "";
  state.versionMatch =
    !!release &&
    runtime.activeAppVersionId === release.receipt.activeAppVersionId &&
    runtime.activeDeploymentId === release.receipt.activeDeploymentId;
  try {
    await enforceAuth(arm, binding);
    state.ownerOnly = true;
  } catch (e) {
    // Keep the stop action reachable if this app lost its access policy.
    if (!(e instanceof AzureError && ["authentication", "missing"].includes(e.issue))) throw e;
  }
}
export async function inspect(arm: Arm, target: Managed): Promise<Scan> {
  await validateBinding(target);
  const { plan } = target;
  const { rg } = addresses(plan);
  const state = { ...empty };
  const group = await arm.find(rg, "resources");
  if (group) {
    ensure(target.groupConfirmed, "ownership");
    await checkGroup(arm, plan, refs(target));
    const date = record(group.tags, "ownership").reviewBy;
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) state.review = date;
    state.group = true;
    const entries = await inspectResources(arm, plan, owned(plan));
    await identities(arm, target, state);
    await sql(arm, target, state);
    await builder(arm, target, state);
    const paths = addresses(plan);
    // Do not mistake an eventually consistent or incomplete GET for absence.
    const roots = [
      [paths.deploy, state.deploy],
      [paths.runtime, state.runtime],
      [paths.sql, state.server],
      [paths.builder, state.app !== "absent"],
    ] as const;
    ensure(
      roots.every(([id, exists]) => entries.some((item) => equalId(item.id, id)) === exists),
      "pending",
    );
  }
  return {
    state,
    fingerprint: await digest({ plan, state }),
    checkedAt: Date.now(),
    operation: plan.operationId,
  };
}

export const operations = [
  "stop",
  "start",
  "revoke",
  "closeNetwork",
  "removeApp",
  "deleteDatabase",
  "removeRuntime",
  "removeDeploy",
  "removeServer",
  "removeGroup",
] as const;
export type ResourceAction = (typeof operations)[number];
export interface Request {
  action: ResourceAction;
  operation: string;
  fingerprint: string;
  key: string;
  started: string;
}
export function phrase(action: ResourceAction, plan: PublishPlan) {
  switch (action) {
    case "deleteDatabase":
      return plan.server + "/" + database;
    case "removeApp":
      return plan.app;
    case "removeServer":
      return plan.server;
    case "removeDeploy":
      return "deploy-" + plan.app;
    case "removeRuntime":
      return "runtime-" + plan.app;
    case "removeGroup":
      return plan.group;
    case "closeNetwork":
      return firewall;
    default:
      return "";
  }
}
export function done(action: ResourceAction, s: Inventory) {
  switch (action) {
    case "start":
      return s.app === "running";
    case "stop":
      return s.app === "stopped";
    case "revoke":
      return !s.credential && !s.assignment;
    case "closeNetwork":
      return !s.firewall;
    case "removeApp":
      return s.app === "absent";
    case "deleteDatabase":
      return s.database === "absent";
    case "removeDeploy":
      return !s.deploy;
    case "removeRuntime":
      return !s.runtime;
    case "removeServer":
      return !s.server;
    case "removeGroup":
      return !s.group;
  }
}
// Empty identity association results can omit preview services. ARM group and
// server deletion also cascade. Those removals require external verification
// in a real tenant. The in-memory provider has an exhaustive inventory.
export function portalOnly(action: ResourceAction, target: Managed) {
  return (
    target.policy.mode === "azure" &&
    ["removeRuntime", "removeDeploy", "removeServer", "removeGroup"].includes(action)
  );
}
export function allowed(action: ResourceAction, target: Managed, s: Inventory) {
  if (!s.group || done(action, s) || portalOnly(action, target)) return false;
  const idle = s.app === "stopped" || s.app === "absent";
  const complete = !!target.release;
  const separated = !s.credential && !s.assignment;
  if (action === "revoke") return !!target.runId && s.deploy;
  if (action === "stop") return complete && s.versionMatch && s.app === "running";
  if (!separated) return false;
  switch (action) {
    case "start":
      return (
        s.app === "stopped" &&
        s.versionMatch &&
        s.runtime &&
        s.ownerOnly &&
        s.ownerAdmin &&
        s.firewall &&
        s.free &&
        ["online", "paused"].includes(s.database)
      );
    case "closeNetwork":
      return idle && s.server && s.ownerAdmin;
    case "removeApp":
      return s.app === "stopped" && s.versionMatch && !!s.etag;
    case "deleteDatabase":
      return complete && idle && !s.firewall && s.ownerAdmin && ["paused", "online"].includes(s.database);
    case "removeRuntime":
      return complete && s.app === "absent" && s.database === "absent";
    case "removeDeploy":
      return !!target.access && (!s.server || s.ownerAdmin);
    case "removeServer":
      return s.app === "absent" && s.database === "absent" && !s.firewall && s.ownerAdmin;
    case "removeGroup":
      return !s.deploy && !s.runtime && !s.server && s.app === "absent";
  }
}
function fresh(scan: Scan, target: Managed) {
  const age = Date.now() - scan.checkedAt;
  ensure(age >= 0 && age < 300000 && scan.operation === target.plan.operationId, "stale");
}
async function remove(arm: Arm, path: string, service: Service) {
  const response = await arm.request("DELETE", path, service);
  ensure([200, 202, 204].includes(response.response.status), "operation");
  // Never follow arbitrary operation links from a provider. For singleton
  // SQL resources, reread just the reviewed ID until ARM confirms absence.
  for (let i = 0; i < 50; i++) {
    if (!(await arm.find(path, service))) return;
    await arm.wait(3);
  }
  throw new AzureError("timeout");
}
async function startCheck(arm: Arm, target: Managed) {
  const { plan, release, policy } = target;
  ensure(release, "history");
  const binding = grant(target);
  await enforceAuth(arm, binding);
  const app = await currentApp(arm, binding);
  const cors = app.props.cors ? record(app.props.cors) : {};
  ensure(
    app.created === release.evidence.appCreated &&
      app.props.provisioningState === "Succeeded" &&
      app.props.source == null &&
      (!cors.allowedOrigins || (Array.isArray(cors.allowedOrigins) && !cors.allowedOrigins.length)) &&
      (!cors.credentials || cors.credentials === "Disabled") &&
      origin(app.runtime.url, policy) === release.evidence.origin,
    "configuration",
  );
  checkAttached(app, plan, release.evidence.runtime);
  verifyNames(app);
  await inspectDatabase(arm, binding, release);
  ensure((await administrator(arm, plan)) === plan.owner, "cleanup");
}
export async function change(
  arm: Arm,
  target: Managed,
  scan: Scan,
  action: ResourceAction,
  confirmation: string,
  remember: Write<Request>,
) {
  const { plan, release } = target;
  const paths = addresses(plan);
  fresh(scan, target);
  ensure(operations.includes(action) && phrase(action, plan) === confirmation, "consent");
  const current = await inspect(arm, target);
  ensure(
    current.fingerprint === scan.fingerprint && canonical(current.state) === canonical(scan.state),
    "changed",
  );
  ensure(allowed(action, target, current.state), "cleanup");
  const key = crypto.randomUUID();
  await remember({
    key,
    started: new Date().toISOString(),
    operation: plan.operationId,
    fingerprint: scan.fingerprint,
    action,
  });
  fresh(scan, target);
  switch (action) {
    case "revoke":
      await revoke(arm, grant(target));
      break;
    case "start":
    case "stop":
      ensure(release, "history");
      if (action === "start") await startCheck(arm, target);
      await running(arm, grant(target), release.receipt, action, key);
      if (action === "start") await observe(arm, grant(target), release);
      break;
    case "removeApp": {
      const response = await arm.request("DELETE", paths.builder, "builder", undefined, {
        "If-Match": current.state.etag,
      });
      ensure(response.response.status === 202, "operation");
      await arm.poll(response, paths.builder + "/operationStatuses/", "builder");
      break;
    }
    case "closeNetwork":
      await remove(arm, paths.firewall, "sql");
      break;
    case "deleteDatabase":
      await remove(arm, paths.db, "sql");
      break;
    default: {
      ensure(target.policy.mode === "simulation", "ownership");
      const { removeExclusive } = await import("../rehearsal/cleanup.ts");
      await removeExclusive(arm, plan, action);
    }
  }
  const after = await inspect(arm, target);
  ensure(done(action, after.state), "pending");
  return after;
}

// An archive never deletes anything. It only ends continuity with a removed
// group, so the next approved plan must bootstrap an entirely new environment.
export async function retireEnvironment(arm: Arm, target: Managed, connection: Connection, expected: Scan) {
  await confirmConnection(connection, target.repo);
  fresh(expected, target);
  ensure(!expected.state.group, "cleanup");
  const latest = await readLedger(connection.api, target.repo);
  if (latest) {
    ensure(!pending(latest), "pending");
    const prior = latest.snapshot.outcome || latest.snapshot.history.current;
    if (target.release) ensure(prior && canonical(prior) === canonical(target.release), "changed");
    else ensure(!prior && latest.snapshot.plan.operationId === target.plan.operationId, "changed");
    ensure(latest.snapshot.access.setup === refs(target), "ownership");
  } else ensure(!target.release && !target.runId, "history");
  const scan = await inspect(arm, target);
  ensure(!scan.state.group && scan.fingerprint === expected.fingerprint, "changed");
  if (latest) await retire(connection.api, target.repo, latest);
}
