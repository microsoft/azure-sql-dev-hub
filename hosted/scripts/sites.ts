import { uiLibrary } from "./ui-library.ts";
import { canonical, sha256 } from "../packages/contracts/index.ts";
import { copyText } from "./platform/text.ts";
import { build } from "esbuild";
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { headers } from "./hosting.ts";
import { controls } from "../packages/checks/controls.ts";
import type { Deployment } from "../apps/config.ts";
import { starterPage } from "./starter-page.ts";
import { precompile } from "./precompile.ts";
import type { packageStarter } from "./starter.ts";

export async function compileSites(
  target: string,
  source: Awaited<ReturnType<typeof packageStarter>>,
  config: Deployment,
  paused: string,
  includeApi: boolean,
) {
  const { manifest, files, hash } = source;
  const starter = canonical({ manifest, files });
  const define = {
    __STARTER_BYTES__: String(Buffer.byteLength(starter, "utf8")),
    __SQL_BUILD__: JSON.stringify(config),
    "process.env.NODE_ENV": '"production"',
  };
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
    copyText("apps/" + app + "/index.html", out + "/index.html");
    writeFileSync(
      out + "/staticwebapp.config.json",
      JSON.stringify(
        {
          // Both sites use explicit client flows only. Static Web Apps
          // preconfigured sign-ins would introduce a second account session.
          routes: ["aad", "github"].map((provider) => ({
            route: "/.auth/login/" + provider,
            statusCode: 404,
          })),
          globalHeaders: headers(config, app === "preview"),
          mimeTypes: {
            ".wasm": "application/wasm",
            ".mjs": "text/javascript",
            ...(app === "web" ? { ".zip": "application/zip" } : {}),
          },
          ...(app === "web" ? { platform: { apiRuntime: "node:22" } } : {}),
        },
        null,
        2,
      ),
    );
  }
  copyText("apps/web/index.html", target + "/web/github.html");
  copyText("apps/web/azure.html", target + "/web/azure.html");
  // Directory enumeration order varies by operating system.
  writeFileSync(target + "/web/starter.json", starter);
  const switches = controls(hash, config.build, paused);
  writeFileSync(target + "/web/controls.json", JSON.stringify(switches));
  await starterPage(target + "/web", files, config, switches);
  copyFileSync("node_modules/esbuild-wasm/esbuild.wasm", target + "/web/esbuild.wasm");
  copyText("node_modules/prettier/LICENSE", target + "/web/formatter-license.txt");
  copyText("node_modules/prettier/THIRD-PARTY-NOTICES.md", target + "/web/formatter-notices.txt");
  const vendor = "node_modules/monaco-editor/esm/vs";
  const board = await precompile(files);
  const declarations = canonical(uiLibrary(files));
  writeFileSync(target + "/web/ui-types.json", declarations);
  const libraryHash = await sha256(declarations);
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
        format: "apps/web/format.worker.ts",
        restore: "apps/web/restore.worker.ts",
        typescript: "apps/web/typescript.worker.ts",
        editor: vendor + "/editor/editor.worker.js",
        json: vendor + "/language/json/json.worker.js",
        css: vendor + "/language/css/css.worker.js",
      },
      define: {
        ...define,
        __BOARD_PREVIEW__: JSON.stringify(board),
        __UI_TYPES_HASH__: JSON.stringify(libraryHash),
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
  for (const result of outputs) if (result.status === "rejected") throw result.reason;
  if (includeApi) {
    await build({
      ...common,
      entryPoints: ["services/auth/src/index.ts"],
      outfile: target + "/api/index.js",
      platform: "node",
      format: "esm",
      external: ["@azure/functions"],
    });
  }
}
