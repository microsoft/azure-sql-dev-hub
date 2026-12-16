import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

// Build only inside the isolated test checkout. Reuse the lockfile, the
// installed tools and the same stage-test command as the anonymous checks.
export function buildSite(root: string) {
  const copy = (path: string) => {
    const destination = join(root, path);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(path, destination, {
      recursive: true,
      force: false,
      filter: (file) => !file.endsWith("node_modules"),
    });
  };
  for (const path of [
    "apps",
    "packages",
    "scripts",
    "package-lock.json",
    "node_modules/prettier/LICENSE",
    "node_modules/prettier/THIRD-PARTY-NOTICES.md",
    "node_modules/esbuild-wasm/esbuild.wasm",
    "node_modules/monaco-editor/esm",
    "node_modules/@types/react",
    "node_modules/@types/react-dom",
    "node_modules/@types/prop-types",
    "node_modules/csstype",
    "node_modules/typescript/package.json",
  ])
    copy(path);
  const target = join(root, ".cache", "host");
  assert.ok(!existsSync(target));
  execFileSync(process.execPath, ["scripts/build.ts", "--stage-test"], {
    cwd: root,
    timeout: 90000,
    windowsHide: true,
  });
  assert.ok(existsSync(join(target, "web", "controls.json")));
  return target;
}
