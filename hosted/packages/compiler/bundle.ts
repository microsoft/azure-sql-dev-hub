import type { BuildOptions, Plugin } from "esbuild-wasm";
import type { Files } from "../contracts/index.ts";
import { uiRoot } from "./model.ts";

const modules: Record<string, string> = {
  react: "React",
  "react-dom/client": "ReactDOM",
  "react/jsx-runtime": "jsx",
};

// A relative path can never load code outside this virtual client tree. The
// only bare imports map to the runtime shipped by the isolated preview host.
function vfs(files: Files): Plugin {
  return {
    name: "board",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return { path: uiRoot + "main.tsx", namespace: "board" };
        // Wrap only the sample client passed to the root of the browser
        // preview. The original module, Vite build and ZIP stay untouched.
        if (
          args.namespace === "board" &&
          args.importer === uiRoot + "main.tsx" &&
          args.path === "./data/fixture.ts"
        )
          return { path: uiRoot + "activity.ts", namespace: "sample" };
        if (Object.hasOwn(modules, args.path)) return { path: args.path, namespace: "runtime" };
        const parts = args.importer.split("/").slice(0, -1);
        if (args.path.startsWith("./") || args.path.startsWith("../")) {
          for (const step of args.path.split("/")) {
            if (step === "..") parts.pop();
            else if (step !== ".") parts.push(step);
          }
          const path = parts.join("/");
          if (path.startsWith(uiRoot) && Object.hasOwn(files, path) && /\.(?:tsx?|css|json)$/.test(path)) {
            return { path, namespace: "board" };
          }
        }
        return {
          errors: [{ text: "Only project source, React and the built-in client are available here." }],
        };
      });
      build.onLoad({ filter: /.*/, namespace: "sample" }, () => ({
        contents: `import { fixture as create } from "./data/fixture.ts";
          export { sample } from "./data/fixture.ts";
          export const fixture = (...args) => window.boardRuntime.withActivity(create(...args));`,
        loader: "js",
      }));
      build.onLoad({ filter: /.*/, namespace: "runtime" }, (args) => ({
        contents: "module.exports = window.boardRuntime." + modules[args.path] + ";",
        loader: "js",
      }));
      build.onLoad({ filter: /.*/, namespace: "board" }, (args) => ({
        contents:
          args.path === uiRoot + "env.ts"
            ? 'export const useSample=true;export const localSql=false;export const releaseId="Browser preview";'
            : files[args.path],
        loader: args.path.split(".").at(-1) as "tsx" | "ts" | "css" | "json",
      }));
    },
  };
}

export function options(files: Files): BuildOptions & { write: false } {
  return {
    entryPoints: ["main.tsx"],
    write: false,
    outfile: "preview.js",
    platform: "browser",
    target: "es2022",
    logLevel: "silent",
    bundle: true,
    format: "iife",
    jsx: "automatic",
    plugins: [vfs(files)],
    define: { "process.env.NODE_ENV": '"production"' },
  };
}
