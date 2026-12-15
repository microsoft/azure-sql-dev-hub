import { type PublishPlan } from "../contracts/index.ts";
import { type Repo } from "../github/api.ts";
import { Arm, checkedResource, ensure, equalId, record, rows, uuid, versions, type Data } from "./arm.ts";
import { addresses, freeSku, region, targetOf, type Member, type Account, type Target } from "./inventory.ts";

export const appLimit = 15;
export const sqlLimit = 10;

export interface Subscription {
  id: string;
  label: string;
}
export interface Discovery {
  target: Target;
  appCount: number;
  databaseCount: number;
  crossRegion: boolean;
  checkedAt: number;
}
export async function subscriptions(arm: Arm, member: Member) {
  const tenant = uuid(member.tenant);
  uuid(member.owner);
  const accounts: Subscription[] = [];
  for (const entry of await arm.list("/subscriptions", "subscriptions")) {
    if (entry.state !== "Enabled" || !equalId(entry.tenantId, tenant)) continue;
    const id = uuid(entry.subscriptionId);
    ensure(equalId(entry.id, "/subscriptions/" + id) && !accounts.some((s) => s.id === id));
    const label =
      typeof entry.displayName === "string"
        ? entry.displayName
            .replace(/[\p{Cc}\p{Cf}]/gu, "")
            .slice(0, 80)
            .trim()
        : "";
    accounts.push({ id, label: label || "Azure subscription" });
  }
  ensure(accounts.length, "subscription");
  return accounts;
}

function patterns(input: unknown, action: string) {
  ensure(Array.isArray(input) && input.length <= 2000, "permissions");
  return input.some((raw) => {
    ensure(typeof raw === "string" && raw.length <= 512, "permissions");
    // Grant on documented operation patterns only. Escape even punctuation.
    const parts = raw.toLowerCase().split("*");
    if (parts.length > 4) return false;
    const pattern = parts.map((p) => p.replace(/[^\w]/g, "\\$&")).join(".*");
    return new RegExp("^" + pattern + "$").test(action.toLowerCase());
  });
}
export function permits(grants: Data[], action: string) {
  // notActions applies within a single role. A separate role may grant the
  // action. A conditional grant is insufficient for an unattended plan.
  return grants.some(
    (g) => !g.condition && patterns(g.actions, action) && !patterns(g.notActions || [], action),
  );
}

export const setupActions = [
  "Microsoft.Resources/subscriptions/resourceGroups/read",
  "Microsoft.Resources/subscriptions/resourceGroups/write",
  "Microsoft.Resources/subscriptions/resourceGroups/resources/read",
  "Microsoft.ManagedIdentity/userAssignedIdentities/read",
  "Microsoft.ManagedIdentity/userAssignedIdentities/write",
  "Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials/read",
  "Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials/write",
  "Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials/delete",
  "Microsoft.Authorization/roleDefinitions/read",
  "Microsoft.Authorization/roleAssignments/read",
  "Microsoft.Authorization/roleAssignments/write",
  "Microsoft.Authorization/roleAssignments/delete",
];

function normalize(value: unknown) {
  ensure(typeof value === "string", "location");
  const name = value.toLowerCase().replaceAll(" ", "");
  ensure(/^[a-z0-9]{2,32}$/.test(name), "location");
  return name;
}

async function provider(arm: Arm, sub: string, name: string, type: string, version: string) {
  const info = await arm.get(sub + "/providers/" + name, "resources");
  ensure(equalId(info.namespace, name) && info.registrationState === "Registered", "registration");
  const service = rows(info.resourceTypes).find((r) => equalId(r.resourceType, type));
  ensure(
    service && Array.isArray(service.apiVersions) && service.apiVersions.includes(version),
    "registration",
  );
  ensure(Array.isArray(service.locations), "location");
  return service.locations.map(normalize);
}

