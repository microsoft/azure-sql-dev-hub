import { canonical, digest, type PublishPlan } from "../contracts/index.ts";
import {
  Arm,
  AzureError,
  checkedResource,
  ensure,
  equalId,
  record,
  retrySeconds,
  type Data,
  type Reply,
} from "./arm.ts";
import { type Assignment } from "./access.ts";
import { addresses, database, marker } from "./inventory.ts";
import { type Client, type Published } from "./plan.ts";
import { type Pilot } from "./policy.ts";
import type { Database } from "./sql.ts";

export interface App {
  resource: Data;
  props: Data;
  runtime: Data;
  created: string;
}
export interface Active {
  activeAppVersionId: string;
  activeDeploymentId: string;
}
export function token(value: unknown) {
  ensure(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value), "activation");
  return value;
}
export function origin(value: unknown, policy: Pilot) {
  ensure(
    typeof value === "string" && /^https:\/\/[a-z0-9.-]+\/?$/.test(value) && value.length <= 265,
    "activation",
  );
  const u = new URL(value);
  ensure(
    u.hostname.endsWith("." + policy.appDomain) &&
      u.hostname.split(".").every((s) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)),
    "activation",
  );
  return u.origin;
}

export function readApp(resource: Data, binding: Assignment): App {
  const { plan, access } = binding;
  const props = checkedResource(resource, addresses(plan).builder);
  const created = record(resource.systemData, "ownership").createdAt;
  ensure(
    typeof created === "string" &&
      Number.isFinite(Date.parse(created)) &&
      record(resource.tags, "ownership").project === access.setup &&
      resource.location === plan.region,
    "ownership",
  );
  return { resource, props, runtime: record(props.runtime || {}), created };
}
export async function currentApp(arm: Arm, binding: Assignment) {
  return readApp(await arm.get(addresses(binding.plan).builder, "builder"), binding);
}
function empty(list: unknown) {
  return list == null || (Array.isArray(list) && list.length === 0);
}
export function active(app: App): Active {
  const { activeDeploymentId, activeAppVersionId } = app.runtime;
  return { activeAppVersionId: token(activeAppVersionId), activeDeploymentId: token(activeDeploymentId) };
}

export function guard(app: App, expected?: Active) {
  const { props, runtime } = app;
  if (props.cors) {
    const cors = record(props.cors, "configuration");
    ensure(
      empty(cors.allowedOrigins) && (!cors.credentials || cors.credentials === "Disabled"),
      "configuration",
    );
  }
  if (expected) {
    const live = active(app);
    ensure(
      live.activeDeploymentId === expected.activeDeploymentId &&
        live.activeAppVersionId === expected.activeAppVersionId,
      "changed",
    );
  } else ensure(!runtime.activeDeploymentId && !runtime.activeAppVersionId, "changed");
  ensure(
    props.source == null &&
      props.provisioningState === "Succeeded" &&
      (!runtime.desiredRunState || runtime.desiredRunState === "running") &&
      (!runtime.runState || runtime.runState === "running" || (!expected && runtime.runState === "unknown")),
    "configuration",
  );
}

export async function appShell(arm: Arm, binding: Assignment, previous?: Published) {
  const { plan } = binding;
  const { builder } = addresses(plan);
  let resource = await arm.find(builder, "builder");
  if (!resource) {
    ensure(plan.mode === "create" && !previous, "ownership");
    const created = await arm.request(
      "PUT",
      builder,
      "builder",
      { location: plan.region, tags: marker(plan), properties: {} },
      { "If-None-Match": "*" },
    );
    ensure(created.response.status === 201 && equalId(created.data.id, builder), "ownership");
    resource = await arm.get(builder, "builder");
  }
  const app = readApp(resource, binding);
  ensure(!previous || app.created === previous.evidence.appCreated, "ownership");
  guard(app, previous?.receipt);
  return app;
}
export function signIn(plan: PublishPlan) {
  return {
    mode: "required",
    primaryBrowserProvider: "entraId",
    entraId: {
      state: "Enabled",
      applicationMode: "managed",
      allowedTenantIds: [plan.tenant],
      allowedObjectIds: [plan.owner],
    },
  };
}
function matches(actual: unknown, expected: string) {
  return Array.isArray(actual) && actual.length === 1 && equalId(actual[0], expected);
}
function githubOff(policy: Data) {
  return policy.github == null || record(policy.github).state === "Disabled";
}
function exactPolicy(policy: Data, plan: PublishPlan) {
  if (
    policy.mode !== "required" ||
    policy.primaryBrowserProvider !== "entraId" ||
    !policy.entraId ||
    !githubOff(policy)
  )
    return false;
  const entra = record(policy.entraId);
  return (
    entra.state === "Enabled" &&
    entra.applicationMode === "managed" &&
    matches(entra.allowedTenantIds, plan.tenant) &&
    matches(entra.allowedObjectIds, plan.owner) &&
    empty(entra.allowedEmails) &&
    empty(entra.allowedEmailDomains) &&
    !entra.customerApplication
  );
}
function etag(reply: Reply) {
  const tag = reply.response.headers.get("etag") || reply.data.etag;
  ensure(typeof tag === "string" && tag !== "*" && tag.length > 1 && tag.length <= 255, "configuration");
  return tag;
}
export async function enforceAuth(arm: Arm, binding: Assignment, initialize = false) {
  const { plan } = binding;
  const path = addresses(plan).auth;
  let reply = await arm.request("GET", path, "builder");
  const existing = checkedResource(reply.data, path);
  if (!exactPolicy(existing, plan)) {
    ensure(
      initialize &&
        plan.mode === "create" &&
        existing.mode === "disabled" &&
        githubOff(existing) &&
        (!existing.entraId || record(existing.entraId).state === "Disabled"),
      "authentication",
    );
    await arm.request("PUT", path, "builder", { properties: signIn(plan) }, { "If-Match": etag(reply) });
    reply = await arm.request("GET", path, "builder");
  }
  for (let i = 0; i < 30; i++) {
    const policy = checkedResource(reply.data, path);
    ensure(exactPolicy(policy, plan) && empty(policy.warnings), "authentication");
    if (
      policy.propagationPending === false &&
      (policy.desiredRevision == null || policy.appliedRevision === policy.desiredRevision)
    )
      return policy;
    ensure(typeof policy.propagationPending === "boolean", "authentication");
    await arm.wait(retrySeconds(reply.response));
    reply = await arm.request("GET", path, "builder");
  }
  throw new AzureError("authentication");
}
export function checkAttached(app: App, plan: PublishPlan, client: Client) {
  const identity = record(app.resource.identity, "identity");
  const assigned = record(identity.userAssignedIdentities, "identity");
  const keys = Object.keys(assigned);
  ensure(
    identity.type === "UserAssigned" && keys.length === 1 && equalId(keys[0], addresses(plan).runtime),
    "identity",
  );
  const ids = record(assigned[keys[0]], "identity");
  ensure(
    equalId(ids.clientId, client.clientId) &&
      equalId(ids.principalId, client.principalId) &&
      (!app.props.identityUpdate || record(app.props.identityUpdate).phase === "saved"),
    "identity",
  );
}

