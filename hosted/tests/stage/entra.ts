import { createHash, randomBytes } from "node:crypto";
import { type Route } from "@playwright/test";
import { azureSimulation, demoAccount } from "../../packages/rehearsal/azure.ts";
import { addresses, type Target } from "../../packages/azure/inventory.ts";
import { scope } from "../../packages/azure/signin.ts";
import { management } from "../../packages/azure/arm.ts";
const { tenant, owner } = demoAccount;
const client = "81025991-1111-4a01-8b01-111111111111";
const authority = "https://login.microsoftonline.com";
const directory = authority + "/" + tenant;
const json = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const clientInfo = json({ uid: owner, utid: tenant });

// Network boundary for the actual MSAL bundle. Only synthetic codes and
// credentials. The browser must use PKCE and the dedicated redirect page.
export interface Delivery {
  azure: ReturnType<typeof azureSimulation>;
  target: Target;
}
function accessChange(target: Target, path: string, method: string) {
  const { rg, deploy, federation } = addresses(target);
  if (method === "PUT" && (path === rg || path === deploy)) return true;
  const roles = rg + "/providers/Microsoft.Authorization/roleAssignments/";
  return (
    (method === "PUT" || method === "DELETE") &&
    (path === federation || (path.startsWith(roles) && /^[a-f0-9-]{36}$/.test(path.slice(roles.length))))
  );
}
export function entra(web: string, failures: string[], delivery?: Delivery) {
  const azure = delivery?.azure ?? azureSimulation();
  const state = { requests: 0, exchanges: 0, writes: 0, guest: false };
  const code = randomBytes(28).toString("base64url");
  const token = randomBytes(31).toString("base64url");
  const refresh = randomBytes(40).toString("base64url");
  let nonce = "",
    challenge = "";
  async function respond(route: Route) {
    const request = route.request(),
      url = new URL(request.url()),
      headers = await request.allHeaders();
    const reject = (reason: string) => {
      failures.push(reason);
      return route.abort();
    };
    const cors = {
      "Access-Control-Allow-Origin": web,
      "Access-Control-Allow-Methods": delivery ? "GET, POST, PUT, DELETE, OPTIONS" : "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers":
        headers["access-control-request-headers"] || "Content-Type,Authorization,x-ms-client-request-id",
      "Access-Control-Allow-Credentials": "true",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (url.origin === management) {
      if (headers.authorization !== "Bearer " + token || headers.cookie || headers.referer)
        return reject("unexpected ARM credentials");
      if (
        request.method() !== "GET" &&
        !(request.method() === "POST" && url.pathname.endsWith("/checkNameAvailability"))
      ) {
        state.writes++;
        if (!delivery || !accessChange(delivery.target, url.pathname, request.method()))
          return reject("unexpected ARM write");
      }
      state.requests++;
      const result = await azure.send(url.href, {
        method: request.method(),
        body: request.postData(),
        headers: { ...headers, authorization: "Bearer demo-azure" },
        credentials: "omit",
        redirect: "error",
      });
      return route.fulfill({
        status: result.status,
        headers: cors,
        body: await result.text(),
        contentType: "application/json",
      });
    }
    if (url.origin !== authority || headers.authorization) return reject("unexpected identity origin");
    const reply = (payload: object) => route.fulfill({ headers: cors, json: payload });
    if (url.pathname.endsWith("/.well-known/openid-configuration"))
      return reply({
        authorization_endpoint: directory + "/oauth2/v2.0/authorize",
        token_endpoint: directory + "/oauth2/v2.0/token",
        issuer: directory + "/v2.0",
        end_session_endpoint: directory + "/oauth2/v2.0/logout",
        jwks_uri: directory + "/discovery/v2.0/keys",
        response_modes_supported: ["fragment"],
      });
    if (url.pathname.endsWith("/discovery/instance"))
      return reply({
        tenant_discovery_endpoint: directory + "/v2.0/.well-known/openid-configuration",
        metadata: [
          {
            preferred_network: url.hostname,
            preferred_cache: "login.windows.net",
            aliases: [url.hostname, "login.windows.net"],
          },
        ],
      });
    const p = url.searchParams;
    if (url.pathname === "/" + tenant + "/oauth2/v2.0/authorize") {
      nonce = p.get("nonce") || "";
      challenge = p.get("code_challenge") || "";
      if (
        !nonce ||
        !challenge ||
        p.get("code_challenge_method") !== "S256" ||
        p.get("client_id") !== client ||
        p.get("redirect_uri") !== web + "/azure.html" ||
        p.get("response_mode") !== "fragment" ||
        !p.get("scope")?.split(" ").includes(scope)
      )
        return reject("Entra request");
      const to =
        web +
        "/azure.html#" +
        new URLSearchParams({ code, state: p.get("state") || "", client_info: clientInfo });
      return route.fulfill({
        contentType: "text/html",
        body: "<script>location.replace(" + JSON.stringify(to) + ")</script>",
      });
    }
    if (url.pathname === "/" + tenant + "/oauth2/v2.0/token") {
      const body = new URLSearchParams(request.postData() || "");
      if (
        body.has("client_secret") ||
        body.get("client_id") !== client ||
        body.get("redirect_uri") !== web + "/azure.html" ||
        body.get("code") !== code ||
        createHash("sha256")
          .update(body.get("code_verifier") || "")
          .digest("base64url") !== challenge
      )
        return reject("Entra exchange");
      state.exchanges++;
      const now = Math.floor(Date.now() / 1000);
      const id = [
        json({ typ: "JWT", alg: "RS256" }),
        json({
          tid: tenant,
          oid: owner,
          sub: owner,
          acct: state.guest ? 1 : 0,
          iss: directory + "/v2.0",
          aud: client,
          nonce,
          iat: now,
          nbf: now - 60,
          exp: now + 3600,
          preferred_username: "owner@example.invalid",
          ver: "2.0",
        }),
        "synthetic",
      ].join(".");
      return reply({
        id_token: id,
        client_info: clientInfo,
        access_token: token,
        refresh_token: refresh,
        token_type: "Bearer",
        scope,
        expires_in: 3600,
        ext_expires_in: 3600,
      });
    }
    return reject("unknown Entra path");
  }
  return {
    state,
    respond,
    handles: (url: URL) => [management, authority].includes(url.origin),
    privateValues: [code, token, refresh, "owner@example.invalid", owner],
  };
}
