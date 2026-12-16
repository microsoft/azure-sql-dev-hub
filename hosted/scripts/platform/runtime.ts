import {
  readFileSync,
  writeFileSync,
  lstatSync,
  mkdirSync,
  copyFileSync,
  renameSync,
  realpathSync,
} from "node:fs";
import { join, dirname, resolve } from "node:path";
import { createHash } from "node:crypto";

// Byte-for-byte compared to an isolated npm ci --omit=dev --ignore-scripts
// --workspace services/auth --include-workspace-root=false. No scripts,
// development modules, maps, optional test dependencies or symlinks.
const dependencies = [
  "@azure/functions/package.json",
  "@azure/functions/dist/azure-functions.js",
  "@azure/functions/LICENSE",
  "@azure/functions-extensions-base/package.json",
  "@azure/functions-extensions-base/dist/azure-functions-extensions-base.js",
  "@azure/functions-extensions-base/dist/azure-functions-extensions-base.mjs",
  "@azure/functions-extensions-base/LICENSE",
  "cookie/package.json",
  "cookie/index.js",
  "cookie/LICENSE",
].sort();
const expected = "bfc2227d10690a75af802421561c39d39131f299865abcf2772cf34f172f392a";

function ordinary(path: string) {
  if (!lstatSync(path).isFile() || realpathSync(path) !== resolve(path))
    throw Error("Unexpected Function input");
}
export function runtimeFiles(root: string) {
  const digest = createHash("sha256");
  const contents = new Map<string, Buffer>();
  for (const name of dependencies) {
    const file = join(root, name);
    ordinary(file);
    const bytes = readFileSync(file);
    digest.update(name + "\0" + bytes.length + "\0").update(bytes);
    contents.set(name, bytes);
  }
  if (digest.digest("hex") !== expected)
    throw Error("Function runtime differs from the reviewed dependency files");
  return contents;
}
export function stageFunction(api: string) {
  const input = join(api, "dist");
  // The fresh release initially contains the compiled module in api/. Move
  // the compiled files into the path declared by the Function's package.
  mkdirSync(input);
  for (const file of ["index.js", "index.js.LEGAL.txt"]) {
    if (file.endsWith(".txt") && !lstatSync(join(api, file), { throwIfNoEntry: false })) continue;
    ordinary(join(api, file));
    renameSync(join(api, file), join(input, file));
  }
  for (const name of ["host.json", "package.json"]) {
    const source = resolve("services/auth", name);
    ordinary(source);
    copyFileSync(source, join(api, name));
  }
  const lib = runtimeFiles(resolve("node_modules"));
  for (const [name, bytes] of lib) {
    const target = join(api, "node_modules", name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: "wx" });
  }
  const pkg = JSON.parse(readFileSync(join(api, "package.json"), "utf8"));
  const version = JSON.parse(lib.get("@azure/functions/package.json")!.toString("utf8")).version;
  if (
    pkg.main !== "dist/index.js" ||
    pkg.dependencies["@azure/functions"] !== version ||
    Object.keys(pkg.dependencies).length !== 1
  )
    throw Error("Review Function dependencies and module path");
}
