// Independent loopback-only Azure state. Exercise the production request parser,
// authorization checks and orchestration without sending any network traffic.
import { builderEndpoint, builderState, type BuilderWorld } from "./builder.ts";
import { setupEndpoint } from "./infrastructure.ts";
import { releaseActions, setupOperations } from "../azure/access.ts";
import { Arm, management, versions, type Data } from "../azure/arm.ts";
import { freeSku, region, type Account, type Target } from "../azure/inventory.ts";
import type { Published } from "../azure/plan.ts";
import { type Pilot } from "../azure/policy.ts";
import { type Repo, operatorOf } from "../github/api.ts";

export const demoAccount: Account = {
  owner: "12345678-1111-4111-8111-111111111111",
  tenant: "12345678-2222-4222-8222-222222222222",
  subscription: "12345678-3333-4333-8333-333333333333",
};
const other = "12345678-4444-4444-8444-444444444444";
const noRoles = "12345678-5555-4555-8555-555555555555";
export const uploadOrigin = "https://source.builder.invalid";
export function demoPolicy(repo: Repo, target: Target, workflow = "b".repeat(40)): Pilot {
  return {
    mode: "simulation",
    ...demoAccount,
    subscription: target.subscription,
    repoId: repo.id,
    githubOwnerId: repo.owner.id,
    githubActorId: operatorOf(repo).id,
    branch: repo.branch,
    reviewerId: "202",
    sqlRegions: [region, "eastus"],
    uploadOrigin,
    workspace: "https://workspace.example.invalid",
    appDomain: "test.builder.invalid",
    setupRole: "b32f688a-0000-4444-9999-000000000001",
    updateRole: "b32f688a-0000-4444-9999-000000000002",
    adminSid: "principalId",
    workflow,
  };
}
export const json = (data: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(data, { status, headers });
export const reject = (code = 404) => json({ error: { code: "rehearsal" } }, code);

export interface Cloud {
  completed?: Published;
  builder: BuilderWorld;
  resources: Record<string, Data>;
}
export const newCloud = (): Cloud => ({ resources: {}, builder: builderState() });
export interface AzureScenario {
  cloud?: Cloud;
  persist?: (cloud: Cloud) => Promise<void>;
  intercept?: (
    method: string,
    url: URL,
    init: RequestInit,
    response: Response,
  ) => Response | Promise<Response>;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}
function subscriptions() {
  return [
    [demoAccount.subscription, "Test subscription"],
    [other, "Test subscription · SQL in East US"],
    [noRoles, "Test subscription · restricted access"],
  ].map(([subscriptionId, displayName]) => ({
    id: "/subscriptions/" + subscriptionId,
    tenantId: demoAccount.tenant,
    state: "Enabled",
    subscriptionId,
    displayName,
  }));
}
const endpoints = {
  "Microsoft.Web": ["builderApps", versions.builder],
  "Microsoft.ManagedIdentity": ["userAssignedIdentities", versions.identity],
  "Microsoft.Sql": ["servers", versions.sql],
};
function preflight(cloud: Cloud, url: URL, method: string, data: Data) {
  const path = url.pathname;
  const version = url.searchParams.get("api-version");
  const get = method === "GET";
  if (get && path === "/subscriptions" && version === versions.subscriptions)
    return json({ value: subscriptions() });
  const account = subscriptions().find((s) => path.startsWith(s.id + "/"));
  if (!account) return;
  const sub = account.id;
  const route = path.slice(sub.length);
  if (
    get &&
    route === "/providers/Microsoft.Authorization/permissions" &&
    version === versions.authorization
  ) {
    const restricted = account.subscriptionId === noRoles;
    return json({
      value: [
        { actions: ["*"], notActions: restricted ? ["Microsoft.Authorization/roleAssignments/*"] : [] },
      ],
    });
  }
  for (const [namespace, [resourceType, api]] of Object.entries(endpoints)) {
    if (get && route === "/providers/" + namespace && version === versions.resources) {
      return json({
        namespace,
        registrationState: "Registered",
        resourceTypes: [{ resourceType, locations: ["West US 2", "East US"], apiVersions: [api] }],
      });
    }
  }
  const resources = Object.keys(cloud.resources).filter((id) => id.startsWith(sub + "/"));
  const lookup = (re: RegExp) => resources.filter((id) => re.test(id)).map((id) => cloud.resources[id]);
  if (get && route === "/providers/Microsoft.Web/builderApps" && version === versions.builder) {
    return json({ value: lookup(/\/providers\/Microsoft.Web\/builderApps\/[^/]+$/) });
  }
  if (version !== versions.sql) return;
  const existing = sub + "/resourceGroups/test/providers/Microsoft.Sql/servers/other";
  if (get && route === "/providers/Microsoft.Sql/servers") {
    const value = lookup(/\/providers\/Microsoft.Sql\/servers\/[^/]+$/);
    if (account.subscriptionId === other) value.push({ id: existing });
    return json({ value });
  }
  if (get && route.endsWith("/databases")) {
    const value = resources
      .filter((id) => id.startsWith(path + "/") && !id.slice(path.length + 1).includes("/"))
      .map((id) => cloud.resources[id]);
    if (path === existing + "/databases")
      value.push({ id: path + "/free", location: "eastus", properties: { useFreeLimit: true } });
    return json({ value });
  }
  if (get && /^\/providers\/Microsoft.Sql\/locations\/(westus2|eastus)\/capabilities$/.test(route)) {
    return json({
      supportedServerVersions: [
        {
          name: "12.0",
          status: "Default",
          supportedEditions: [
            {
              name: "GeneralPurpose",
              status: "Available",
              supportedServiceLevelObjectives: [{ sku: freeSku, status: "Available" }],
            },
          ],
        },
      ],
    });
  }
  if (method === "POST" && route === "/providers/Microsoft.Sql/checkNameAvailability") {
    return json({
      available:
        data.type === "Microsoft.Sql/servers" &&
        typeof data.name === "string" &&
        !resources.some((id) => id.endsWith("/servers/" + data.name)),
    });
  }
}

function identities({ resources }: Cloud, url: URL, method: string, headers: Headers, body: Data) {
  const { pathname: path } = url;
  const api = url.searchParams.get("api-version");
  const existing = resources[path];
  const get = method === "GET";
  if (get && path.endsWith("/resources") && api === versions.resources) {
    const prefix = path.slice(0, -"resources".length) + "providers/";
    return json({
      value: Object.keys(resources)
        .filter((key) => key.startsWith(prefix) && !key.includes("Microsoft.Authorization/"))
        .map((id) => ({ id })),
    });
  }
  if (
    get &&
    path.includes("/providers/Microsoft.Authorization/roleDefinitions/") &&
    api === versions.authorization
  ) {
    const actions = path.endsWith("000000000001") ? setupOperations : releaseActions;
    return json({
      id: path,
      properties: {
        type: "CustomRole",
        permissions: [{ actions, notActions: [], dataActions: [], notDataActions: [] }],
      },
    });
  }
  const assignment = path.includes("/providers/Microsoft.Authorization/roleAssignments");
  const credential = path.includes("/federatedIdentityCredentials");
  if (get && (path.endsWith("/roleAssignments") || path.endsWith("/federatedIdentityCredentials"))) {
    return json({
      value: Object.keys(resources)
        .filter((id) => id.startsWith(path + "/"))
        .map((id) => resources[id]),
    });
  }
  const group = /\/resourceGroups\/[^/]+$/.test(path);
  const uami = /\/providers\/Microsoft.ManagedIdentity\/userAssignedIdentities\/[^/]+$/.test(path);
  if (!group && !uami && !assignment && !credential) return;
  if (api !== (group ? versions.resources : assignment ? versions.authorization : versions.identity))
    return reject(400);
  if (get) return existing ? json(existing) : reject();
  if (method === "PUT") {
    if (headers.get("if-none-match") !== "*" || existing) return reject(412);
    const properties = group
      ? { provisioningState: "Succeeded" }
      : uami
        ? { clientId: crypto.randomUUID(), principalId: crypto.randomUUID(), tenantId: demoAccount.tenant }
        : assignment
          ? { ...(body.properties as Data), scope: path.split("/providers/Microsoft.Authorization/")[0] }
          : body.properties;
    const created = { ...body, id: path, properties };
    resources[path] = created;
    return json(created, 201);
  }
  if (method === "DELETE" && existing && (credential || assignment)) {
    delete resources[path];
    return new Response(null, { status: 204 });
  }
  return reject(400);
}

export const environments = new WeakMap<Arm, { cloud: Cloud; persist?: AzureScenario["persist"] }>();
export function azureSimulation({ cloud = newCloud(), persist, intercept, wait }: AzureScenario = {}) {
  const send: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    if (
      headers.get("authorization") !== "Bearer demo-azure" ||
      init.redirect !== "error" ||
      init.credentials !== "omit" ||
      ![management, uploadOrigin].includes(url.origin)
    )
      return reject(401);
    const method = init.method || "GET";
    const data = typeof init.body === "string" ? JSON.parse(init.body) : {};
    const response =
      preflight(cloud, url, method, data) ||
      identities(cloud, url, method, headers, data) ||
      setupEndpoint(cloud, url, method, data, demoAccount.tenant) ||
      (await builderEndpoint(cloud, url, init, data, uploadOrigin)) ||
      (method === "GET" && cloud.resources[url.pathname] ? json(cloud.resources[url.pathname]) : reject());
    if (persist && response.ok && method !== "GET") await persist(cloud);
    return intercept ? await intercept(method, url, init, response) : response;
  };
  const arm = new Arm(
    async () => ({ token: "demo-azure", expiresAt: Date.now() + 3600000 }),
    { send, wait: wait || (async () => {}) },
    uploadOrigin,
  );
  environments.set(arm, { cloud, persist });
  return { arm, cloud, send };
}
