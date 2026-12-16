import {
  canonical,
  parse,
  type AgentOperation,
  type AgentRequest,
  type Files,
  type Proposal,
} from "../contracts/index.ts";
import { changedPaths } from "../contracts/integrity.ts";
import { compile, editable, getModel, modelPath, validateModel } from "../compiler/model.ts";
import {
  branchName,
  GitHubError,
  identifier,
  obj,
  operatorOf,
  repoRoute,
  repoUrl,
  requireThat,
  sha,
  type Repo,
} from "../github/api.ts";
import {
  confirmConnection,
  head,
  inspect,
  readFiles,
  readTree,
  verifyRevision,
  type Connection,
  type Revision,
} from "../github/repository.ts";
import { fullTree, sameTree, validateSource } from "../github/source.ts";
import { currentRequest } from "./request.ts";

export function pullNumber(repo: Repo, input: string) {
  const prefix = repoUrl(repo) + "/pull/";
  const text = input.trim();
  const n = text.startsWith(prefix) ? text.slice(prefix.length) : text;
  requireThat(/^[1-9][0-9]{0,9}$/.test(n) && Number(n) <= 2147483647, "invalid");
  return Number(n);
}
export const pullLink = (repo: Repo, number: number) =>
  repoUrl(repo) + "/pull/" + pullNumber(repo, String(number));
export interface Candidate {
  proposal: Proposal;
  branch: string;
  draft: boolean;
  mergeWarning?: "blocked" | "conflict";
  changed: string[];
  generated: string[];
  files?: Files;
}
interface Pull {
  branch: string;
  head: string;
  base: string;
  merged?: string;
  draft: boolean;
  mergeWarning?: "blocked" | "conflict";
}
export class PullStateError extends GitHubError {
  reason: "closed" | "merged" | "base" | "head";
  constructor(reason: PullStateError["reason"]) {
    super("stale");
    this.reason = reason;
  }
}

// Discovery, review and import bind the same repository, branch and marker.
// No title, body or provider-supplied link needs to leave this function.
export function pullIdentity(raw: Record<string, unknown>, repo: Repo, number: number, op: AgentOperation) {
  const base = obj(raw.base),
    candidate = obj(raw.head);
  requireThat(
    raw.number === number &&
      raw.html_url === pullLink(repo, number) &&
      identifier(obj(candidate.repo).id) === repo.id &&
      identifier(obj(base.repo).id) === repo.id &&
      identifier(obj(obj(base.repo).owner).id) === repo.owner.id &&
      identifier(obj(obj(candidate.repo).owner).id) === repo.owner.id &&
      base.ref === repo.branch &&
      candidate.ref !== repo.branch &&
      op.repoId === repo.id,
    "account",
  );
  requireThat(
    [raw.title, raw.body].some(
      (text) => typeof text === "string" && new RegExp("\\b" + op.requestId + "\\b").test(text),
    ),
    "policy",
  );
  return {
    branch: branchName(candidate.ref),
    head: sha(candidate.sha),
    base: sha(base.sha),
  };
}
function validatePull(
  raw: Record<string, unknown>,
  repo: Repo,
  number: number,
  op: AgentOperation,
  reviewedHead?: string,
): Pull {
  const identity = pullIdentity(raw, repo, number, op);
  if (raw.state === "closed" && raw.merged === false) throw new PullStateError("closed");
  if (reviewedHead !== undefined) {
    if (identity.head !== reviewedHead) throw new PullStateError("head");
    if (raw.state === "open" && identity.base !== op.baseSha) throw new PullStateError("base");
    requireThat(
      raw.state === "closed" && raw.merged === true && typeof raw.merged_at === "string",
      "pending",
    );
    const by = obj(raw.merged_by);
    requireThat(by.type === "User" && identifier(by.id) === operatorOf(repo).id, "policy");
  } else {
    if (raw.state === "closed" && raw.merged === true) throw new PullStateError("merged");
    requireThat(raw.state === "open" && raw.merged === false, "stale");
    if (identity.base !== op.baseSha) throw new PullStateError("base");
  }
  return {
    ...identity,
    ...(reviewedHead !== undefined ? { merged: sha(raw.merge_commit_sha) } : {}),
    draft: raw.draft === true,
    mergeWarning:
      raw.mergeable === false ? "conflict" : raw.mergeable_state === "blocked" ? "blocked" : undefined,
  };
}

