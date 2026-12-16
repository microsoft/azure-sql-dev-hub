import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import type { Files } from "../packages/contracts/index.ts";
import type { UiLibrary } from "../packages/compiler/typecheck.ts";

const entries = [
  ["@types/react", "index.d.ts", "global.d.ts", "jsx-runtime.d.ts", "jsx-dev-runtime.d.ts"],
  ["@types/react-dom", "index.d.ts", "client.d.ts"],
  ["csstype", "index.d.ts"],
  ["@types/prop-types", "index.d.ts"],
] as const;

function read(file: string) {
  if (!lstatSync(file).isFile() || realpathSync(file) !== resolve(file))
    throw Error("Unexpected type library input");
  return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)).replace(/\r\n?/g, "\n");
}

// Use the host's locked packages. Building a workspace should never require
// installing dependencies in the starter, or accepting declarations from a ZIP.
export function uiLibrary(base: Files): UiLibrary {
  const packages = JSON.parse(read("package-lock.json")).packages;
  const ui = JSON.parse(base["dab/ui/package-lock.json"]).packages;
  function version(name: string): string {
    const path = "node_modules/" + name;
    const item = packages[path];
    const actual = JSON.parse(read(path + "/package.json"));
    if (
      !item?.integrity ||
      ui[path]?.integrity !== item.integrity ||
      item.version !== ui[path].version ||
      item.version !== actual.version ||
      actual.name !== name
    )
      throw Error("Use matching locked UI and workspace packages for " + name);
    return item.version;
  }
  const declarations: Record<string, string> = {};
  const notices: Record<string, string> = {};
  for (const [name, ...files] of entries) {
    const root = "node_modules/" + name + "/";
    notices[name + "@" + version(name)] = read(root + "LICENSE");
    for (const file of files) declarations[root + file] = read(root + file);
  }
  return { compiler: version("typescript"), declarations, notices };
}
