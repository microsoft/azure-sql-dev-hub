// Independent, dependency-free CI cross-check of the reviewed checkout.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync } from "node:fs";
const hash = (text: string | Buffer) => "sha256:" + createHash("sha256").update(text).digest("hex");
const rows = execFileSync("git", ["ls-files", "-z", "--stage"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
if (!rows.length || rows.length > 200) throw Error("Unexpected project size");
const names = new Set<string>();
let total = 0;
const files = rows
  .map((row) => {
    const match = /^100644 [\da-f]{40} 0\t([A-Za-z0-9_.\/-]+)$/.exec(row);
    if (!match || match[1].split("/").some((s) => !s || s === ".." || s === "."))
      throw Error("Unsupported path or mode");
    const path = match[1];
    const info = lstatSync(path);
    if (
      !info.isFile() ||
      info.size > 524288 ||
      (total += info.size) > 5242880 ||
      names.has(path.toLowerCase())
    )
      throw Error("Unsupported project file");
    names.add(path.toLowerCase());
    const input = readFileSync(path);
    return { digest: hash(input), mode: "100644", path, size: input.length };
  })
  .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
// Object keys are in canonical ASCII order in both records.
const digest = hash(JSON.stringify({ files, release: "task-board/react-dab/1.0.0" }));
const approved = process.env.SNAPSHOT_DIGEST;
if (approved && digest !== approved) throw Error("The checkout does not match the approved source");
console.log(digest);
