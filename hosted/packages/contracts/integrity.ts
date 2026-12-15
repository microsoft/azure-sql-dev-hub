import { zipSync, strToU8 } from "fflate";
import { canonical, digest, parse, sha256, release } from "./index.ts";
import type { Files, PackageManifest } from "./index.ts";

export function checkFiles(input: unknown): asserts input is Files {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid project");
  const names = new Set<string>();
  let total = 0;
  for (const [name, text] of Object.entries(input)) {
    const key = name.toLowerCase();
    if (
      names.has(key) ||
      name.length > 180 ||
      name
        .split("/")
        .some(
          (segment) =>
            !/^[.a-zA-Z0-9_-]+$/.test(segment) ||
            segment.endsWith(".") ||
            /^(?:\.git|\.env(?:\..*)?|node_modules|__proto__|constructor|prototype|con|nul|prn|aux|com[0-9]|lpt[0-9])$/i.test(
              segment,
            ),
        )
    )
      throw new Error("Unsafe or duplicate project path");
    names.add(key);
    if (typeof text !== "string" || !text.isWellFormed() || text.includes("\0"))
      throw new Error("Expected text");
    const size = strToU8(text).length;
    total += size;
    if (size > 512 * 1024 || total > 5 * 1024 * 1024 || names.size > 200)
      throw new Error("Project size limit");
  }
  if (!names.size) throw new Error("Empty project");
}

export async function fileIndex(files: Files) {
  checkFiles(files);
  return Promise.all(
    Object.keys(files)
      .sort()
      .map(async (path) => ({
        path,
        size: strToU8(files[path]).length,
        digest: await sha256(files[path]),
      })),
  );
}

export async function verifyPackage(
  input: unknown,
  expected: string,
): Promise<{ manifest: PackageManifest; files: Files }> {
  const { manifest, files } = input as { manifest: unknown; files: unknown };
  const checked = parse("PackageManifest", manifest);
  if (checked.release !== release || checked.revoked || (await digest(checked)) !== expected)
    throw new Error("Release unavailable");
  checkFiles(files);
  if (canonical(checked.files) !== canonical(await fileIndex(files)))
    throw new Error("Package integrity check failed");
  return { manifest: checked, files };
}

export function archive(files: Files) {
  checkFiles(files);
  const entries = Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((key) => [key, strToU8(files[key])]),
  );
  // Use a local DOS date for identical bytes across time zones.
  return zipSync(entries, { level: 6, mtime: new Date(2000, 0, 1) });
}

export function changedPaths(previous: Files, next: Files) {
  return [...new Set([...Object.keys(previous), ...Object.keys(next)])]
    .filter((path) => previous[path] !== next[path])
    .sort();
}
