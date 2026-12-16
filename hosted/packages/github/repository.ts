import { digest as hash, type Files } from "../contracts/index.ts";
import { checkFiles, changedPaths } from "../contracts/integrity.ts";
import {
  GitHub,
  GitHubError,
  type Installation,
  type Owner,
  type Repo,
  branchName,
  identifier,
  list,
  login,
  obj,
  operatorOf,
  readRepo,
  repoName,
  repoRoute,
  requireThat,
  sameOwner,
  selectedOwner,
  sha,
} from "./api.ts";
import { validateSaved } from "./upgrade.ts";
import { blobId, fullTree, sameTree, validateSource, reviewText, type BlobEntry } from "./source.ts";

export interface Connection {
  api: GitHub;
  owner: Owner;
  installation: Installation;
}
export interface Revision {
  repo: Repo;
  head: string;
  files: Files;
  digest: string;
}
export interface Target {
  repo: Repo;
  parent: string;
  readme: string;
}
export interface SaveIntent {
  key: string;
  created: number;
  owner: Owner;
  name: string;
  digest: string;
  files: Files;
  submitted?: boolean;
  repo?: Repo;
  parent?: string;
  candidate?: string;
}
export type Write<T> = (record: T) => Promise<void>;

export const operationId = () => crypto.randomUUID().replaceAll("-", "");
export const confirmId = (id: string) => {
  requireThat(/^[a-f0-9]{32}$/.test(id));
  return id;
};
export const description = (key: string) => "Azure SQL task board · project " + confirmId(key);
type Purpose = "app" | "documents";
const documentMarker = (key: string) => "Azure SQL project brief · project " + confirmId(key);
export const documentDigest = (files: Files) => hash({ kind: "project-brief", version: 1, files });
const refPath = (repo: Repo) =>
  "heads/" + branchName(repo.branch).split("/").map(encodeURIComponent).join("/");

export async function head(api: GitHub, repo: Repo) {
  const current = await api.get(repoRoute(repo) + "/git/ref/" + refPath(repo));
  requireThat(current.ref === "refs/heads/" + repo.branch && obj(current.object).type === "commit");
  return sha(obj(current.object).sha);
}
export async function readTree(api: GitHub, repo: Repo, id: string) {
  const raw = await api.get(repoRoute(repo) + "/git/trees/" + sha(id) + "?recursive=1");
  requireThat(raw.sha === id && raw.truncated === false);
  let bytes = 0;
  const entries: BlobEntry[] = [];
  for (const item of list(raw.tree, 600)) {
    if (item.type === "tree" && item.mode === "040000") continue;
    requireThat(item.mode === "100644" && item.type === "blob" && typeof item.path === "string", "policy");
    const size = item.size;
    requireThat(
      typeof size === "number" &&
        Number.isSafeInteger(size) &&
        size >= 0 &&
        size <= 524288 &&
        (bytes += size) <= 5242880,
      "policy",
    );
    entries.push({ path: item.path, type: "blob", mode: "100644", sha: sha(item.sha), size });
  }
  const names = Object.fromEntries(entries.map((item) => [item.path, ""]));
  requireThat(entries.length === Object.keys(names).length);
  checkFiles(names);
  return entries;
}
export async function inspect(api: GitHub, repo: Repo, commit: string) {
  const raw = await api.get(repoRoute(repo) + "/git/commits/" + sha(commit));
  requireThat(raw.sha === commit);
  const parents = list(raw.parents, 2).map((p) => sha(p.sha));
  const tree = sha(obj(raw.tree).sha);
  return { tree, parents, entries: await readTree(api, repo, tree) };
}

export async function readFile(api: GitHub, repo: Repo, entry: BlobEntry) {
  const blob = await api.get(repoRoute(repo) + "/git/blobs/" + sha(entry.sha));
  requireThat(
    blob.encoding === "base64" &&
      blob.size === entry.size &&
      blob.sha === entry.sha &&
      typeof blob.content === "string" &&
      blob.content.length <= 800000,
  );
  const bytes = Uint8Array.from(atob(blob.content), (c) => c.charCodeAt(0));
  requireThat(bytes.length === entry.size);
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  requireThat((await blobId(text)) === entry.sha);
  return text;
}