export async function pull(
  connection: Connection,
  repo: Repo,
  op: AgentOperation,
  number: number,
  reviewedHead?: string,
) {
  requireThat(connection.installation.pullRequests, "access");
  const raw = await connection.api.get(repoRoute(repo) + "/pulls/" + pullNumber(repo, String(number)));
  return validatePull(raw, repo, number, op, reviewedHead);
}

export async function requestFor(saved: Revision, op: AgentOperation) {
  const request = await currentRequest(saved);
  requireThat(
    request &&
      request.requestId === op.requestId &&
      op.repoId === saved.repo.id &&
      op.baseSha === saved.head &&
      op.provider === request.provider,
    "stale",
  );
  return request;
}

// The complete tree detects unreported renames, mode changes, generated output
// drift and extra files even if GitHub truncates a patch or PR file listing.
export async function analyze(base: Files, saved: Revision, request: AgentRequest, source: Files) {
  const diff = changedPaths(saved.files, source);
  requireThat(diff.length > 0, "invalid");
  let rebuilt = source;
  let generated: string[] = [];
  const blocked = new Set<string>();
  if (diff.includes(modelPath)) {
    try {
      requireThat(request.scope === "add-field", "policy");
      const before = getModel(saved.files);
      const model = validateModel(getModel(source), before);
      requireThat(
        model.fields.length === before.fields.length + 1 &&
          canonical({ ...model, fields: model.fields.slice(0, -1) }) === canonical(before),
        "policy",
      );
      rebuilt = compile(source, model);
      generated = changedPaths(source, rebuilt);
    } catch {
      blocked.add(modelPath);
    }
  }
  for (const path of diff) {
    if (!Object.hasOwn(source, path)) {
      blocked.add(path);
      continue;
    }
    if (path === modelPath) continue;
    if (editable(path) && (!path.startsWith("tests/") || !Object.hasOwn(saved.files, path))) continue;
    // Only approved typed model output may differ from protected files.
    if (
      !diff.includes(modelPath) ||
      blocked.has(modelPath) ||
      source[path] !== rebuilt[path] ||
      !(path.startsWith("db/") || path === "dab/ui/src/generated/model.ts")
    )
      blocked.add(path);
  }
  if (!blocked.size) {
    try {
      await validateSource(base, rebuilt, saved.files);
    } catch {
      for (const path of diff) blocked.add(path);
    }
  }
  const protectedFiles = [...blocked].sort();
  return { protectedFiles, changed: diff, generated, ...(!blocked.size ? { files: rebuilt } : {}) };
}
export async function resolveProposal(
  connection: Connection,
  base: Files,
  saved: Revision,
  op: AgentOperation,
  number: number,
): Promise<Candidate> {
  const { api } = connection;
  const { repo } = saved;
  const request = await requestFor(saved, op);
  const first = await pull(connection, repo, op, number);
  await verifyRevision(connection, saved, base);
  // The compare API supplies ancestry only. The Git tree supplies the files.
  const compare = await api.get(
    repoRoute(repo) + "/compare/" + saved.head + "..." + first.head + "?per_page=1",
  );
  requireThat(compare.status === "ahead" && obj(compare.merge_base_commit).sha === saved.head, "stale");
  const { entries } = await inspect(api, repo, first.head);
  const source = await readFiles(api, repo, entries, saved.files);
  const outcome = await analyze(base, saved, request, source);
  const latest = await pull(connection, repo, op, number);
  if (first.head !== latest.head || first.branch !== latest.branch) throw new PullStateError("head");
  if ((await head(api, repo)) !== saved.head) throw new PullStateError("base");
  const proposal = parse("Proposal", {
    schema: 1,
    repoId: repo.id,
    number,
    baseSha: saved.head,
    headSha: latest.head,
    regenerated: !!outcome.files,
    protectedFiles: outcome.protectedFiles,
    runs: [],
  });
  return {
    proposal,
    branch: latest.branch,
    draft: latest.draft,
    mergeWarning: latest.mergeWarning,
    changed: outcome.changed,
    generated: outcome.generated,
    files: outcome.files,
  };
}