export async function attach(arm: Arm, binding: Assignment, client: Client, app: App) {
  const { plan } = binding;
  const { builder, runtime } = addresses(plan);
  if (!app.resource.identity || record(app.resource.identity).type === "None") {
    ensure(plan.mode === "create", "identity");
    guard(app);
    const tag = app.resource.etag;
    ensure(typeof tag === "string" && tag.length > 1 && tag !== "*", "configuration");
    const reply = await arm.request(
      "PATCH",
      builder,
      "builder",
      { identity: { type: "UserAssigned", userAssignedIdentities: { [runtime]: {} } } },
      { "If-Match": tag },
    );
    if (reply.response.status === 202)
      await arm.poll(reply, builder + "/identityOperationStatuses/", "builder");
  }
  const next = await currentApp(arm, binding);
  ensure(next.created === app.created, "ownership");
  checkAttached(next, plan, client);
  return next;
}

function variables(db: Database, site: string, release: string) {
  const runtime = ["runtime"];
  const value = `Server=tcp:${db.host},1433;Database=${database};Authentication=Active Directory Managed Identity;User ID=${db.runtime.clientId};Encrypt=True;TrustServerCertificate=False;Connect Timeout=60;`;
  return [
    { name: "ASPNETCORE_URLS", value: "http://0.0.0.0:8080", targets: runtime },
    { name: "WEBSITE_AUTH_ENABLED", value: "true", targets: runtime },
    { name: "SQL_CONNECTION_STRING", value, targets: runtime },
    { name: "BOARD_ORIGIN", value: site, targets: runtime },
    { name: "VITE_BOARD_RELEASE", value: release, targets: ["build"] },
  ];
}
export function verifyNames(app: App, allowEmpty = false) {
  const config = record(app.props.versionConfiguration || {}, "configuration");
  ensure(empty(config.connections) && !config.source, "configuration");
  if (allowEmpty && empty(config.variables)) return;
  ensure(Array.isArray(config.variables), "configuration");
  const names = config.variables.map((v) => (typeof v === "string" ? v : record(v).name));
  ensure(
    canonical(names.sort()) ===
      canonical([
        "ASPNETCORE_URLS",
        "BOARD_ORIGIN",
        "SQL_CONNECTION_STRING",
        "VITE_BOARD_RELEASE",
        "WEBSITE_AUTH_ENABLED",
      ]),
    "configuration",
  );
}

export async function configure(arm: Arm, binding: Assignment, db: Database, app: App, previous?: Published) {
  const { plan, policy } = binding;
  const path = addresses(plan).builder;
  const auth = await enforceAuth(arm, binding);
  const reply = await arm.request("GET", path, "builder");
  const fresh = readApp(reply.data, binding);
  ensure(fresh.created === app.created, "ownership");
  guard(fresh, previous?.receipt);
  checkAttached(fresh, plan, db.runtime);
  verifyNames(fresh, !previous);
  // Qualify the empty app's origin before the first build. Never fall back
  // to a wildcard origin, a client-supplied hostname or the Hub origin.
  const callback = auth.entraCallbackUrl;
  let url = fresh.runtime.url;
  if (
    !url &&
    typeof callback === "string" &&
    /^https:\/\/[a-z0-9.-]+\/\.auth\/login\/aad\/callback$/.test(callback)
  )
    url = new URL(callback).origin;
  const site = origin(url, policy);
  ensure(!previous || site === previous.evidence.origin, "ownership");
  if (plan.mode === "rollback") {
    ensure(previous, "history");
    return { site, configDigest: previous.evidence.configDigest, etag: etag(reply) };
  }
  const desired = variables(db, site, plan.sha);
  const configDigest = await digest(desired);
  await arm.request(
    "PATCH",
    path,
    "builder",
    { properties: { versionConfiguration: { variables: desired } } },
    { "If-Match": etag(reply) },
  );
  const changed = await arm.request("GET", path, "builder");
  const saved = readApp(changed.data, binding);
  verifyNames(saved);
  checkAttached(saved, plan, db.runtime);
  guard(saved, previous?.receipt);
  ensure(saved.created === fresh.created, "ownership");
  return { site, configDigest, etag: etag(changed) };
}