// Reuse known blobs and limit fanout for the uncommon case of a remote change.
export async function readFiles(api: GitHub, repo: Repo, entries: BlobEntry[], known: Files) {
  const prior = Object.keys(known).length ? await fullTree(known) : [];
  const cache = new Map(prior.map((entry) => [entry.sha, known[entry.path]]));
  const result: Record<string, string> = Object.create(null);
  const queue = entries.slice();
  const load = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const hit = cache.get(item.sha);
      result[item.path] = hit === undefined ? await readFile(api, repo, item) : hit;
    }
  };
  await Promise.all([load(), load(), load()]);
  checkFiles(result);
  requireThat(sameTree(await fullTree(result), entries));
  return result;
}
function initial(entries: BlobEntry[], parents: string[]) {
  requireThat(
    !parents.length && entries.length === 1 && entries[0].path === "README.md" && entries[0].size <= 16384,
    "policy",
  );
}
export async function confirmConnection({ api, owner, installation }: Connection, repo: Repo) {
  requireThat(
    selectedOwner(installation, repo) &&
      sameOwner(owner, operatorOf(repo)) &&
      sameOwner(await api.user(), owner),
    "account",
  );
  return api.confirm(repo, installation);
}
export async function selectedRepository(connection: Connection, name: string, expected?: string) {
  const {
    api,
    owner,
    installation: { organization },
  } = connection;
  const account = organization || owner;
  const raw = await api.get("/repos/" + login(account.login) + "/" + repoName(name));
  const repo = readRepo(raw, account, name, expected, organization ? owner : undefined);
  await confirmConnection(connection, repo);
  return repo;
}
export async function guidedTarget(connection: Connection, name: string): Promise<Target> {
  return initialTarget(connection, await selectedRepository(connection, name));
}
export async function documentTarget(connection: Connection, name: string): Promise<Target> {
  const { api, owner, installation } = connection;
  requireThat(
    !installation.organization && installation.contents === true && sameOwner(await api.user(), owner),
    "access",
  );
  const raw = await api.get("/repos/" + login(owner.login) + "/" + repoName(name));
  const repo = readRepo(raw, owner, name);
  return initialTarget(connection, await api.confirmDocuments(repo, installation));
}
async function initialTarget({ api, owner }: Connection, repo: Repo) {
  const parent = await head(api, repo);
  const { entries, parents } = await inspect(api, repo, parent);
  initial(entries, parents);
  const meta = await api.get(repoRoute(repo) + "/commits/" + parent);
  requireThat(meta.sha === parent && identifier(obj(meta.author).id) === owner.id, "account");
  return { repo, parent, readme: await readFile(api, repo, entries[0]) };
}

export async function prepareSave(
  base: Files,
  files: Files,
  owner: Owner,
  name: string,
  prior?: Revision,
  target?: Target,
): Promise<SaveIntent> {
  requireThat(!prior || !target);
  const repo = prior?.repo || target?.repo;
  const parent = prior?.head || target?.parent;
  if (repo) requireThat(sameOwner(owner, operatorOf(repo)) && name === repo.name, "account");
  const digest = await validateSource(base, files, prior?.files);
  return {
    key: operationId(),
    created: Date.now(),
    name: repoName(name),
    owner,
    digest,
    files,
    ...(repo ? { repo, parent } : {}),
  };
}

async function create(api: GitHub, intent: SaveIntent, remember: Write<SaveIntent>, purpose: Purpose) {
  const { owner, name, created } = intent;
  const marker = purpose === "app" ? description(intent.key) : documentMarker(intent.key);
  if (!intent.submitted) {
    const pending = { ...intent, submitted: true };
    // This write is a compare-and-set. It must finish before any external effect.
    await remember(pending);
    try {
      const raw = await api.post("/user/repos", {
        name: repoName(name),
        private: true,
        auto_init: true,
        description: marker,
      });
      const repo = readRepo(raw, owner, name);
      const bound = { ...pending, repo };
      await remember(bound);
      return bound;
    } catch (error) {
      if (error instanceof GitHubError && ["network", "provider"].includes(error.issue))
        throw new GitHubError("unconfirmed");
      throw error;
    }
  }
  // Reconcile only. Never retry create after a timeout or recover by name alone.
  const raw = await api.get("/repos/" + login(owner.login) + "/" + repoName(name));
  const repo = readRepo(raw, owner, name);
  const time = typeof raw.created_at === "string" ? Date.parse(raw.created_at) : NaN;
  requireThat(raw.description === marker && time >= created - 120000 && time <= created + 900000, "conflict");
  const bound = { ...intent, repo };
  await remember(bound);
  return bound;
}

export async function verifyRevision(connection: Connection, revision: Revision, base: Files) {
  requireThat((await validateSource(base, revision.files)) === revision.digest);
  await checkRemoteTree(connection, revision);
}

// Recheck an exact read-only import. Callers that can dispatch a job must
// always use verifyRevision, which only accepts the current managed starter.
export async function verifyImport(
  connection: Connection,
  revision: Revision,
  base: Files,
  previous?: Files,
) {
  requireThat((await validateSaved(base, revision.files, previous)) === revision.digest);
  await checkRemoteTree(connection, revision);
}
async function checkRemoteTree(connection: Connection, revision: Revision) {
  const { repo, files, head: approved } = revision;
  await confirmConnection(connection, repo);
  requireThat((await head(connection.api, repo)) === sha(approved), "stale");
  const current = await inspect(connection.api, repo, approved);
  requireThat(sameTree(await fullTree(files), current.entries));
}

