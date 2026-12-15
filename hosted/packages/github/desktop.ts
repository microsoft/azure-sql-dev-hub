import { parse, type Receipt } from "../contracts/index.ts";
import { archive } from "../contracts/integrity.ts";
import { login, repoName, sha, requireThat, type Repo } from "./api.ts";
import type { Revision } from "./repository.ts";
import { snapshotDigest } from "./source.ts";

export function codespace(repo: Repo) {
  return "https://codespaces.new/" + login(repo.owner.login) + "/" + repoName(repo.name);
}
export function matchesRevision(saved: Revision, receipt: Receipt) {
  return saved.repo.id === receipt.repoId && saved.head === receipt.sha && saved.digest === receipt.digest;
}

// The separate desktop ZIP is an explicit export of the saved revision.
// The draft ZIP, Git tree and deployment inputs never receive a receipt.
export async function desktopSnapshot(saved: Revision, receipt?: Receipt) {
  sha(saved.head);
  requireThat((await snapshotDigest(saved.files)) === saved.digest, "integrity");
  if (!receipt) return archive(saved.files);
  requireThat(matchesRevision(saved, parse("Receipt", receipt)), "integrity");
  const path = ".azuresql/receipt.json";
  requireThat(!Object.hasOwn(saved.files, path), "integrity");
  return archive({ ...saved.files, [path]: JSON.stringify(receipt, null, 2) + "\n" });
}
