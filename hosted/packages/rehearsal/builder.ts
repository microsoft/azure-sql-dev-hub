import { sha256, canonical } from "../contracts/index.ts";
import { management, record, rows, versions, type Data } from "../azure/arm.ts";
import type { Cloud } from "./azure.ts";

type Admission = {
  app: string;
  artifactId: string;
  manifest: string;
  deadline: number;
  digest?: string;
};
type Operation = {
  id: string;
  app: string;
  signature: string;
  result: Data;
};
export interface BuilderWorld {
  uploads: Record<string, Admission>;
  operations: Record<string, Operation>;
  versions: Record<string, string>;
}
export const builderState = (): BuilderWorld => ({ uploads: {}, operations: {}, versions: {} });
const json = (data: unknown, status = 200, headers?: HeadersInit) => Response.json(data, { status, headers });
const fail = (status = 400) => json({}, status);
const tag = () => '"' + crypto.randomUUID() + '"';
const scope = (path: string) => path + "?api-version=" + versions.builder;
function pending(path: string, operation: Operation) {
  const target = management + scope(path + operation.id);
  return json(operation.result, 202, { "Azure-AsyncOperation": target, "Retry-After": "1" });
}

export async function builderEndpoint(
  cloud: Cloud,
  url: URL,
  init: RequestInit,
  data: Data,
  uploadOrigin: string,
) {
  const path = url.pathname;
  const headers = new Headers(init.headers);
  const { uploads, operations, versions: built } = cloud.builder;
  if (url.origin === uploadOrigin) {
    const item = Object.values(uploads).find((u) => path === "/artifacts/" + u.artifactId);
    if (
      !item ||
      init.method !== "PUT" ||
      !(init.body instanceof Uint8Array) ||
      headers.get("content-type") !== "application/zip" ||
      headers.get("content-length") !== String(init.body.length) ||
      item.deadline < Date.now()
    )
      return fail();
    const hash = await sha256(init.body);
    if (item.digest && hash !== item.digest) return fail(409);
    item.digest = hash;
    return new Response(null, { status: 204 });
  }
  if (url.searchParams.get("api-version") !== versions.builder) return;
  const match = path.match(/^(.*\/providers\/Microsoft\.Web\/builderApps\/([a-z0-9-]+))(\/.*)?$/);
  if (!match) return;
  const [, id, name, suffix = ""] = match;
  const authPath = id + "/authConfigs/default";
  const method = init.method;
  const app = cloud.resources[id];
  const site = "https://" + name + ".test.builder.invalid";
  if (method === "PUT" && suffix === "") {
    if (app || headers.get("if-none-match") !== "*") return fail(412);
    const created = {
      ...data,
      id,
      etag: tag(),
      systemData: { createdAt: new Date().toISOString() },
      properties: {
        provisioningState: "Succeeded",
        runtime: { url: site, runState: "unknown" },
        versionConfiguration: { variables: [] },
      },
    };
    const auth = {
      id: authPath,
      etag: tag(),
      properties: { mode: "disabled", propagationPending: false, warnings: [] },
    };
    cloud.resources[id] = created;
    cloud.resources[authPath] = auth;
    return json(created, 201);
  }
  if (method === "GET" && !app && suffix.startsWith("/operationStatuses/")) {
    const operation = Object.values(operations).find(
      (o) => o.app === id && o.signature === "delete" && suffix === "/operationStatuses/" + o.id,
    );
    if (operation) return json({ status: "Succeeded", properties: operation.result });
  }
  if (!app) return fail(404);
  if (method === "DELETE" && !suffix) {
    if (headers.get("if-match") !== app.etag) return fail(412);
    const op = { id: crypto.randomUUID(), app: id, signature: "delete", result: { phase: "Completed" } };
    operations[op.id] = op;
    delete cloud.resources[id];
    delete cloud.resources[authPath];
    return pending(id + "/operationStatuses/", op);
  }
  const props = record(app.properties);
  const runtime = record(props.runtime);
  if (method === "GET") {
    if (!suffix || path === authPath) return json(cloud.resources[path]);
    if (/\/(?:identityOperationStatuses|operationStatuses)\/[\w-]+$/.test(suffix)) {
      const op = Object.values(operations).find((o) => o.app === id && suffix.endsWith("/" + o.id));
      return op ? json({ status: "Succeeded", properties: op.result }) : fail(404);
    }
    return fail(404);
  }
  if (method === "PUT" && path === authPath) {
    const auth = cloud.resources[path];
    if (headers.get("if-match") !== auth.etag) return fail(412);
    auth.etag = tag();
    auth.properties = {
      ...record(data.properties),
      propagationPending: false,
      desiredRevision: 1,
      appliedRevision: 1,
      warnings: [],
    };
    return json(auth);
  }
  if (method === "PATCH" && suffix === "") {
    if (headers.get("if-match") !== app.etag) return fail(412);
    app.etag = tag();
    if (data.identity) {
      const identity = record(data.identity);
      const key = Object.keys(record(identity.userAssignedIdentities))[0];
      const user = record(cloud.resources[key].properties);
      app.identity = {
        type: identity.type,
        userAssignedIdentities: { [key]: { clientId: user.clientId, principalId: user.principalId } },
      };
      props.identityUpdate = { phase: "saved" };
      const op = { app: id, id: crypto.randomUUID(), signature: "identity", result: { phase: "saved" } };
      operations[op.id] = op;
      return pending(id + "/identityOperationStatuses/", op);
    }
    const config = record(record(data.properties).versionConfiguration);
    props.versionConfiguration = {
      variables: rows(config.variables).map((v) => ({ name: v.name, targets: v.targets })),
    };
    return json(app);
  }
  if (method !== "POST" || typeof data.idempotencyKey !== "string") return fail();
  const key = data.idempotencyKey;
  if (suffix === "/beginSourceUpload") {
    if (typeof data.manifestYaml !== "string" || Object.keys(data).length !== 2) return fail();
    const entry = (uploads[key] ??= {
      app: id,
      artifactId: crypto.randomUUID(),
      manifest: data.manifestYaml,
      deadline: Date.now() + 900000,
    });
    if (entry.manifest !== data.manifestYaml || entry.app !== id) return fail(409);
    return json({
      artifactId: entry.artifactId,
      uploadUrl: uploadOrigin + "/artifacts/" + entry.artifactId,
      uploadDeadline: new Date(entry.deadline).toISOString(),
      uncommittedDeadline: new Date(entry.deadline + 900000).toISOString(),
      state: entry.digest ? "Uploaded" : "Pending",
    });
  }
  const signature = canonical({ suffix, data });
  const prior = operations[key];
  if (prior)
    return prior.signature === signature && prior.app === id
      ? pending(id + "/operationStatuses/", prior)
      : fail(409);
  const result: Data = {};
  if (suffix === "/deploy") {
    if (Object.keys(data).length !== 2 || runtime.runState === "stopped") return fail();
    let version = data.versionId;
    if (version) {
      if (typeof version !== "string" || built[version] !== id) return fail(409);
    } else {
      const entry = uploads[key];
      const source = record(data.source);
      if (
        source.kind !== "uploadedArtifact" ||
        !entry?.digest ||
        entry.app !== id ||
        source.artifactId !== entry.artifactId
      )
        return fail(409);
      const next = "v-" + crypto.randomUUID();
      built[next] = id;
      version = next;
    }
    result.appVersionId = runtime.activeAppVersionId = version;
    result.deploymentId = runtime.activeDeploymentId = "d-" + crypto.randomUUID();
    runtime.runState = runtime.desiredRunState = "running";
  } else if (suffix === "/stop" || suffix === "/start") {
    runtime.runState = runtime.desiredRunState = suffix === "/stop" ? "stopped" : "running";
  } else return fail();
  app.etag = tag();
  const op = (operations[key] = { id: crypto.randomUUID(), app: id, signature, result });
  return pending(id + "/operationStatuses/", op);
}

export const simulatedProbe: typeof fetch = async (input, init) => {
  const target = new URL(String(input));
  if (
    !target.hostname.endsWith(".test.builder.invalid") ||
    init?.credentials !== "omit" ||
    init.redirect !== "manual" ||
    new Headers(init.headers).has("authorization")
  )
    return fail(403);
  return fail(401);
};
