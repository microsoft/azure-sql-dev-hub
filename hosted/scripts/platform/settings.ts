import { readFileSync, lstatSync } from "node:fs";
import { isIP } from "node:net";
import { settings } from "../hosting.ts";
import { pauses } from "../../packages/checks/controls.ts";

const publicKeys = new Set([
  "WORKSPACE_ORIGIN",
  "PREVIEW_ORIGIN",
  "HUB_URL",
  "BUILD_VERSION",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_SLUG",
  "AZURE_SPA_CLIENT_ID",
  "AZURE_TENANT",
  "ENABLE_COPILOT_TASKS",
  "ENABLE_METRICS",
  "PAUSED_OPERATIONS",
]);

function check(test: unknown): asserts test {
  if (!test) throw new Error("Check the public site settings. Never include secrets.");
}

function publicHost(value: string) {
  const url = new URL(value);
  check(url.protocol === "https:" && !url.port && !url.username && !url.password && !url.search && !url.hash);
  const host = url.hostname;
  check(
    !isIP(host) &&
      host.length <= 253 &&
      host.includes(".") &&
      !host.endsWith(".localhost") &&
      !host.endsWith(".local"),
  );
  check(host.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)));
  return host;
}

// Release packaging has stricter inputs than loopback builds. Read only the
// selected, public JSON. A user's shell, .env or local.settings.json must
// never be promoted into client code or the public deployment inventory.
export function publicSettings(value: unknown, hash: string) {
  check(!!value && typeof value === "object" && !Array.isArray(value));
  for (const [key, input] of Object.entries(value)) {
    check(
      publicKeys.has(key) &&
        typeof input === "string" &&
        input.length <= 512 &&
        !/[\u0000-\u001f\u007f]/.test(input),
    );
    if (key.startsWith("ENABLE_")) check(input === "true" || input === "false");
    check(!/(?:gh[pousr]_|github_pat_|-----BEGIN|Bearer |password=|secret=|[?&]sig=)/i.test(input));
  }
  const env = Object.assign(Object.create(null), value) as Record<string, string>;
  check(env.WORKSPACE_ORIGIN && env.PREVIEW_ORIGIN && env.HUB_URL && env.BUILD_VERSION);
  check(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/.test(env.BUILD_VERSION) && env.BUILD_VERSION !== "local");
  const result = settings(hash, env);
  const hosts = [result.workspace, result.preview, result.hub].map(publicHost);
  check(!result.simulation && new Set(hosts).size === 3);
  check(!hosts[0].endsWith("." + hosts[1]) && !hosts[1].endsWith("." + hosts[0]));
  const hub = new URL(result.hub);
  check(result.hub === hub.origin + hub.pathname && /^\/(?:[A-Za-z0-9._-]+\/)*$/.test(hub.pathname));
  if (result.githubClientId || result.githubInstall || result.copilotTasks) {
    check(
      /^[a-zA-Z0-9_.-]{10,80}$/.test(result.githubClientId) &&
        !/^(?:[a-f0-9]{40,}|[0-9]+)$/i.test(result.githubClientId) &&
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(result.githubInstall) &&
        result.githubInstall.length <= 100,
    );
  }
  if (result.azureClientId || result.azureTenant) {
    const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    check(result.githubClientId && guid.test(result.azureClientId) && guid.test(result.azureTenant));
    const ids = [result.azureTenant.toLowerCase(), result.azureClientId.toLowerCase()];
    check(new Set(ids).size === 2 && !ids.includes("00000000-0000-0000-0000-000000000000"));
    check(ids[0] !== "9188040d-6c67-4c5b-b112-36a304b66dad");
  }
  const paused = pauses(env.PAUSED_OPERATIONS).join(",");
  const api = {
    WORKSPACE_ORIGIN: result.workspace,
    BUILD_VERSION: result.build,
    ENABLE_METRICS: String(result.diagnostics),
    PAUSED_OPERATIONS: paused,
    ...(result.githubClientId ? { GITHUB_APP_CLIENT_ID: result.githubClientId } : {}),
  };
  return { deployment: result, paused, api };
}

export function readSettings(file: string) {
  const stat = lstatSync(file);
  check(stat.isFile() && stat.size <= 8192);
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as unknown;
  } catch {
    throw Error("Expected a public settings JSON file.");
  }
}
