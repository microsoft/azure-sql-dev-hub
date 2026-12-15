import { canonical, digest, is, type Files, type PublishPlan } from "../contracts/index.ts";
import { GitHub, GitHubError, operatorOf, repoRoute, repoUrl, sha, type Repo } from "../github/api.ts";
import { head, inspect, readFiles, readTree } from "../github/repository.ts";
import { fullTree, sameTree } from "../github/source.ts";
import { ensure, record, uuid, type Data } from "./arm.ts";
import { admissionKey, type Access, type History, type Published } from "./plan.ts";
import { addresses } from "./inventory.ts";

// An orphan history branch never changes the verified application tree. One
// snapshot per Git commit keeps the current lookup bounded. The older commits
// retain prior records. History is evidence to reconcile, never an authority.
export const historyBranch = "sql-app-releases";
export const ledgerPath = "release.json";
const receiptPath = ".azuresql/receipt.json";
export const historyUrl = (repo: Repo) => repoUrl(repo) + "/tree/" + historyBranch;
export interface Intent {
  schema: 1;
  plan: PublishPlan;
  access: Access;
  history: History;
  admissionKey: string;
}
export type Snapshot = Intent & { outcome?: Published; abandoned?: true; retired?: true };
export interface Ledger {
  commit: string;
  snapshot: Snapshot;
}
function object(input: unknown, required: string[], optional: string[] = []): Data {
  const value = record(input, "history");
  ensure(
    required.every((k) => Object.hasOwn(value, k)) &&
      Object.keys(value).every((k) => required.includes(k) || optional.includes(k)),
    "history",
  );
  return value;
}
function hash(value: unknown) {
  return typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value);
}
function guid(input: unknown) {
  ensure(uuid(input) === input, "history");
}
function operation(value: unknown) {
  ensure(typeof value === "string" && /^[a-f0-9]{32}$/.test(value), "history");
}
function access(input: unknown) {
  const value = object(input, ["clientId", "principalId", "setup", "roleId", "assignment"]);
  operation(value.setup);
  for (const key of ["clientId", "principalId", "roleId", "assignment"]) guid(value[key]);
  ensure(value.clientId !== value.principalId, "history");
  return value;
}
function plan(input: unknown, repo: Repo) {
  ensure(
    is("PublishPlan", input) &&
      input.repoId === repo.id &&
      input.githubOwnerId === repo.owner.id &&
      input.githubActorId === operatorOf(repo).id,
    "history",
  );
  addresses(input);
  ensure(
    !!input.previousDigest === (input.mode !== "create") &&
      !!input.rollbackDigest === (input.mode === "rollback"),
    "history",
  );
  return input;
}
export function published(input: unknown, repo: Repo, simulation: boolean): Published {
  const value = object(input, ["plan", "receipt", "access", "evidence"]);
  const checked = plan(value.plan, repo);
  const grant = access(value.access);
  const receipt = value.receipt;
  ensure(
    is("Receipt", receipt) &&
      receipt.repoId === repo.id &&
      receipt.operationId === checked.operationId &&
      receipt.environment === (simulation ? "simulation" : "azure") &&
      Number.isFinite(Date.parse(receipt.observedAt)) &&
      (checked.mode === "rollback" || (receipt.sha === checked.sha && receipt.digest === checked.digest)),
    "history",
  );
  const evidence = object(value.evidence, [
    "setup",
    "runtime",
    "databaseId",
    "appCreated",
    "origin",
    "configDigest",
    "columnCount",
    "archiveDigest",
  ]);
  ensure(
    evidence.setup === grant.setup &&
      hash(evidence.configDigest) &&
      checked.archiveDigest === evidence.archiveDigest &&
      typeof evidence.columnCount === "number" &&
      Number.isInteger(evidence.columnCount) &&
      evidence.columnCount >= 0 &&
      evidence.columnCount <= 12 &&
      typeof evidence.appCreated === "string" &&
      evidence.appCreated.length <= 48 &&
      Number.isFinite(Date.parse(evidence.appCreated)) &&
      typeof evidence.origin === "string" &&
      /^https:\/\/[a-z0-9.-]{3,253}$/.test(evidence.origin),
    "history",
  );
  guid(evidence.databaseId);
  const runtime = object(evidence.runtime, ["clientId", "principalId"]);
  guid(runtime.clientId);
  guid(runtime.principalId);
  return input as Published;
}
export async function snapshot(input: unknown, repo: Repo, simulation: boolean): Promise<Snapshot> {
  const value = object(
    input,
    ["schema", "plan", "history", "access", "admissionKey"],
    ["outcome", "abandoned", "retired"],
  );
  const checked = plan(value.plan, repo);
  ensure(
    value.schema === 1 &&
      value.admissionKey === admissionKey(checked.operationId) &&
      (!Object.hasOwn(value, "retired") ||
        (value.retired === true && !!(value.outcome || value.abandoned))) &&
      (!Object.hasOwn(value, "abandoned") || (value.abandoned === true && !value.outcome)),
    "history",
  );
  const identity = access(value.access);
  const history = object(value.history, [], ["current", "rollback"]);
  const current = Object.hasOwn(history, "current")
    ? published(history.current, repo, simulation)
    : undefined;
  const rollback = Object.hasOwn(history, "rollback")
    ? published(history.rollback, repo, simulation)
    : undefined;
  ensure(
    identity.setup === (current?.evidence.setup || checked.operationId) &&
      checked.previousDigest === (current ? await digest(current) : undefined) &&
      checked.rollbackDigest === (rollback ? await digest(rollback) : undefined),
    "history",
  );
  if (rollback) ensure(current && current.plan.previousDigest === checked.rollbackDigest, "history");
  if (Object.hasOwn(value, "outcome")) {
    const result = published(value.outcome, repo, simulation);
    ensure(
      canonical(result.plan) === canonical(checked) &&
        canonical(result.access) === canonical(identity) &&
        result.receipt.previousAppVersionId === current?.receipt.activeAppVersionId &&
        result.receipt.previousDeploymentId === current?.receipt.activeDeploymentId,
      "history",
    );
    if (rollback)
      ensure(
        result.receipt.sha === rollback.receipt.sha &&
          result.receipt.digest === rollback.receipt.digest &&
          result.receipt.activeAppVersionId === rollback.receipt.activeAppVersionId,
        "history",
      );
  }
  return input as Snapshot;
}
function content(data: Snapshot): Files {
  return {
    [ledgerPath]: canonical(data) + "\n",
    ...(data.outcome && !data.retired ? { [receiptPath]: canonical(data.outcome.receipt) + "\n" } : {}),
  };
}
export function releaseIntent(plan: PublishPlan, access: Access, history: History): Intent {
  return { schema: 1, plan, access, history, admissionKey: admissionKey(plan.operationId) };
}
export function pending(entry: Ledger) {
  return !entry.snapshot.outcome && !entry.snapshot.abandoned;
}
export function recent(entry?: Ledger): History {
  if (!entry || entry.snapshot.retired) return {};
  const { outcome, history } = entry.snapshot;
  if (!outcome) return history.current ? { current: history.current } : {};
  return { current: outcome, ...(history.current ? { rollback: history.current } : {}) };
}

