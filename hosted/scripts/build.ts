import { settings } from "./hosting.ts";
import { buildOutputs } from "./outputs.ts";
import { packageStarter } from "./starter.ts";
import { compileSites } from "./sites.ts";

const source = await packageStarter();
const { hash } = source;
const trial = process.argv.includes("--stage-test");
const config = settings(
  hash,
  trial
    ? {
        WORKSPACE_ORIGIN: "https://studio.example.org",
        PREVIEW_ORIGIN: "https://preview.example.net",
        HUB_URL: "https://hub.example.com/",
        GITHUB_APP_CLIENT_ID: "Iv23TrialExample",
        GITHUB_APP_SLUG: "sql-app-workspace-demo",
        AZURE_SPA_CLIENT_ID: "81025991-1111-4a01-8b01-111111111111",
        AZURE_TENANT: "12345678-2222-4222-8222-222222222222",
        BUILD_VERSION: "test-stage",
        ENABLE_METRICS: "true",
      }
    : process.env,
);
await buildOutputs(process.cwd(), trial, (target) =>
  compileSites(target, source, config, trial ? "" : process.env.PAUSED_OPERATIONS || "", !trial),
);
console.log("Built workspace and isolated preview for " + config.workspace + " and " + config.preview);
