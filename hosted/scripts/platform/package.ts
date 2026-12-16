import { lstatSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { checksum, directory, inventory, verifyHost } from "./inventory.ts";
import { join, resolve } from "node:path";
import { validateOutput } from "../outputs.ts";
import { packageStarter } from "../starter.ts";
import { compileSites } from "../sites.ts";
import { stageFunction } from "./runtime.ts";
import { publicSettings } from "./settings.ts";

export async function packageHost(value: unknown, cache = resolve(".cache")) {
  const source = await packageStarter();
  const { deployment, paused, api } = publicSettings(value, source.hash);
  if (!lstatSync(cache, { throwIfNoEntry: false })) mkdirSync(cache);
  directory(cache);
  const root = mkdtempSync(join(cache, "site-release-"));
  await compileSites(root, source, deployment, paused, true);
  for (const part of ["web", "preview", "api"] as const) validateOutput(part, join(root, part));
  stageFunction(join(root, "api"));
  // No secrets on disk. Application settings below are public. A host
  // operator configures the GitHub secret only in the workspace's API.
  const manifest = {
    schema: 1,
    runtime: "node:22",
    deployment,
    api,
    needsGitHubSecret: !!deployment.githubClientId,
    files: inventory(root),
  };
  const raw = JSON.stringify(manifest, null, 2) + "\n";
  writeFileSync(join(root, "manifest.json"), raw, { flag: "wx" });
  return { root, ...verifyHost(root, checksum(raw)) };
}
