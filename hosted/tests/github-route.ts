import type { Route } from "@playwright/test";
import { simulatedGrant } from "../packages/rehearsal/github.ts";
import { apiVersion } from "../packages/github/api.ts";

// Rehearse only the documented REST boundary. Production code sees its
// temporary grant. Only this test adapter maps it to simulated storage.
export async function gitHubRoute(
  route: Route,
  web: string,
  token: string,
  send: typeof fetch,
  reject: (reason: string) => Promise<void>,
) {
  const r = route.request();
  const headers = await r.allHeaders();
  const cors = {
    "Access-Control-Allow-Origin": web,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-GitHub-Api-Version",
  };
  if (
    new URL(r.url()).origin !== "https://api.github.com" ||
    !token ||
    r.url().includes(token) ||
    headers.cookie ||
    headers.referer
  )
    return reject("API destination");
  if (r.method() === "OPTIONS") {
    if (headers.authorization) return reject("preflight authorization");
    return route.fulfill({ status: 204, headers: cors });
  }
  if (headers.authorization !== "Bearer " + token || headers["x-github-api-version"] !== apiVersion)
    return reject("API headers");
  const result = await send(r.url(), {
    method: r.method(),
    headers: { ...headers, authorization: "Bearer " + simulatedGrant().token },
    credentials: "omit",
    redirect: "error",
    body: r.postData(),
  });
  return route.fulfill({
    status: result.status,
    body: await result.text(),
    headers: cors,
    contentType: "application/json",
  });
}