export async function readLedger(api: GitHub, repo: Repo): Promise<Ledger | undefined> {
  ensure(repo.branch !== historyBranch, "history");
  let commit: string;
  try {
    commit = await head(api, { ...repo, branch: historyBranch });
  } catch (e) {
    if (e instanceof GitHubError && e.issue === "missing") return;
    throw e;
  }
  const { entries } = await inspect(api, repo, commit);
  ensure(
    entries.length <= 2 &&
      entries.every((e) => [ledgerPath, receiptPath].includes(e.path) && e.size <= 65536),
    "history",
  );
  const files = await readFiles(api, repo, entries, {});
  let value: unknown;
  try {
    value = JSON.parse(files[ledgerPath]);
  } catch {
    ensure(false, "history");
  }
  const verified = await snapshot(value, repo, api.simulation);
  ensure(canonical(content(verified)) === canonical(files), "history");
  return { commit, snapshot: verified };
}

async function append(api: GitHub, repo: Repo, expected: Ledger | undefined, data: Snapshot) {
  const next = await snapshot(data, repo, api.simulation);
  const current = await readLedger(api, repo);
  // A prior commit may have succeeded before its response was lost.
  if (current && canonical(current.snapshot) === canonical(next)) return current;
  ensure(
    current?.commit === expected?.commit && (!current || canonical(current) === canonical(expected)),
    "stale",
  );
  const route = repoRoute(repo);
  const files = content(next);
  const tree = Object.entries(files).map(([path, content]) => ({
    path,
    mode: "100644",
    type: "blob",
    content,
  }));
  const staged = sha((await api.post(route + "/git/trees", { tree })).sha);
  const reviewed = await fullTree(files);
  ensure(sameTree(await readTree(api, repo, staged), reviewed), "history");
  const parents = current ? [current.commit] : [];
  const title = next.retired ? "Retire" : next.outcome ? "Record" : next.abandoned ? "Close" : "Review";
  const commit = sha(
    (
      await api.post(route + "/git/commits", {
        tree: staged,
        parents,
        message: title + " SQL app release " + next.plan.operationId,
      })
    ).sha,
  );
  const saved = await inspect(api, repo, commit);
  ensure(canonical(saved.parents) === canonical(parents) && sameTree(saved.entries, reviewed), "history");
  if (current)
    await api.request("PATCH", route + "/git/refs/heads/" + historyBranch, { sha: commit, force: false });
  else await api.post(route + "/git/refs", { ref: "refs/heads/" + historyBranch, sha: commit });
  const confirmed = await readLedger(api, repo);
  ensure(confirmed?.commit === commit && canonical(confirmed.snapshot) === canonical(next), "stale");
  return confirmed;
}

// Called by the owner client after plan approval, before dispatch.
export async function recordIntent(api: GitHub, repo: Repo, expected: Ledger | undefined, data: Intent) {
  const latest = recent(expected);
  ensure(!expected || !pending(expected), "pending");
  ensure(
    !("outcome" in data || "abandoned" in data || "retired" in data) &&
      data.plan.previousDigest === (latest.current ? await digest(latest.current) : undefined),
    "history",
  );
  if (data.history.rollback)
    ensure(latest.rollback && (await digest(latest.rollback)) === data.plan.rollbackDigest, "history");
  return append(api, repo, expected, data);
}
// Called by a separate job with repository write permission and no OIDC.
export function recordResult(api: GitHub, repo: Repo, before: Ledger, outcome: Published) {
  ensure(pending(before), "history");
  return append(api, repo, before, { ...before.snapshot, outcome });
}
export function closeIntent(api: GitHub, repo: Repo, before: Ledger) {
  ensure(pending(before), "history");
  return append(api, repo, before, { ...before.snapshot, abandoned: true });
}

// Retirement is a new commit. Keep the last receipt in Git history and
// reject an unconfirmed release. The caller must check the group is gone.
export function retire(api: GitHub, repo: Repo, before: Ledger) {
  ensure(!pending(before), "pending");
  return append(api, repo, before, { ...before.snapshot, retired: true });
}
