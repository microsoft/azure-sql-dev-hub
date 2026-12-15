import { canonical, sha256, type PublishPlan } from "../contracts/index.ts";
import { Arm, AzureError, ensure, record, type Data } from "./arm.ts";
import { type Assignment } from "./access.ts";
import { active, currentApp, enforceAuth, guard, origin, token, type Active } from "./builder.ts";
import { addresses } from "./inventory.ts";
import { admissionKey, type Published } from "./plan.ts";

type Bundle = { bytes: Uint8Array; manifest: string };
export interface Live extends Active {
  origin: string;
}

// Only replay calls for which Builder documents idempotency. A transport
// exception leaves the service outcome unknown. Never rotate the key on retry.
export async function repeat<T>(arm: Arm, call: () => Promise<T>) {
  for (let i = 0; ; i++) {
    try {
      return await call();
    } catch (e) {
      if (
        !(e instanceof AzureError) ||
        i >= 2 ||
        (!["network", "timeout", "rate"].includes(e.issue) && ![502, 503, 504].includes(e.status))
      )
        throw e;
      await arm.wait(e.retrySeconds || 2 ** i);
    }
  }
}

async function transfer(arm: Arm, plan: PublishPlan, bundle: Bundle) {
  const { builder } = addresses(plan);
  const idempotencyKey = admissionKey(plan.operationId);
  ensure(
    bundle.bytes.byteLength > 0 &&
      (await sha256(bundle.bytes)) === plan.archiveDigest &&
      new TextEncoder().encode(bundle.manifest).length <= 1048576,
    "changed",
  );
  let prior: string | undefined;
  return repeat(arm, async () => {
    const { data } = await arm.request("POST", builder + "/beginSourceUpload", "builder", {
      idempotencyKey,
      manifestYaml: bundle.manifest,
    });
    const artifactId = token(data.artifactId);
    ensure(!prior || prior === artifactId, "admission");
    prior = artifactId;
    ensure(
      typeof data.uploadDeadline === "string" && typeof data.uncommittedDeadline === "string",
      "admission",
    );
    const deadline = Date.parse(data.uncommittedDeadline);
    ensure(deadline > Date.now(), "admission");
    if (data.state !== "Uploaded" && data.state !== "Committed") {
      ensure(Date.parse(data.uploadDeadline) > Date.now(), "admission");
      await arm.upload(data.uploadUrl, bundle.bytes);
    }
    ensure(deadline > Date.now(), "admission");
    return { source: { kind: "uploadedArtifact", artifactId } };
  });
}

export async function deliver(
  arm: Arm,
  binding: Assignment,
  appCreated: string,
  site: string,
  expectedTag: string,
  bundle: Bundle,
  authorize: () => Promise<void>,
  previous?: Published,
  rollback?: Published,
) {
  const { plan, policy } = binding;
  const { builder } = addresses(plan);
  const idempotencyKey = admissionKey(plan.operationId);
  ensure((plan.mode === "rollback") === !!rollback, "history");
  if (rollback)
    ensure(
      previous?.receipt.previousAppVersionId === rollback.receipt.activeAppVersionId &&
        previous.receipt.previousDeploymentId === rollback.receipt.activeDeploymentId &&
        rollback.evidence.appCreated === appCreated &&
        rollback.evidence.origin === site &&
        rollback.evidence.archiveDigest === plan.archiveDigest,
      "history",
    );
  const request = rollback
    ? { versionId: token(rollback.receipt.activeAppVersionId) }
    : await transfer(arm, plan, bundle);
  // The artifact may have taken minutes to upload. Re-evaluate the policy,
  // review, source and identity before allowing activation.
  await authorize();
  const app = await currentApp(arm, binding);
  ensure(app.created === appCreated, "ownership");
  ensure(app.resource.etag === expectedTag, "changed");
  guard(app, previous?.receipt);
  await enforceAuth(arm, binding);
  const initial = await repeat(arm, () =>
    arm.request("POST", builder + "/deploy", "builder", { idempotencyKey, ...request }),
  );
  ensure(initial.response.status === 202, "activation");
  const deploymentId = token(initial.data.deploymentId);
  ensure(deploymentId !== previous?.receipt.activeDeploymentId, "activation");
  const result = await arm.poll(initial, builder + "/operationStatuses/", "builder");
  const detail = result.properties ? record(result.properties) : {};
  if (detail.deploymentId) ensure(detail.deploymentId === deploymentId, "activation");
  const after = await currentApp(arm, binding);
  ensure(after.created === appCreated, "ownership");
  const serving = active(after);
  ensure(serving.activeDeploymentId === deploymentId, "activation");
  for (const expected of [
    rollback?.receipt.activeAppVersionId,
    initial.data.appVersionId,
    detail.appVersionId,
  ]) {
    if (expected != null) ensure(serving.activeAppVersionId === token(expected), "activation");
  }
  guard(after, serving);
  ensure(origin(after.runtime.url, policy) === site, "activation");
  return { ...serving, origin: site };
}

export async function running(
  arm: Arm,
  binding: Assignment,
  expected: Active,
  action: "start" | "stop",
  key: string,
) {
  const { builder } = addresses(binding.plan);
  const snapshot = await currentApp(arm, binding);
  ensure(
    canonical(active(snapshot)) ===
      canonical({
        activeAppVersionId: expected.activeAppVersionId,
        activeDeploymentId: expected.activeDeploymentId,
      }),
    "changed",
  );
  const desired = action === "stop" ? "stopped" : "running";
  if (snapshot.runtime.runState === desired && snapshot.runtime.desiredRunState === desired) return;
  if (action === "start") await enforceAuth(arm, binding);
  const reply = await repeat(arm, () =>
    arm.request("POST", builder + "/" + action, "builder", { idempotencyKey: key }),
  );
  ensure(reply.response.status === 202, "operation");
  await arm.poll(reply, builder + "/operationStatuses/", "builder");
  const next = await currentApp(arm, binding);
  ensure(
    next.created === snapshot.created &&
      next.runtime.desiredRunState === desired &&
      next.runtime.runState === desired &&
      canonical(active(next)) === canonical(active(snapshot)),
    "activation",
  );
}

export async function verifyDenial(arm: Arm, binding: Assignment, live: Live, send: typeof fetch) {
  const site = origin(live.origin, binding.policy);
  await enforceAuth(arm, binding);
  // No Azure/GitHub credentials, cookies, referrer, redirect following or
  // response-body logging. A stopped site's 403 is not sign-in evidence.
  let status = 0;
  for (let i = 0; i < 4; i++) {
    try {
      const probe = await send(site + "/api/tasks?$first=1", {
        method: "GET",
        credentials: "omit",
        headers: { Accept: "application/json" },
        referrerPolicy: "no-referrer",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      status = probe.status;
      await probe.body?.cancel().catch(() => {});
      if (status === 401) return;
      if (![502, 503, 504].includes(status)) break;
    } catch {
      status = 0;
    }
    if (i < 3) await arm.wait(2 ** i);
  }
  if (status >= 200 && status < 300) {
    try {
      await running(arm, binding, live, "stop", crypto.randomUUID());
    } catch {
      throw new AzureError("cleanup");
    }
    throw new AzureError("anonymous");
  }
  throw new AzureError("probe");
}
