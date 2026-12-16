import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Git archives and checkouts can materialize different line endings. Apply
// the same UTF-8 and LF convention to the HTML and Function JSON inputs.
// Dependency bytes and binary assets have independent integrity checks.
export function copyText(source: string, target: string) {
  if (!lstatSync(source).isFile() || realpathSync(source) !== resolve(source))
    throw Error("Expected a text input file");
  const value = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(source));
  writeFileSync(target, value.replace(/\r\n?/g, "\n"), { flag: "wx" });
}
