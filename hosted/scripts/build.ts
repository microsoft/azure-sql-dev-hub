import { build } from "esbuild";
import { mkdirSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { settings, headers } from "./hosting.ts";
import { packageStarter } from "./starter.ts";

const { manifest, files, hash } = await packageStarter();
const trial = process.argv.includes("--stage-test");
const target = trial ? ".cache/host" : "dist";
const config = settings(
  hash,
  trial
    ? {
        WORKSPACE_ORIGIN: "https://studio.example.org",
        PREVIEW_ORIGIN: "https://preview.example.net",
        HUB_URL: "https://hub.example.com/",
        GITHUB_APP_CLIENT_ID: "Iv23TrialExample",
        GITHUB_APP_SLUG: "sql-app-workspace-demo",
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
writeFileSync(target + "/web/starter.json", JSON.stringify({ manifest, files }));
copyFileSync("node_modules/esbuild-wasm/esbuild.wasm", target + "/web/esbuild.wasm");
const vendor = "node_modules/monaco-editor/esm/vs";
await Promise.all([
  build({
    ...common,
    entryPoints: { app: "apps/web/main.tsx" },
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
if (!trial && existsSync("services/auth/src/index.ts")) {
  await build({
    ...common,
    entryPoints: ["services/auth/src/index.ts"],
    outfile: "services/auth/dist/index.js",
    platform: "node",
    format: "esm",
    external: ["@azure/functions"],
  });
}
console.log("Built workspace and isolated preview for " + config.workspace + " and " + config.preview);
