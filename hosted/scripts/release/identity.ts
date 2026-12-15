// Node-only trusted job adapter. Never called by a project installer or the
// browser. Token exchange is pinned to the public GitHub and Entra endpoints.
import { type Assignment, confirmAccess } from "../../packages/azure/access.ts";
import { Arm, AzureError, ensure, record, uuid, type Data, type Grant } from "../../packages/azure/arm.ts";
import { audience, environment, issuer, subject, workflowPath } from "../../packages/azure/policy.ts";
import { operatorOf } from "../../packages/github/api.ts";
import { callerPath } from "../../packages/azure/workflow.ts";

export interface JobIdentity {
  url: string;
  token: string;
  attempt: string;
}

export function validateClaims(raw: Data, binding: Assignment, attempt: string) {
  const { plan, repo, runId } = binding;
  const name = repo.owner.login + "/" + repo.name;
  const ref = "refs/heads/" + repo.branch;
  const expected: Data = {
    iss: issuer,
    aud: audience,
    sub: subject(repo, plan.workflow, runId, plan.sha),
    environment,
    actor: operatorOf(repo).login,
    actor_id: operatorOf(repo).id,
    repository: name,
    repository_id: repo.id,
    repository_visibility: "private",
    repository_owner_id: repo.owner.id,
    ref,
    ref_type: "branch",
    sha: plan.sha,
    workflow_ref: name + "/" + callerPath + "@" + ref,
    workflow_sha: plan.sha,
    job_workflow_ref: workflowPath + "@" + plan.workflow,
    job_workflow_sha: plan.workflow,
    runner_environment: "github-hosted",
    event_name: "workflow_dispatch",
    run_id: runId,
    run_attempt: attempt,
  };
  const now = Math.floor(Date.now() / 1000);
  ensure(
    Object.entries(expected).every(([name, value]) => value === raw[name]) &&
      typeof raw.exp === "number" &&
      raw.exp > now + 15 &&
      raw.exp <= now + 900 &&
      typeof raw.nbf === "number" &&
      raw.nbf <= now + 30 &&
      typeof raw.iat === "number" &&
      raw.iat <= now + 30 &&
      raw.iat > now - 600 &&
      attempt === "1",
    "binding",
  );
}

async function json(send: typeof fetch, url: URL, options: RequestInit) {
  try {
    const response = await send(url.href, {
      ...options,
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    ensure(response.ok && response.body, "denied");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let raw = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (raw.length + value.byteLength > 65536) {
        await reader.cancel();
        throw new AzureError("invalid");
      }
      raw += decoder.decode(value, { stream: true });
    }
    return record(JSON.parse(raw + decoder.decode()));
  } catch (e) {
    if (e instanceof AzureError) throw e;
    throw new AzureError("network");
  }
}

async function assertion(job: JobIdentity, binding: Assignment, send: typeof fetch) {
  const url = new URL(job.url);
  ensure(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      url.hostname.endsWith(".actions.githubusercontent.com") &&
      !url.searchParams.has("audience") &&
      job.token,
    "binding",
  );
  url.searchParams.set("audience", audience);
  const response = await json(send, url, { headers: { Authorization: "Bearer " + job.token } });
  const token = response.value;
  ensure(typeof token === "string" && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token), "binding");
  try {
    // The claims check constrains this job. Entra authenticates GitHub's
    // signature and enforces the exact issuer, audience and federated subject.
    const parts = token.split(".");
    ensure(
      record(JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"))).alg === "RS256",
      "binding",
    );
    validateClaims(
      record(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"))),
      binding,
      job.attempt,
    );
    return token;
  } catch {
    throw new AzureError("binding");
  }
}
export type Resource = "arm" | "sql";
export function credentials(job: JobIdentity, binding: Assignment, send: typeof fetch = fetch) {
  const exchange = new URL(
    "https://login.microsoftonline.com/" + uuid(binding.plan.tenant) + "/oauth2/v2.0/token",
  );
  const grants = new Map<Resource, Grant>();
  return async (resource: Resource, renew = false) => {
    const cached = grants.get(resource);
    if (!renew && cached && cached.expiresAt > Date.now() + 120000) return cached;
    const credential = await assertion(job, binding, send);
    const now = Date.now();
    const scope =
      resource === "arm" ? "https://management.azure.com/.default" : "https://database.windows.net/.default";
    const response = await json(send, exchange, {
      method: "POST",
      body: new URLSearchParams({
        client_id: uuid(binding.access.clientId),
        scope,
        grant_type: "client_credentials",
        client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        client_assertion: credential,
      }),
    });
    ensure(
      typeof response.access_token === "string" &&
        response.access_token.length > 20 &&
        response.token_type === "Bearer" &&
        typeof response.expires_in === "number" &&
        response.expires_in > 120,
      "expired",
    );
    const grant = {
      token: response.access_token,
      expiresAt: now + 1000 * Math.min(response.expires_in, 3600),
    };
    grants.set(resource, grant);
    return grant;
  };
}

export async function awaitAccess(arm: Arm, grant: Assignment, renew: () => Promise<Grant>) {
  for (let attempt = 0; attempt < 9; attempt++) {
    try {
      if (attempt > 0) await renew();
      await confirmAccess(arm, grant);
      return;
    } catch (e) {
      if (
        !(e instanceof AzureError) ||
        !["missing", "denied", "pending", "expired"].includes(e.issue) ||
        attempt === 8
      )
        throw e;
      await arm.wait(Math.min(5 * 2 ** attempt, 30));
    }
  }
}
