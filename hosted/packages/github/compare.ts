import { compile, editable, getModel } from "../compiler/model.ts";
import type { Files } from "../contracts/index.ts";
import { changedPaths } from "../contracts/integrity.ts";
import { requireThat } from "./api.ts";
import {
  selectedRepository,
  head,
  inspect,
  readFiles,
  type Connection,
  type Revision,
} from "./repository.ts";
import { validateSource, withTaskDocuments } from "./source.ts";
import { validateSaved, currentDraft } from "./upgrade.ts";

// Fetch only owner-selected private projects. Import requires a second explicit
// decision after inspection. Changes to protected bytes stop the import.
export async function remoteRevision(
  connection: Connection,
  base: Files,
  name: string,
  previous?: Revision,
): Promise<Revision> {
  const { api } = connection;
  const repo = await selectedRepository(connection, name, previous?.repo.id);
  if (previous) requireThat(repo.branch === previous.repo.branch, "stale");
  const sha = await head(api, repo);
  const snapshot = await inspect(api, repo, sha);
  const files = await readFiles(api, repo, snapshot.entries, previous?.files || base);
  const digest = await validateSaved(base, files, previous?.files);
  return { repo, head: sha, files, digest };
}

export function compare(base: Files, previous: Files, local: Files, remote: Files) {
  const ancestor = currentDraft(base, previous);
  const latest = currentDraft(base, remote);
  const mine = changedPaths(ancestor, local).filter(editable);
  const theirs = changedPaths(ancestor, latest).filter(editable);
  const overlaps = mine.filter((path) => theirs.includes(path) && local[path] !== latest[path]);
  return { ancestor, latest, mine, theirs, overlaps };
}

// The user sees both diffs and resolves overlaps by file. Preserve the remote
// baseline, regenerate derived files and re-check the additive model before save.
export async function combine(
  base: Files,
  previous: Files,
  local: Files,
  remote: Files,
  choices: Record<string, "local" | "remote">,
) {
  const { mine, latest, overlaps } = compare(base, previous, local, remote);
  const next = { ...latest };
  for (const path of overlaps) requireThat(["local", "remote"].includes(choices[path]), "conflict");
  for (const path of mine) {
    if (overlaps.includes(path) && choices[path] === "remote") continue;
    requireThat(Object.hasOwn(local, path), "policy");
    next[path] = local[path];
  }
  const result = compile(next, getModel(next));
  await validateSource(base, withTaskDocuments(result, remote), remote);
  return result;
}
