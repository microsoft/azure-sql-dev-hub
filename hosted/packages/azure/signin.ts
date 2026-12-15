import type { AuthenticationResult, Configuration, PopupRequest } from "@azure/msal-browser";
import { Arm, AzureError, ensure, equalId, record, uuid } from "./arm.ts";
import type { Member } from "./inventory.ts";

export const scope = "https://management.core.windows.net//user_impersonation";
const consumers = "9188040d-6c67-4c5b-b112-36a304b66dad";
export interface AzureSession {
  arm: Arm;
  member: Member;
  expiresAt: number;
  simulation: boolean;
}
export function application(client: string, tenant: string, workspace: string): Configuration {
  const origin = new URL(workspace);
  ensure(
    origin.origin === workspace && (origin.protocol === "https:" || origin.hostname === "127.0.0.1"),
    "binding",
  );
  ensure(uuid(tenant) !== consumers, "account");
  return {
    auth: {
      clientId: uuid(client),
      authority: "https://login.microsoftonline.com/" + uuid(tenant),
      redirectUri: workspace + "/azure.html",
    },
    cache: { cacheLocation: "memoryStorage" },
    system: {
      loggerOptions: { piiLoggingEnabled: false, loggerCallback: () => {} },
      popupBridgeTimeout: 120000,
    },
  };
}
export type AuthResult = Pick<
  AuthenticationResult,
  "accessToken" | "expiresOn" | "account" | "tenantId" | "idTokenClaims"
>;
export function readMember(result: AuthResult, client: string, tenant: string): Member {
  const { account } = result;
  const claims = record(result.idTokenClaims, "account");
  const directory = uuid(tenant);
  ensure(
    account &&
      claims &&
      (claims.acct === 0 || claims.acct === "0") &&
      claims.idp !== "live.com" &&
      directory !== consumers &&
      equalId(claims.tid, directory) &&
      equalId(account.tenantId, directory) &&
      equalId(result.tenantId, directory) &&
      equalId(claims.aud, uuid(client)) &&
      claims.iss === "https://login.microsoftonline.com/" + directory + "/v2.0",
    "account",
  );
  const owner = uuid(claims.oid);
  ensure(
    equalId(account.localAccountId, owner) && equalId(account.homeAccountId, owner + "." + directory),
    "account",
  );
  return { tenant: directory, owner };
}
interface Interactive {
  acquireTokenPopup: (input: PopupRequest) => Promise<AuthResult>;
  clearCache: () => Promise<void>;
}
export async function signIn(
  provider: Interactive,
  client: string,
  tenant: string,
  signal: AbortSignal,
): Promise<AzureSession> {
  try {
    ensure(!signal.aborted, "cancel");
    const result = await provider.acquireTokenPopup({ scopes: [scope], prompt: "select_account" });
    ensure(!signal.aborted, "cancel");
    const member = readMember(result, client, tenant);
    const token = result.accessToken;
    const expiresAt = Math.min(result.expiresOn?.getTime() || 0, Date.now() + 30 * 60 * 1000);
    ensure(token && expiresAt > Date.now() + 60000, "expired");
    // The ARM token is opaque. Do not keep MSAL's accounts, ID tokens or
    // refresh credentials after this one interactive acquisition.
    const arm = new Arm(async () => ({ token, expiresAt }));
    return { arm, member, expiresAt, simulation: false };
  } catch (e) {
    if (e instanceof AzureError) throw e;
    const code = e && typeof e === "object" && "errorCode" in e ? e.errorCode : undefined;
    if (code === "user_cancelled") throw new AzureError("cancel");
    if (code === "popup_window_error" || code === "empty_window_error") throw new AzureError("popup");
    if (code === "access_denied" || code === "consent_required" || code === "interaction_required")
      throw new AzureError("denied");
    throw new AzureError("account");
  } finally {
    await provider.clearCache().catch(() => {});
  }
}
export async function prepare(client: string, tenant: string, workspace: string) {
  const settings = application(client, tenant, workspace);
  const { PublicClientApplication } = await import("@azure/msal-browser");
  const provider = new PublicClientApplication(settings);
  await provider.initialize();
  return (signal: AbortSignal) => signIn(provider, client, tenant, signal);
}
