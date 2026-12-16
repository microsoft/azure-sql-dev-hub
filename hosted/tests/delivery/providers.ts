import assert from "node:assert/strict";
import { audience } from "../../packages/azure/policy.ts";
import { management } from "../../packages/azure/arm.ts";
import { simulatedProbe } from "../../packages/rehearsal/builder.ts";
import { uploadOrigin } from "../../packages/rehearsal/azure.ts";
import { job, type Session } from "./jobs.ts";

const armToken = "fictional-azure-management-only";
export const sqlToken = "fictional-database-access-only";
const packed = (input: object) => Buffer.from(JSON.stringify(input)).toString("base64url");

// Only process in-memory replies. A new provider path must fail this test
// explicitly, including any unexpected credential destination.
export function providers(session: Session, runner: ReturnType<typeof job>) {
  const { plan, grant, azure } = session;
  const scopes: string[] = [];
  const writes: string[] = [];
  const assertions = new Set<string>();
  let probes = 0;
  let zip: Uint8Array | undefined;
  const unexpected: string[] = [];
  const reply: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    const authorization = headers.get("authorization");
    assert.equal(init.credentials, "omit");
    if (url.hostname.endsWith(".test.builder.invalid")) {
      assert.equal(authorization, null);
      probes++;
      return simulatedProbe(input, init);
    }
    assert.equal(init.redirect, "error");
    if (url.hostname === "pipelines.actions.githubusercontent.com") {
      const expected = new URL(runner.url);
      expected.searchParams.set("audience", audience);
      assert.equal(url.href, expected.href);
      assert.equal(authorization, "Bearer " + runner.token);
      const value = packed({ alg: "RS256" }) + "." + packed(runner.payload()) + ".fictional";
      assertions.add(value);
      return Response.json({ value });
    }
    if (url.href === "https://login.microsoftonline.com/" + plan.tenant + "/oauth2/v2.0/token") {
      assert.equal(authorization, null);
      assert.equal(init.method, "POST");
      assert.ok(init.body instanceof URLSearchParams);
      assert.equal(init.body.get("client_id"), grant.access.clientId);
      assert.ok(assertions.delete(init.body.get("client_assertion")!));
      const scope = init.body.get("scope");
      assert.ok(scope === management + "/.default" || scope === "https://database.windows.net/.default");
      scopes.push(scope);
      return Response.json({
        access_token: scope.startsWith(management) ? armToken : sqlToken,
        token_type: "Bearer",
        expires_in: 3600,
      });
    }
    assert.ok([management, uploadOrigin].includes(url.origin));
    assert.equal(authorization, "Bearer " + armToken);
    if (init.method !== "GET") writes.push(url.origin === uploadOrigin ? "upload" : "arm");
    if (url.origin === uploadOrigin) {
      assert.ok(!zip && init.method === "PUT" && init.body instanceof Uint8Array);
      zip = Uint8Array.from(init.body);
    }
    headers.set("authorization", "Bearer demo-azure");
    return azure.send(input, { ...init, headers });
  };
  session.services.request = async (input, init) => {
    try {
      return await reply(input, init);
    } catch (error) {
      unexpected.push(
        error instanceof assert.AssertionError
          ? "unexpected provider shape at " +
              error.stack
                ?.split("\n")
                .find((line) => line.includes("providers.ts:"))
                ?.trim()
          : "unexpected request",
      );
      throw Error("Unexpected provider call");
    }
  };
  return {
    scopes,
    writes,
    unexpected,
    archive() {
      assert.ok(zip);
      return zip;
    },
    verify() {
      assert.deepEqual(unexpected, []);
      assert.deepEqual(scopes, [management + "/.default", "https://database.windows.net/.default"]);
      assert.equal(assertions.size, 0);
      assert.equal(writes.filter((value) => value === "upload").length, 1);
      assert.ok(probes > 0);
      assert.deepEqual(
        Object.values(azure.cloud.builder.uploads).map((item) => item.digest),
        [plan.archiveDigest],
      );
    },
  };
}
