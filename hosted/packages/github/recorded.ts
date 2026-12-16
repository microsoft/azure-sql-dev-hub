import { parse, type Files, type Receipt } from "../contracts/index.ts";
import { requireThat } from "./api.ts";
import { confirmConnection, inspect, readFiles, type Connection, type Revision } from "./repository.ts";
import { firstCredential } from "./source.ts";
import { validateSaved } from "./upgrade.ts";

// Read only an immutable commit in this project's private repository. A
// receipt can select content to compare. It grants no access, and does not
// establish what is running. Never replace the current branch or draft.
export async function recordedSource(
  connection: Connection,
  base: Files,
  saved: Revision,
  receipt: Receipt,
  simulation: boolean,
): Promise<Revision> {
  const { repoId, environment, sha, digest } = parse("Receipt", receipt);
  const { repo } = saved;
  requireThat(repoId === repo.id && environment === (simulation ? "simulation" : "azure"), "integrity");
  await confirmConnection(connection, repo);
  const { entries } = await inspect(connection.api, repo, sha);
  const files = await readFiles(connection.api, repo, entries, saved.files);
  requireThat((await validateSaved(base, files)) === digest, "integrity");
  // Even a known historical starter must meet today's content checks for
  // this separate export. Recovery of a draft follows its own review.
  requireThat(!firstCredential(files), "policy");
  await confirmConnection(connection, repo);
  return { repo, head: sha, digest, files };
}
