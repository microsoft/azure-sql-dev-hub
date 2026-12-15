import { compile, editable, getModel, modelPath, validateModel } from "../compiler/model.ts";
import { canonical, digest, parse, release, sha256, type Files } from "../contracts/index.ts";
import { checkFiles, fileIndex } from "../contracts/integrity.ts";
import { requireThat } from "./api.ts";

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
export function reviewText(text: string) {
  // An extra guard for common accidental pastes. Users still review every file.
  requireThat(
    !/(?:\bgh[pousr]_[a-z0-9]{20,}|\bgithub_pat_[a-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:;|\b)(?:password|pwd|accountkey|sharedaccesssignature)\s*=\s*[^;\s]{4,}|[?&]sig=[^&\s]{10,})/i.test(
      text,
    ),
    "policy",
  );
}

// Regenerate protected bytes from a known release, even when reopening a project
// from a private repository. Never run package scripts to determine eligibility.
export async function validateSource(base: Files, files: Files, previous?: Files) {
  checkFiles(files);
  const model = validateModel(getModel(files), previous ? getModel(previous) : undefined);
  const expected = compile(base, model);
  const briefs = new Set<string>();
  for (const path of Object.keys(expected)) requireThat(Object.hasOwn(files, path));
  for (const [path, text] of Object.entries(files)) {
    if (editable(path)) {
      if (path !== modelPath) requireThat(!/\r/.test(text), "invalid");
      reviewText(text);
    } else if (requestPath.test(path)) {
      const request = parse("AgentRequest", JSON.parse(text));
      requireThat(path === ".azuresql/requests/" + request.requestId + ".json");
      if (previous?.[path]) requireThat(text === previous[path]);
      briefs.add(request.briefDigest);
    } else if (path === "BRIEF.md") {
      reviewText(text);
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