export async function recordReview(
  connection: Connection,
  base: Files,
  saved: Revision,
  op: AgentOperation,
  candidate: Candidate,
  observedTrial: string,
) {
  const proposal = candidate.proposal;
  requireThat(
    candidate.files &&
      !candidate.generated.length &&
      !proposal.protectedFiles.length &&
      proposal.regenerated &&
      observedTrial === proposal.headSha,
    "policy",
  );
  const current = await resolveProposal(connection, base, saved, op, proposal.number);
  if (current.proposal.headSha !== proposal.headSha || current.branch !== candidate.branch)
    throw new PullStateError("head");
  requireThat(current.files && canonical(current.files) === canonical(candidate.files), "stale");
  return parse("Proposal", { ...current.proposal, reviewedSha: proposal.headSha });
}

// Only a user action may repair generator output on the same PR branch. Any
// response loss is reconciled by re-reading the pull before another attempt.
export async function commitGenerated(
  connection: Connection,
  base: Files,
  saved: Revision,
  op: AgentOperation,
  candidate: Candidate,
) {
  requireThat(
    candidate.files && candidate.generated.length && !candidate.proposal.protectedFiles.length,
    "policy",
  );
  const current = await resolveProposal(connection, base, saved, op, candidate.proposal.number);
  if (current.proposal.headSha !== candidate.proposal.headSha || current.branch !== candidate.branch)
    throw new PullStateError("head");
  requireThat(current.files && canonical(current.files) === canonical(candidate.files), "stale");
  const { api } = connection;
  const { repo } = saved;
  const branchRepo = { ...repo, branch: current.branch };
  const parent = current.proposal.headSha;
  const route = repoRoute(repo);
  requireThat((await head(api, branchRepo)) === parent, "stale");
  const { tree } = await inspect(api, repo, parent);
  const reviewed = await fullTree(current.files);
  const staged = await api.post(route + "/git/trees", {
    base_tree: tree,
    tree: current.generated.map((path) => {
      requireThat(current.files && Object.hasOwn(current.files, path));
      return { path, type: "blob", mode: "100644", content: current.files[path] };
    }),
  });
  const treeId = sha(staged.sha);
  requireThat(sameTree(await readTree(api, repo, treeId), reviewed));
  const commit = await api.post(route + "/git/commits", {
    tree: treeId,
    parents: [parent],
    message: "Regenerate approved field outputs for " + op.requestId,
  });
  const approved = sha(commit.sha);
  const exact = await inspect(api, repo, approved);
  requireThat(
    exact.parents.length === 1 && exact.parents[0] === parent && sameTree(exact.entries, reviewed),
    "stale",
  );
  requireThat((await head(api, branchRepo)) === parent && (await head(api, repo)) === saved.head, "stale");
  await api.request(
    "PATCH",
    route + "/git/refs/heads/" + branchName(current.branch).split("/").map(encodeURIComponent).join("/"),
    { sha: approved, force: false },
  );
  requireThat((await head(api, branchRepo)) === approved, "stale");
  return approved;
}

// Never infer merge from a closed PR, provider completion or a green check.
// Squash and rebase can change commit IDs. Require an exact reviewed tree.
export async function mergedRevision(
  connection: Connection,
  base: Files,
  saved: Revision,
  op: AgentOperation,
  record: Proposal,
): Promise<Revision> {
  const { repo } = saved;
  const { api } = connection;
  const request = await requestFor(saved, op);
  requireThat(
    record.reviewedSha === record.headSha &&
      !record.protectedFiles.length &&
      record.regenerated &&
      record.repoId === repo.id &&
      record.baseSha === saved.head,
    "policy",
  );
  await confirmConnection(connection, repo);
  const result = await pull(connection, repo, op, record.number, record.reviewedSha);
  requireThat(
    result.head === record.reviewedSha && result.merged && (await head(api, repo)) === result.merged,
    "stale",
  );
  const reviewed = await inspect(api, repo, record.reviewedSha);
  const merged = await inspect(api, repo, result.merged);
  requireThat(sameTree(reviewed.entries, merged.entries), "stale");
  const files = await readFiles(api, repo, merged.entries, saved.files);
  const check = await analyze(base, saved, request, files);
  requireThat(!check.generated.length && !check.protectedFiles.length && check.files, "policy");
  const digest = await validateSource(base, files, saved.files);
  requireThat((await head(api, repo)) === result.merged, "stale");
  return { repo, head: result.merged, digest, files };
}
