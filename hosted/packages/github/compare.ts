import { reviewModel } from "./model-merge.ts";
import { compile, editable, getModel, modelPath } from "../compiler/model.ts";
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
  const model = overlaps.includes(modelPath) ? reviewModel(ancestor, local, latest) : undefined;
  return { ancestor, latest, mine, theirs, overlaps, model };
}

export type VersionChoice = "local" | "remote" | "combined";

// The user sees both diffs and resolves overlaps by file. Preserve the remote
// baseline, regenerate derived files and re-check the additive model before save.
export async function combine(
  base: Files,
  previous: Files,
  local: Files,
  remote: Files,
  choices: Record<string, VersionChoice>,
) {
  const { mine, latest, overlaps, model } = compare(base, previous, local, remote);
  const next = { ...latest };
  for (const path of overlaps) {
    const version = choices[path];
    if (path === modelPath && version === "combined") requireThat(model?.combined, "conflict");
    else {
      requireThat(version === "local" || version === "remote", "conflict");
      if (path === modelPath && version === "local") requireThat(model?.allowLocal, "conflict");
    }
  }
  for (const path of mine) {
    if (overlaps.includes(path) && choices[path] === "remote") continue;
    if (path === modelPath && model?.combined && choices[path] === "combined") {
      next[path] = model.combined[path];
      continue;
    }
    requireThat(Object.hasOwn(local, path), "policy");
    next[path] = local[path];
  }
  const result = compile(next, getModel(next));
  await validateSource(base, withTaskDocuments(result, remote), remote);
  return result;
}
