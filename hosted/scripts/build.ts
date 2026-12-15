import { build } from "esbuild";
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { settings, headers } from "./hosting.ts";
import { controls } from "../packages/checks/controls.ts";
import { buildOutputs } from "./outputs.ts";
import { precompile } from "./precompile.ts";
import { packageStarter } from "./starter.ts";

const { manifest, files, hash } = await packageStarter();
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
const define = { __SQL_BUILD__: JSON.stringify(config), "process.env.NODE_ENV": '"production"' };
const common = {
  bundle: true,
  minify: true,
  legalComments: "linked",
  target: "es2022",
  define,
  logLevel: "warning",
} as const;
await buildOutputs(process.cwd(), trial, async (target) => {
  for (const app of ["web", "preview"]) {
    const out = target + "/" + app;
    mkdirSync(out, { recursive: true });
    copyFileSync("apps/" + app + "/index.html", out + "/index.html");
    writeFileSync(
      out + "/staticwebapp.config.json",
      JSON.stringify(
        {
          globalHeaders: headers(config, app === "preview"),
          mimeTypes: { ".wasm": "application/wasm", ".mjs": "text/javascript" },
          ...(app === "web" ? { platform: { apiRuntime: "node:22" } } : {}),
        },
        null,
        2,
      ),
    );
  }
  copyFileSync("apps/web/index.html", target + "/web/github.html");
  copyFileSync("apps/web/azure.html", target + "/web/azure.html");
  writeFileSync(target + "/web/starter.json", JSON.stringify({ manifest, files }));
  writeFileSync(
    target + "/web/controls.json",
    JSON.stringify(controls(hash, config.build, trial ? "" : process.env.PAUSED_OPERATIONS)),
  );
  copyFileSync("node_modules/esbuild-wasm/esbuild.wasm", target + "/web/esbuild.wasm");
  const vendor = "node_modules/monaco-editor/esm/vs";
  const board = await precompile(files);
  const outputs = await Promise.allSettled([
    build({
      ...common,
      entryPoints: { app: "apps/web/main.tsx", azure: "apps/web/azure-bridge.ts" },
      outdir: target + "/web",
      jsx: "automatic",
      format: "esm",
      splitting: true,
      chunkNames: "chunks/[name]-[hash]",
      loader: { ".ttf": "file" },
      assetNames: "fonts/[name]-[hash]",
    }),
    build({
      ...common,
      entryPoints: {
        compile: "apps/web/compile.worker.ts",
        typescript: vendor + "/language/typescript/ts.worker.js",
        editor: vendor + "/editor/editor.worker.js",
        json: vendor + "/language/json/json.worker.js",
        css: vendor + "/language/css/css.worker.js",
      },
      define: { ...define, __BOARD_PREVIEW__: JSON.stringify(board) },
      outdir: target + "/web/workers",
      format: "iife",
    }),
    build({
      ...common,
      entryPoints: ["apps/preview/runtime.ts", "apps/preview/boot.ts"],
      outdir: target + "/preview",
      format: "iife",
    }),
  ]);
  for (const result of outputs) if (result.status === "rejected") throw result.reason;
  if (!trial) {
    await build({
      ...common,
      entryPoints: ["services/auth/src/index.ts"],
      outfile: target + "/api/index.js",
      platform: "node",
      format: "esm",
      external: ["@azure/functions"],
    });
  }
});
console.log("Built workspace and isolated preview for " + config.workspace + " and " + config.preview);
