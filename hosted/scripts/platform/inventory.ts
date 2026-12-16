import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
function check(test: unknown): asserts test {
  if (!test) throw new Error("Invalid host package or checksum");
}
export function checksum(bytes: Buffer | string) {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}
export function directory(root: string) {
  check(lstatSync(root).isDirectory() && realpathSync(root) === resolve(root));
}
function ordinary(path: string, limit: number) {
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size <= limit && stat.nlink === 1);
  return readFileSync(path);
}
export function inventory(path: string) {
  const files: Array<{ path: string; size: number; digest: string }> = [];
  let total = 0;
  function walk(folder: string, prefix: string) {
    directory(folder);
    for (const name of readdirSync(folder).sort()) {
      if (!prefix && name === "manifest.json") continue;
      check(/^[a-zA-Z0-9@_][a-zA-Z0-9@._-]*$/.test(name) && !name.endsWith(".") && name.length <= 130);
      const path = prefix + name;
      check(path.length <= 255);
      const next = join(folder, name);
      if (lstatSync(next).isDirectory()) {
        check(readdirSync(next).length);
        walk(next, path + "/");
      } else {
        const bytes = ordinary(next, 32 * 1024 * 1024);
        total += bytes.length;
        check(total <= 120 * 1024 * 1024 && files.length < 1500);
        files.push({ path, size: bytes.length, digest: checksum(bytes) });
      }
    }
  }
  walk(path, "");
  return files;
}

// The expected checksum must come from the approved build, separately
// from the files under review. Never load code from the package to audit it.
export function verifyHost(path: string, expected: string) {
  directory(path);
  check(/^sha256:[a-f0-9]{64}$/.test(expected));
  const raw = ordinary(join(path, "manifest.json"), 1024 * 1024);
  check(checksum(raw) === expected);
  const info = JSON.parse(raw.toString("utf8"));
  check(info.schema === 1 && info.runtime === "node:22");
  check(JSON.stringify(info.files) === JSON.stringify(inventory(path)));
  return { checksum: expected, build: info.deployment.build as string, files: info.files.length as number };
}
