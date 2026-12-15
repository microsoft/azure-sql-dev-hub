import { test } from "node:test";
import assert from "node:assert/strict";
import { application, readMember, scope, signIn, type AuthResult } from "../packages/azure/signin.ts";
import { demoAccount } from "../packages/rehearsal/azure.ts";
import { issue } from "./azure-fixture.ts";
const client = crypto.randomUUID();
const { tenant, owner } = demoAccount;
const workspace = "https://studio.example.org";
const result: AuthResult = {
  tenantId: tenant,
  accessToken: "synthetic-opaque",
  expiresOn: new Date(Date.now() + 4e6),
  account: {
    tenantId: tenant,
    localAccountId: owner,
    homeAccountId: owner + "." + tenant,
    environment: "login.microsoftonline.com",
    username: "member@example.invalid",
  },
  idTokenClaims: {
    acct: 0,
    oid: owner,
    tid: tenant,
    aud: client,
    iss: "https://login.microsoftonline.com/" + tenant + "/v2.0",
  },
};
test("single-tenant MSAL uses a separate bridge, memory only, one opaque ARM token and no delegated SQL grant", async () => {
  const config = application(client, tenant, workspace);
  assert.equal(config.cache?.cacheLocation, "memoryStorage");
  assert.equal(config.auth.redirectUri, workspace + "/azure.html");
  assert.equal(config.auth.authority, "https://login.microsoftonline.com/" + tenant);
  let cleared = false;
  let scopes: string[] = [];
  const session = await signIn(
    {
      acquireTokenPopup: async (request) => {
        scopes = request.scopes;
        return result;
      },
      clearCache: async () => {
        cleared = true;
      },
    },
    client,
    tenant,
    new AbortController().signal,
  );
  assert.ok(cleared);
  assert.deepEqual(scopes, [scope]);
  assert.equal(scope, "https://management.core.windows.net//user_impersonation");
  assert.equal(session.simulation, false);
  assert.deepEqual(session.member, { tenant, owner });
  assert.ok(session.expiresAt <= Date.now() + 1800000);
  assert.ok(!JSON.stringify(session).includes(result.accessToken));
  session.arm.close();
  await assert.rejects(session.arm.get("/subscriptions", "subscriptions"), issue("expired"));
});

test("block guest, consumer, incomplete or wrong home, directory and audience results before discovery", () => {
  for (const claims of [
    { acct: "1" },
    { acct: 1 },
    { acct: null },
    { acct: undefined },
    { idp: "live.com" },
    { tid: owner },
    { oid: tenant },
    { aud: owner },
    { iss: "https://example.org/" },
  ]) {
    assert.throws(
      () => readMember({ ...result, idTokenClaims: { ...result.idTokenClaims, ...claims } }, client, tenant),
      issue("account"),
    );
  }
  for (const account of [{ homeAccountId: "foreign" }, { localAccountId: tenant }, { tenantId: client }]) {
    assert.throws(
      () => readMember({ ...result, account: { ...result.account!, ...account } }, client, tenant),
      issue("account"),
    );
  }
  assert.throws(
    () => application(client, "9188040d-6c67-4c5b-b112-36a304b66dad", workspace),
    issue("account"),
  );
  assert.throws(() => application(client, "common", workspace));
  assert.throws(() => application(client, tenant, "https://studio.example.org/bad"));
});

test("cancel, rejection and short lifetime never disclose provider text or retain a credential", async () => {
  let cleared = 0;
  for (const [errorCode, expected] of [
    ["user_cancelled", "cancel"],
    ["popup_window_error", "popup"],
    ["access_denied", "denied"],
    ["consent_required", "denied"],
    ["invalid", "account"],
  ] as const) {
    await assert.rejects(
      signIn(
        {
          acquireTokenPopup: async () => {
            throw { errorCode, message: "private user" };
          },
          clearCache: async () => {
            cleared++;
          },
        },
        client,
        tenant,
        new AbortController().signal,
      ),
      (e) => issue(expected)(e) && !JSON.stringify(e).includes("private user"),
    );
  }
  await assert.rejects(
    signIn(
      {
        acquireTokenPopup: async () => ({ ...result, expiresOn: null }),
        clearCache: async () => {
          cleared++;
        },
      },
      client,
      tenant,
      new AbortController().signal,
    ),
    issue("expired"),
  );
  assert.equal(cleared, 6);
});
