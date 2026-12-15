import { digest, type PublishPlan } from "../contracts/index.ts";
import { identifier, type Repo } from "../github/api.ts";
import { ensure, uuid } from "./arm.ts";

export const region = "westus2";
export const database = "board";
export const firewall = "AllowAzureServices";
export const reviewDays = 7;
export interface Member {
  tenant: string;
  owner: string;
}
export interface Account extends Member {
  subscription: string;
}
export interface Target extends Account {
  group: string;
  region: typeof region;
  sqlRegion: string;
  app: string;
  server: string;
}

export async function targetOf(repo: Repo, account: Account, sqlRegion = "westus2"): Promise<Target> {
  const tenant = uuid(account.tenant);
  const subscription = uuid(account.subscription);
  const owner = uuid(account.owner);
  const key = await digest({
    tenant,
    subscription,
    repo: identifier(repo.id),
    githubOwner: identifier(repo.owner.id),
  });
  const suffix = key.slice(7, 19);
  ensure(/^[a-z0-9]{2,32}$/.test(sqlRegion), "location");
  return {
    tenant,
    subscription,
    owner,
    group: "rg-board-" + suffix,
    region,
    sqlRegion,
    server: "sql-board-" + suffix,
    app: "board-" + suffix,
  };
}
export function addresses(target: Target) {
  const { group, app, server, subscription } = target;
  ensure(/^board-[a-f0-9]{12}$/.test(app) && group === "rg-" + app && server === "sql-" + app);
  const sub = "/subscriptions/" + uuid(subscription);
  const rg = sub + "/resourceGroups/" + group;
  const resources = rg + "/providers/";
  const identity = resources + "Microsoft.ManagedIdentity/userAssignedIdentities/";
  const deploy = identity + "deploy-" + app;
  const runtime = identity + "runtime-" + app;
  const sql = resources + "Microsoft.Sql/servers/" + server;
  const builder = resources + "Microsoft.Web/builderApps/" + app;
  return {
    sub,
    rg,
    deploy,
    runtime,
    sql,
    builder,
    db: sql + "/databases/" + database,
    admin: sql + "/administrators/ActiveDirectory",
    firewall: sql + "/firewallRules/" + firewall,
    federation: deploy + "/federatedIdentityCredentials/trusted-release",
    auth: builder + "/authConfigs/default",
    deployment: resources + "Microsoft.Resources/deployments/setup-" + app,
  };
}

export function portal(target: Target) {
  return (
    "https://portal.azure.com/#@" + uuid(target.tenant) + "/resource" + addresses(target).rg + "/overview"
  );
}

export function reviewBy(plan: PublishPlan) {
  return new Date(Date.parse(plan.createdAt) + reviewDays * 86400000).toISOString().slice(0, 10);
}

export function marker(initial: PublishPlan) {
  return {
    project: initial.operationId,
    purpose: "sql-board-test",
    reviewBy: reviewBy(initial),
  };
}
export const freeSku = { name: "GP_S_Gen5", tier: "GeneralPurpose", family: "Gen5", capacity: 2 } as const;
export const freeDb = {
  sku: freeSku,
  properties: {
    createMode: "Default",
    maxSizeBytes: 34359738368,
    requestedBackupStorageRedundancy: "Local",
    useFreeLimit: true,
    freeLimitExhaustionBehavior: "AutoPause",
  },
} as const;

export function manifest(target: Target) {
  return {
    addresses: addresses(target),
    region: target.region,
    sqlRegion: target.sqlRegion,
    database: freeDb,
    server: { publicNetworkAccess: "Enabled", minimalTlsVersion: "1.2", entraOnly: true },
    audience: { tenant: target.tenant, owner: target.owner },
    rule: { startIpAddress: "0.0.0.0", endIpAddress: "0.0.0.0" },
    reviewDays,
  };
}
