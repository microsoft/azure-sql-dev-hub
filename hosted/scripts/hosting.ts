import type { Deployment } from "../apps/config.ts";

export function origin(value: string) {
  const u = new URL(value);
  if (
    u.origin !== value ||
    (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "127.0.0.1"))
  ) {
    throw new Error("Use an HTTPS origin or a loopback development port");
  }
  return u.origin;
}

export function settings(hash: string, env = process.env): Deployment {
  const workspace = origin(env.WORKSPACE_ORIGIN || "http://127.0.0.1:4173");
  const preview = origin(env.PREVIEW_ORIGIN || "http://127.0.0.1:4174");
  const local = workspace.startsWith("http://127.0.0.1:");
  const hub = env.HUB_URL || (local ? "http://127.0.0.1:4175/" : "https://microsoft.github.io/azure-sql-dev-hub/");
  const url = new URL(hub);
  origin(url.origin);
  if (
    !hub.endsWith("/") ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    new Set([workspace, preview, url.origin]).size !== 3 ||
    local !== preview.startsWith("http://127.0.0.1:")
  ) {
    throw new Error("Use three distinct hosts and a Hub base URL ending in /");
  }
  const build = env.BUILD_VERSION || "local";
  if (!/^[a-zA-Z0-9._-]{1,48}$/.test(build)) throw new Error("Invalid build version");
  return {
    workspace,
    preview,
    hub,
    starterHash: hash,
    build,
    simulation: local && env.SIMULATE_PROVIDERS !== "off",
    githubClientId: env.GITHUB_APP_CLIENT_ID || "",
    githubInstall: env.GITHUB_APP_SLUG || "",
    copilotTasks: env.ENABLE_COPILOT_TASKS === "true",
    azureClientId: env.AZURE_SPA_CLIENT_ID || "",
    azureTenant: env.AZURE_TENANT || "",
    diagnostics: env.ENABLE_METRICS === "true",
  };
}

export function headers(config: Deployment, preview: boolean) {
  const common = {
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()",
    "Cache-Control": "no-store",
  };
  if (preview)
    return {
      ...common,
      "Access-Control-Allow-Origin": "*",
      "Content-Security-Policy": [
        "default-src 'none'",
        "script-src " + config.preview + " blob:",
        "style-src 'unsafe-inline'",
        "font-src data:",
        "img-src data: blob:",
        "connect-src 'none'",
        "worker-src 'none'",
        "frame-ancestors " + config.workspace,
        "form-action 'none'",
        "base-uri 'none'",
      ].join("; "),
    };
  return {
    ...common,
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": [
      "default-src 'none'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob:",
      "connect-src 'self' https://api.github.com https://management.azure.com https://login.microsoftonline.com",
      "frame-src " + config.preview + " 'self' https://login.microsoftonline.com",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "base-uri 'none'",
    ].join("; "),
  };
}
