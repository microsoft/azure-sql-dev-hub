import { compile, editable, getModel, modelPath, validateModel } from "../compiler/model.ts";
import { canonical, digest, parse, release, sha256, type Files } from "../contracts/index.ts";
import { checkFiles, fileIndex } from "../contracts/integrity.ts";
import { requireThat } from "./api.ts";
import { originalContentAllowed, possibleCredential, type TextKind } from "../checks/private-text.ts";

// Git object IDs are for comparing the provider's tree. The approval boundary
// uses SHA-256 over every file name, mode, length and byte digest independently.
export async function blobId(text: string) {
  const bytes = new TextEncoder().encode(text);
  const header = new TextEncoder().encode("blob " + bytes.length + "\0");
  const full = new Uint8Array(header.length + bytes.length);
  full.set(header);
  full.set(bytes, header.length);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", full)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
export async function snapshotDigest(files: Files) {
  const entries = (await fileIndex(files)).map((f) => ({ ...f, mode: "100644" }));
  return digest({ release, files: entries });
}
export const requestPath = /^\.azuresql\/requests\/rq_[a-f0-9]{32}\.json$/;
export const taskDocument = (path: string) => path === "BRIEF.md" || requestPath.test(path);
export function withoutTask(files: Files, base: Files): Files {
  return {
    ...Object.fromEntries(Object.entries(files).filter(([p]) => !taskDocument(p))),
    "BRIEF.md": base["BRIEF.md"],
  };
}
export function withTaskDocuments(files: Files, saved?: Files): Files {
  if (!saved) return files;
  return { ...files, ...Object.fromEntries(Object.entries(saved).filter(([path]) => taskDocument(path))) };
}
export function reviewText(text: string, kind: TextKind = "source") {
  requireThat(!possibleCredential(text, kind), "policy");
}

// Use the same test when displaying a local warning and validating a saved
// revision. Protected paths must match the release separately.
export function firstCredential(files: Files) {
  for (const path of Object.keys(files).sort()) {
    if (!editable(path) && path !== "BRIEF.md") continue;
    const location = possibleCredential(
      files[path],
      path === modelPath || path === "BRIEF.md" ? "prose" : "source",
    );
    if (location) return { path, ...location };
  }
}

// Regenerate protected bytes from a known release, even when reopening a project
// from a private repository. Never run package scripts to determine eligibility.
export function validateSource(base: Files, files: Files, previous?: Files) {
  return validate(base, files, previous, "current");
}

// Only called after the archived protected bytes match the local registry in
// upgrade.ts. New commits, task starts and releases always use validateSource.
export function validateArchivedSource(base: Files, files: Files, previous?: Files) {
  return validate(base, files, previous, "archived");
}

async function validate(
  base: Files,
  files: Files,
  previous: Files | undefined,
  policy: "current" | "archived",
) {
  checkFiles(files);
  if (policy === "current") requireThat(!firstCredential(files), "policy");
  const model = validateModel(getModel(files), previous ? getModel(previous) : undefined);
  const expected = compile(base, model);
  const briefs = new Set<string>();
  for (const path of Object.keys(expected)) requireThat(Object.hasOwn(files, path));
  for (const [path, text] of Object.entries(files)) {
    if (editable(path) || path === "BRIEF.md") {
      if (policy === "archived") requireThat(originalContentAllowed(text), "policy");
      if (path !== modelPath && path !== "BRIEF.md") requireThat(!/\r/.test(text), "invalid");
    } else if (requestPath.test(path)) {
      const request = parse("AgentRequest", JSON.parse(text));
      requireThat(path === ".azuresql/requests/" + request.requestId + ".json");
      if (previous?.[path]) requireThat(text === previous[path]);
      briefs.add(request.briefDigest);
    } else {
      requireThat(Object.hasOwn(expected, path) && text === expected[path], "integrity");
    }
  }
  if (previous) for (const path of Object.keys(previous)) requireThat(Object.hasOwn(files, path), "policy");
  if (files["BRIEF.md"] !== expected["BRIEF.md"]) requireThat(briefs.has(await sha256(files["BRIEF.md"])));
  return snapshotDigest(files);
}

export interface BlobEntry {
  path: string;
  mode: "100644";
  type: "blob";
  sha: string;
  size: number;
}
export async function fullTree(files: Files): Promise<BlobEntry[]> {
  checkFiles(files);
  return Promise.all(
    Object.keys(files)
      .sort()
      .map(async (path) => ({
        path,
        mode: "100644" as const,
        type: "blob" as const,
        sha: await blobId(files[path]),
        size: new TextEncoder().encode(files[path]).length,
      })),
  );
}
export function sameTree(a: BlobEntry[], b: BlobEntry[]) {
  const order = (l: BlobEntry, r: BlobEntry) => (l.path < r.path ? -1 : l.path > r.path ? 1 : 0);
  return canonical(a.slice().sort(order)) === canonical(b.slice().sort(order));
}
