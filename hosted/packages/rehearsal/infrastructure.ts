import { versions, record, rows, type Data } from "../azure/arm.ts";
import type { Cloud } from "./azure.ts";
const json = (value: unknown, status = 200) => Response.json(value, { status });
export function setupEndpoint(cloud: Cloud, url: URL, method: string, data: Data, tenant: string) {
  const path = url.pathname;
  const api = url.searchParams.get("api-version");
  const state = cloud.resources;
  if (api === versions.sql) {
    if (
      method === "DELETE" &&
      /\/(?:firewallRules\/AllowAzureServices|databases\/board)$/.test(path) &&
      state[path]
    ) {
      delete state[path];
      return new Response(null, { status: 204 });
    }
    if (method === "GET" && path.endsWith("/firewallRules")) {
      return json({
        value: Object.keys(state)
          .filter((k) => k.startsWith(path + "/"))
          .map((k) => state[k]),
      });
    }
    if (method === "PUT" && path.endsWith("/administrators/ActiveDirectory") && state[path]) {
      state[path] = { id: path, properties: data.properties };
      return json(state[path], 202);
    }
  }
  if (
    api !== versions.deployments ||
    !path.includes("/providers/Microsoft.Resources/deployments/") ||
    method === "GET"
  )
    return;
  const rg = path.split("/providers/Microsoft.Resources/")[0];
  const properties = record(data.properties);
  const template = record(properties.template);
  const proposed = rows(template.resources).map((resource) => {
    const [provider, type, child] = String(resource.type).split("/");
    const [name, suffix] = String(resource.name).split("/");
    const id =
      rg + "/providers/" + provider + "/" + type + "/" + name + (child ? "/" + child + "/" + suffix : "");
    return { resourceId: id, changeType: state[id] ? "Modify" : "Create", after: { ...resource, id } };
  });
  if (properties.mode !== "Incremental" || proposed.length !== 4) return json({}, 400);
  if (method === "POST" && path.endsWith("/validate"))
    return json({ properties: { provisioningState: "Succeeded" } });
  if (method === "POST" && path.endsWith("/whatIf"))
    return json({ status: "Succeeded", properties: { changes: proposed } });
  if (method !== "PUT" || proposed.some((p) => p.changeType !== "Create")) return json({}, 409);
  for (const { resourceId: id, after } of proposed) {
    const item: Data = after;
    const p = record(item.properties);
    if (item.type === "Microsoft.Sql/servers") {
      p.fullyQualifiedDomainName = item.name + ".database.windows.net";
      const admin = id + "/administrators/ActiveDirectory";
      state[admin] = { id: admin, properties: p.administrators };
      const auth = id + "/azureADOnlyAuthentications/Default";
      state[auth] = {
        id: auth,
        properties: { azureADOnlyAuthentication: record(p.administrators).azureADOnlyAuthentication },
      };
    }
    if (item.type === "Microsoft.Sql/servers/databases") {
      p.currentBackupStorageRedundancy = p.requestedBackupStorageRedundancy;
      p.autoPauseDelay = 15;
      p.databaseId = crypto.randomUUID();
      p.status = "Online";
    }
    if (item.type === "Microsoft.ManagedIdentity/userAssignedIdentities") {
      p.principalId = crypto.randomUUID();
      p.clientId = crypto.randomUUID();
      p.tenantId = tenant;
    }
    state[id] = item;
  }
  state[path] = {
    id: path,
    properties: { mode: properties.mode, provisioningState: "Succeeded", outputs: template.outputs },
  };
  return json(state[path], 201);
}