// Every checkpoint is safe to resume. There is no automatic create retry,
// force-push, silent file deletion or update of a repository discovered by name.
export async function save(
  connection: Connection,
  base: Files,
  prior: Revision | undefined,
  start: SaveIntent,
  remember: Write<SaveIntent>,
): Promise<Revision> {
  const { owner, installation } = connection;
  requireThat(installation.write, "access");
  const { files, digest } = start;
  requireThat((await validateSource(base, files, prior?.files)) === digest);
  if (prior) {
    requireThat(
      prior.repo.id === start.repo?.id &&
        start.parent === prior.head &&
        prior.repo.branch === start.repo?.branch &&
        sameOwner(prior.repo.owner, start.repo.owner) &&
        sameOwner(operatorOf(prior.repo), owner),
      "stale",
    );
    requireThat((await validateSaved(base, prior.files)) === prior.digest);
  }
  return { ...(await commitFiles(connection, prior, start, remember, "app")), files, digest };
}

// Start a new project with two Markdown files only. This returns a locator,
// never a managed Revision that could accidentally qualify for a workflow.
export async function saveDocuments(connection: Connection, start: SaveIntent, remember: Write<SaveIntent>) {
  requireThat(
    !connection.installation.organization &&
      !start.repo?.operator &&
      connection.installation.contents === true,
    "access",
  );
  checkFiles(start.files);
  requireThat(Object.keys(start.files).sort().join(",") === "AGENTS.md,BRIEF.md", "policy");
  for (const text of Object.values(start.files)) {
    requireThat(text.length > 0 && text.length <= 24000 && !/\r/.test(text), "policy");
    reviewText(text, "prose");
  }
  requireThat((await documentDigest(start.files)) === start.digest);
  return commitFiles(connection, undefined, start, remember, "documents");
}

async function commitFiles(
  connection: Connection,
  prior: Revision | undefined,
  start: SaveIntent,
  remember: Write<SaveIntent>,
  purpose: Purpose,
): Promise<Pick<Revision, "repo" | "head">> {
  const { api, owner, installation } = connection;
  const { files, digest } = start;
  const documents = purpose === "documents";
  confirmId(start.key);
  if (!start.repo)
    requireThat(!installation.organization && (installation.create || start.submitted), "access");
  requireThat(sameOwner(start.owner, owner) && sameOwner(await api.user(), owner), "account");
  let state = start.repo ? start : await create(api, start, remember, purpose);
  requireThat(
    state.repo &&
      sameOwner(operatorOf(state.repo), owner) &&
      state.repo.name.toLowerCase() === repoName(state.name).toLowerCase(),
    "account",
  );
  const repo = documents
    ? await api.confirmDocuments(state.repo, installation)
    : await api.confirm(state.repo, installation);
  const route = repoRoute(repo);
  const observed = await head(api, repo);
  const parent = sha(state.parent || observed);
  requireThat(observed === parent || observed === state.candidate, "stale");
  const expected = await inspect(api, repo, parent);
  if (prior) {
    // The validated release permits manual workflows only. Any additional
    // automation, protected-file change or executable bit fails closed.
    requireThat(sameTree(expected.entries, await fullTree(prior.files)), "stale");
    if (prior.digest === digest) return prior;
  } else {
    initial(expected.entries, expected.parents);
    if (documents || repo.operator) {
      const meta = await api.get(route + "/commits/" + parent);
      requireThat(meta.sha === parent && identifier(obj(meta.author).id) === owner.id, "account");
    }
  }
  if (!state.parent) {
    state = { ...state, parent };
    await remember(state);
  }
  const reviewed = await fullTree(files);
  if (documents) reviewed.push(...expected.entries); // Preserve the initial README exactly.
  let candidate = state.candidate;
  if (!candidate) {
    const before = prior?.files || {};
    const tree = changedPaths(before, files).map((path) => {
      requireThat(Object.hasOwn(files, path));
      return { path, mode: "100644", type: "blob", content: files[path] };
    });
    // GitHub writes UTF-8 content to blobs as part of one tree request. Avoid
    // dozens of parallel mutations. Compare all blob IDs before committing.
    const staged = await api.post(route + "/git/trees", { base_tree: expected.tree, tree });
    const id = sha(staged.sha);
    requireThat(sameTree(await readTree(api, repo, id), reviewed));
    const result = await api.post(route + "/git/commits", {
      message:
        (documents ? "Save reviewed SQL project brief (" : "Save reviewed SQL task board (") +
        confirmId(state.key) +
        ")",
      parents: [parent],
      tree: id,
    });
    candidate = sha(result.sha);
    state = { ...state, candidate };
    await remember(state);
  }
  const commit = await inspect(api, repo, candidate);
  requireThat(
    commit.parents.length === 1 && commit.parents[0] === parent && sameTree(commit.entries, reviewed),
  );
  const current = await head(api, repo);
  if (current !== candidate) {
    requireThat(current === parent, "stale");
    await api.request("PATCH", route + "/git/refs/" + refPath(repo), { sha: candidate, force: false });
  }
  requireThat((await head(api, repo)) === candidate, "stale");
  return { repo, head: candidate };
}
