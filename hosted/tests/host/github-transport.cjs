// Preload *only* inside the disposable Functions worker. No fall-through to
// the network. Without this preload the worker has no client secret, so it
// cannot even begin a successful authorization. Never shipped in the bundle.
const { createHash } = require("node:crypto");
const { WORKSPACE_ORIGIN, GITHUB_APP_CLIENT_ID, SQL_WORKSPACE_TEST_VALUE } = process.env;
if (
  WORKSPACE_ORIGIN !== "https://workspace.example.org" ||
  GITHUB_APP_CLIENT_ID !== "Iv23SampleClient" ||
  !/^[a-zA-Z0-9_-]{43}$/.test(SQL_WORKSPACE_TEST_VALUE || "") ||
  process.env.GITHUB_APP_CLIENT_SECRET
)
  throw new Error("Unexpected worker settings");

const hash = (value) => createHash("sha256").update(value).digest("base64url");
const used = new Set();
async function exchange(url, options) {
  const form = options?.body;
  if (
    url !== "https://github.com/login/oauth/access_token" ||
    options.method !== "POST" ||
    options.redirect !== "error" ||
    options.cache !== "no-store" ||
    options.headers?.Accept !== "application/json" ||
    options.headers?.["Content-Type"] !== "application/x-www-form-urlencoded" ||
    !(form instanceof URLSearchParams) ||
    form.size !== 5 ||
    form.get("client_id") !== GITHUB_APP_CLIENT_ID ||
    form.get("client_secret") !== SQL_WORKSPACE_TEST_VALUE ||
    form.get("redirect_uri") !== WORKSPACE_ORIGIN + "/github.html"
  )
    throw new Error("Unexpected worker request");
  const code = form.get("code");
  const verifier = form.get("code_verifier");
  if (
    !/^[a-zA-Z0-9_-]{43}$/.test(verifier || "") ||
    code !== hash("loopback-code/" + hash(verifier)) ||
    used.has(code)
  )
    return Response.json({ error: "bad_verification_code" });
  used.add(code);
  return Response.json({
    token_type: "bearer",
    access_token: hash("loopback-grant/" + code),
    expires_in: 28800,
    refresh_token: "excluded-from-exchange",
    extra: "private-provider-data",
  });
}
Object.defineProperty(globalThis, "fetch", { value: exchange, writable: false, configurable: false });
process.env.GITHUB_APP_CLIENT_SECRET = SQL_WORKSPACE_TEST_VALUE;
