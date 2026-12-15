import { type Files, type PublishPlan } from "../contracts/index.ts";
import {
  Arm,
  AzureError,
  checkedResource,
  ensure,
  equalId,
  record,
  retrySeconds,
  rows,
  uuid,
  versions,
  type Data,
} from "./arm.ts";
import { inspectResources, owned, validateIdentity, type Assignment } from "./access.ts";
import { addresses, database, firewall, freeDb, freeSku, manifest, marker } from "./inventory.ts";
import { type Client, type Published } from "./plan.ts";

export interface Database {
  databaseId: string;
  host: string;
  runtime: Client;
}
export type Migrate = (plan: PublishPlan, db: Database, trusted: Files) => Promise<void>;

function admin(binding: Assignment, login: string, temporary: boolean) {
  const { plan, access, policy } = binding;
  ensure(/^[\p{L}0-9@._'+ -]{1,128}$/u.test(login) && login.trim() === login, "account");
  return {
    administratorType: "ActiveDirectory",
    login: temporary ? "deploy-" + plan.app : login,
    sid: temporary ? access[policy.adminSid] : plan.owner,
    tenantId: plan.tenant,
    azureADOnlyAuthentication: true,
  };
}

// Generate the complete, incremental ARM template from the pin in the trusted
// job. No arbitrary parameter bag, browser Bicep, SQL or template URL.
export function infrastructure(binding: Assignment, ownerLogin: string) {
  const { plan } = binding;
  const tags = marker(plan);
  const id = addresses(plan);
  const server = {
    type: "Microsoft.Sql/servers",
    apiVersion: versions.sql,
    name: plan.server,
    location: plan.sqlRegion,
    tags,
    properties: {
      version: "12.0",
      minimalTlsVersion: "1.2",
      publicNetworkAccess: "Enabled",
      administrators: { ...admin(binding, ownerLogin, false), principalType: "User" },
    },
  };
  const db = {
    type: "Microsoft.Sql/servers/databases",
    apiVersion: versions.sql,
    name: plan.server + "/" + database,
    location: plan.sqlRegion,
    dependsOn: [id.sql],
    tags,
    ...freeDb,
  };
  const rule = {
    type: "Microsoft.Sql/servers/firewallRules",
    apiVersion: versions.sql,
    name: plan.server + "/" + firewall,
    dependsOn: [id.sql],
    properties: manifest(plan).rule,
  };
  const runtime = {
    type: "Microsoft.ManagedIdentity/userAssignedIdentities",
    apiVersion: versions.identity,
    name: "runtime-" + plan.app,
    location: plan.region,
    tags,
    properties: {},
  };
  const template = {
    $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
    contentVersion: "1.0.0.0",
    resources: [runtime, server, db, rule],
    outputs: {
      project: { type: "string", value: plan.operationId },
      inventory: { type: "string", value: plan.inventoryDigest },
    },
  };
  return { properties: { mode: "Incremental", template } };
}
function subset(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== "object") return actual === expected;
  const data = record(actual, "changed");
  for (const [key, value] of Object.entries(expected)) if (!subset(data[key], value)) return false;
  return true;
}
export function validateChanges(response: Data, binding: Assignment, ownerLogin: string) {
  const { runtime, sql, db, firewall } = addresses(binding.plan);
  ensure(response.status === "Succeeded" && !response.error, "changed");
  const changes = rows(record(response.properties).changes);
  const ids = [runtime, sql, db, firewall];
  const template = infrastructure(binding, ownerLogin).properties.template;
  ensure(changes.length === ids.length, "changed");
  for (const [i, id] of ids.entries()) {
    const change = changes.find((item) => equalId(item.resourceId, id));
    ensure(change && change.changeType === "Create" && !change.before, "changed");
    const { type, apiVersion, name, dependsOn, ...values } = template.resources[i] as Data;
    ensure(subset(change.after, values), "changed");
  }
}

async function prepare(arm: Arm, binding: Assignment, login: string) {
  const { plan } = binding;
  const { deployment, federation, deploy, sql, runtime, builder } = addresses(plan);
  const expected = [deploy, federation];
  await inspectResources(arm, plan, expected);
  ensure(
    !(await arm.find(sql, "sql")) &&
      !(await arm.find(runtime, "identity")) &&
      !(await arm.find(builder, "builder")),
    "ownership",
  );
  const template = infrastructure(binding, login);
  const validated = await arm.templateResult(
    await arm.request("POST", deployment + "/validate", "deployments", template),
    plan.subscription,
  );
  const validation = record(validated.properties, "changed");
  ensure(!validated.error && !validation.error && validation.provisioningState === "Succeeded", "changed");
  const impact = await arm.templateResult(
    await arm.request("POST", deployment + "/whatIf", "deployments", {
      properties: { ...template.properties, whatIfSettings: { resultFormat: "FullResourcePayloads" } },
    }),
    plan.subscription,
  );
  validateChanges(impact, binding, login);
  await inspectResources(arm, plan, expected);
  ensure(!(await arm.find(deployment, "deployments")), "ownership");
  const response = await arm.request("PUT", deployment, "deployments", template, { "If-None-Match": "*" });
  if (response.response.status === 202) await arm.wait(retrySeconds(response.response));
}

async function finishSetup(arm: Arm, binding: Assignment, login: string) {
  const { plan } = binding;
  const { deployment } = addresses(plan);
  const existing = await arm.find(deployment, "deployments");
  if (!existing) await prepare(arm, binding, login);
  for (let i = 0; i < 180; i++) {
    const reply = await arm.request("GET", deployment, "deployments");
    const properties = checkedResource(reply.data, deployment);
    if (properties.provisioningState === "Succeeded") {
      const result = record(properties.outputs, "ownership");
      ensure(
        record(result.project).value === plan.operationId &&
          record(result.inventory).value === plan.inventoryDigest,
        "ownership",
      );
      return;
    }
    ensure(
      ["Running", "Accepted", "Creating", "Ready", "Updating"].includes(String(properties.provisioningState)),
      "operation",
    );
    await arm.wait(retrySeconds(reply.response));
  }
  throw new AzureError("timeout");
}

export async function administrator(arm: Arm, plan: PublishPlan) {
  const path = addresses(plan).admin;
  const properties = checkedResource(await arm.get(path, "sql"), path);
  ensure(
    properties.administratorType === "ActiveDirectory" && equalId(properties.tenantId, plan.tenant),
    "sql",
  );
  return uuid(properties.sid);
}

async function changeAdmin(arm: Arm, binding: Assignment, login: string, temporary: boolean) {
  const { plan } = binding;
  const properties = admin(binding, login, temporary);
  const expected = properties.sid;
  const current = await administrator(arm, plan);
  if (current === expected) return;
  ensure(current === admin(binding, login, !temporary).sid, "ownership");
  const path = addresses(plan).admin;
  try {
    const reply = await arm.request("PUT", path, "sql", { properties });
    if (reply.response.status === 202) await arm.wait(retrySeconds(reply.response));
  } catch (e) {
    // A timeout can mean the change is already in flight. Do not interpret
    // a single stale read as a successful owner restoration.
    if (!(e instanceof AzureError) || (!["timeout", "network"].includes(e.issue) && e.status < 500)) throw e;
    await arm.wait(5);
  }
  for (let i = 0; i < 60; i++) {
    const sid = await administrator(arm, plan);
    if (sid === expected) return;
    ensure(sid === current, "ownership");
    await arm.wait(5);
  }
  throw new AzureError("cleanup");
}

export async function inspectDatabase(
  arm: Arm,
  binding: Assignment,
  previous?: Published,
): Promise<Database> {
  const { plan, access } = binding;
  const paths = addresses(plan);
  const { runtime, sql, db } = paths;
  const user = await arm.get(runtime, "identity");
  const identity = validateIdentity(user, runtime, plan, previous?.evidence.runtime);
  ensure(identity.clientId !== access.clientId && identity.principalId !== access.principalId, "identity");
  const server = await arm.get(sql, "sql");
  const host = plan.server + ".database.windows.net";
  const details = checkedResource(server, sql);
  ensure(
    server.location === plan.sqlRegion &&
      details.minimalTlsVersion === "1.2" &&
      details.publicNetworkAccess === "Enabled" &&
      details.version === "12.0" &&
      equalId(details.fullyQualifiedDomainName, host),
    "sql",
  );
  const auth = sql + "/azureADOnlyAuthentications/Default";
  ensure(
    checkedResource(await arm.get(auth, "sql"), auth).azureADOnlyAuthentication === true,
    "authentication",
  );
  const rule = await arm.list(sql + "/firewallRules", "sql");
  ensure(
    rule.length === 1 && subset(checkedResource(rule[0], paths.firewall), manifest(plan).rule),
    "configuration",
  );
  const database = await arm.get(db, "sql");
  const props = checkedResource(database, db);
  const databaseId = uuid(props.databaseId);
  for (const entry of [user, server, database])
    ensure(record(entry.tags, "ownership").project === access.setup, "ownership");
  ensure(!previous || databaseId === previous.evidence.databaseId, "ownership");
  const sku = record(database.sku, "sku");
  ensure(
    database.location === plan.sqlRegion &&
      [freeSku.name, freeSku.name + "_2"].includes(String(sku.name)) &&
      sku.tier === freeSku.tier &&
      sku.family === freeSku.family &&
      sku.capacity === freeSku.capacity &&
      props.useFreeLimit === true &&
      props.freeLimitExhaustionBehavior === "AutoPause" &&
      props.maxSizeBytes === freeDb.properties.maxSizeBytes &&
      props.currentBackupStorageRedundancy === "Local" &&
      (props.autoPauseDelay === undefined || props.autoPauseDelay === 15),
    "sku",
  );
  return { host, runtime: identity, databaseId };
}

export async function provision(arm: Arm, binding: Assignment, login: string, previous?: Published) {
  const { plan } = binding;
  if (plan.mode === "create") {
    ensure(!previous && plan.operationId === binding.access.setup, "ownership");
    await finishSetup(arm, binding, login);
  } else ensure(previous && previous.evidence.setup === binding.access.setup, "history");
  await inspectResources(arm, plan, owned(plan));
  const db = await inspectDatabase(arm, binding, previous);
  const current = await administrator(arm, plan);
  if (current !== plan.owner) {
    // A terminated job may have left temporary access. A new routine release
    // must never inherit it. Restore the owner before resuming setup.
    ensure(plan.mode === "create" || plan.mode === "migrate", "ownership");
    await changeAdmin(arm, binding, login, false);
  }
  return db;
}

export async function initialize(
  arm: Arm,
  binding: Assignment,
  ownerLogin: string,
  db: Database,
  files: Files,
  migrate: Migrate,
) {
  const { plan } = binding;
  ensure((await administrator(arm, plan)) === plan.owner, "ownership");
  if (plan.mode === "update" || plan.mode === "rollback") return;
  try {
    await changeAdmin(arm, binding, ownerLogin, true);
    await migrate(plan, db, files);
  } finally {
    try {
      await changeAdmin(arm, binding, ownerLogin, false);
      ensure((await administrator(arm, plan)) === plan.owner, "cleanup");
    } catch {
      throw new AzureError("cleanup");
    }
  }
}