async function databaseUsage(arm: Arm, sub: string) {
  // Do not infer eligibility from names, paid serverless SKUs or portal text.
  // Bound discovery to small test subscriptions and never persist the list.
  const servers = await arm.list(sub + "/providers/Microsoft.Sql/servers", "sql", 32);
  let count = 0;
  const locations = new Set<string>();
  const serverPrefix = sub.toLowerCase() + "/resourcegroups/";
  for (const server of servers) {
    ensure(
      typeof server.id === "string" &&
        server.id.toLowerCase().startsWith(serverPrefix) &&
        /^[a-z0-9_.()-]{1,90}\/providers\/microsoft\.sql\/servers\/[a-z0-9-]{1,63}$/i.test(
          server.id.slice(serverPrefix.length),
        ),
      "inventory",
    );
    const dbs = await arm.list(server.id + "/databases", "sql", 500);
    for (const db of dbs) {
      const props = record(db.properties);
      ensure(
        typeof db.id === "string" && db.id.toLowerCase().startsWith(server.id.toLowerCase() + "/databases/"),
        "inventory",
      );
      ensure(props.useFreeLimit == null || typeof props.useFreeLimit === "boolean", "inventory");
      if (props.useFreeLimit === true) {
        count++;
        locations.add(normalize(db.location));
      }
    }
  }
  ensure(locations.size <= 1, "location");
  return { count, location: [...locations][0] };
}

function usable(data: Data) {
  return data.status === "Available" || data.status === "Default";
}
function skuOffered(data: Data) {
  const server = rows(data.supportedServerVersions).find((x) => x.name === "12.0" && usable(x));
  if (!server) return false;
  const tier = rows(server.supportedEditions).find((x) => x.name === freeSku.tier && usable(x));
  if (!tier) return false;
  return rows(tier.supportedServiceLevelObjectives).some((item) => {
    if (!usable(item) || !item.sku) return false;
    const sku = record(item.sku);
    return (
      sku.name === freeSku.name &&
      sku.capacity === freeSku.capacity &&
      sku.family === freeSku.family &&
      sku.tier === freeSku.tier
    );
  });
}
export async function discover(
  arm: Arm,
  repo: Repo,
  account: Account,
  previous?: PublishPlan,
): Promise<Discovery> {
  const target = await targetOf(repo, account);
  const { sub, rg } = addresses(target);
  ensure(
    (await subscriptions(arm, account)).some((s) => s.id === target.subscription),
    "subscription",
  );
  const grants = await arm.list(sub + "/providers/Microsoft.Authorization/permissions", "authorization");
  for (const action of setupActions)
    ensure(permits(grants, action), action.includes("roleAssignments") ? "roles" : "permissions");

  const web = await provider(arm, sub, "Microsoft.Web", "builderApps", versions.builder);
  const identity = await provider(
    arm,
    sub,
    "Microsoft.ManagedIdentity",
    "userAssignedIdentities",
    versions.identity,
  );
  const sql = await provider(arm, sub, "Microsoft.Sql", "servers", versions.sql);
  ensure(identity.includes(region) && web.includes(region), "location");

  const group = await arm.find(rg, "resources");
  if (!previous) ensure(!group, "name");
  else {
    ensure(
      previous.repoId === repo.id &&
        previous.owner === target.owner &&
        previous.tenant === target.tenant &&
        previous.subscription === target.subscription &&
        previous.group === target.group &&
        previous.app === target.app &&
        group,
      "ownership",
    );
    checkedResource(group, rg);
  }
  const apps = (await arm.list(sub + "/providers/Microsoft.Web/builderApps", "builder")).filter(
    (app) => record(app.properties).provisioningState !== "Deleting",
  );
  ensure(previous || apps.length < appLimit, "appQuota");
  const databases = await databaseUsage(arm, sub);
  ensure(previous || databases.count < sqlLimit, "databaseQuota");
  target.sqlRegion = databases.location || region;
  ensure(
    sql.includes(target.sqlRegion) && (!previous || previous.sqlRegion === target.sqlRegion),
    "location",
  );
  const caps = await arm.get(
    sub + "/providers/Microsoft.Sql/locations/" + target.sqlRegion + "/capabilities",
    "sql",
  );
  ensure(skuOffered(caps), "sku");
  if (!previous) {
    const check = await arm.request("POST", sub + "/providers/Microsoft.Sql/checkNameAvailability", "sql", {
      name: target.server,
      type: "Microsoft.Sql/servers",
    });
    ensure(check.data.available === true, "name");
  }
  return {
    target,
    appCount: apps.length,
    databaseCount: databases.count,
    crossRegion: target.sqlRegion !== region,
    checkedAt: Date.now(),
  };
}
