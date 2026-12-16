import type { AgentOperation, Proposal } from "../contracts/index.ts";
import { GitHubError, identifier, list, obj, repoRoute, requireThat, type Repo } from "../github/api.ts";
import { confirmConnection, type Connection, type Revision } from "../github/repository.ts";
import { pull, pullIdentity, pullNumber, PullStateError, requestFor } from "./proposal.ts";

export const recentLimit = 25;
export type Match = {
  number: number;
  head: string;
  status: "open" | "draft" | "closed" | "merged" | "different-base";
};

// An owner-triggered, bounded lookup. A task artifact ID is not a public PR
// number. Never attach a pull, change the repo or select the first match here.
export async function findPulls(connection: Connection, saved: Revision, op: AgentOperation) {
  const { repo } = saved;
  requireThat(connection.installation.pullRequests, "access");
  await requestFor(saved, op);
  await confirmConnection(connection, repo);
  const query = new URLSearchParams({
    state: "all",
    base: repo.branch,
    sort: "updated",
    direction: "desc",
    per_page: String(recentLimit),
  });
  const response = await connection.api.get(repoRoute(repo) + "/pulls?" + query);
  const page = list(response.items, recentLimit);
  const matches: Match[] = [];
  for (const entry of page) {
    try {
      const number = pullNumber(repo, String(entry.number));
      const result = pullIdentity(entry, repo, number, op);
      requireThat(entry.state === "open" || entry.state === "closed");
      if (matches.some((m) => m.number === number)) continue;
      const status =
        entry.state === "closed"
          ? typeof entry.merged_at === "string" && Number.isFinite(Date.parse(entry.merged_at))
            ? "merged"
            : "closed"
          : result.base !== op.baseSha
            ? "different-base"
            : entry.draft === true
              ? "draft"
              : "open";
      matches.push({ number, head: result.head, status });
    } catch (e) {
      // Unrelated, unmarked, malformed and fork-originated entries are not
      // candidates. Inspection repeats the checks and verifies the full tree.
      if (!(e instanceof GitHubError)) throw e;
    }
  }
  return { checked: new Date().toISOString(), matches, limited: page.length === recentLimit };
}

export type Reviews = { approved: number; changes: number };
export type Workflows = { success: number; pending: number; attention: number; other: number };
type Observation<T> = T | "limited" | "unavailable";
export interface Activity {
  checked: string;
  number: number;
  head: string;
  reviews: Observation<Reviews>;
  workflows: Observation<Workflows>;
}

// These counts describe observed actions, not the repo's required approvals.
// GitHub lists reviews in chronological order. A page at the cap may omit
// later dismissals, so it cannot supply a current summary.
function reviewCounts(repo: Repo, proposal: Proposal, raw: unknown): Observation<Reviews> {
  const rows = list(raw);
  if (rows.length === 100) return "limited";
  const target = "https://api.github.com" + repoRoute(repo) + "/pulls/" + proposal.number;
  const decisions = new Map<string, string>();
  for (const row of rows) {
    if (row.commit_id !== proposal.headSha || row.pull_request_url !== target || !row.user) continue;
    const user = obj(row.user);
    if (user.type !== "User") continue;
    if (row.state === "DISMISSED") decisions.delete(identifier(user.id));
    if (row.state !== "APPROVED" && row.state !== "CHANGES_REQUESTED") continue;
    if (typeof row.submitted_at !== "string" || !Number.isFinite(Date.parse(row.submitted_at))) continue;
    decisions.set(identifier(user.id), row.state);
  }
  const values = [...decisions.values()];
  const approved = values.filter((state) => state === "APPROVED").length;
  return { approved, changes: values.length - approved };
}

function workflowCounts(
  repo: Repo,
  proposal: Proposal,
  raw: Record<string, unknown>,
): Observation<Workflows> {
  const rows = list(raw.workflow_runs);
  if (raw.total_count !== rows.length || rows.length === 100) return "limited";
  const total: Workflows = { success: 0, pending: 0, attention: 0, other: 0 };
  const seen = new Set<string>();
  for (const row of rows) {
    if (
      row.event !== "pull_request" ||
      row.head_sha !== proposal.headSha ||
      !row.repository ||
      identifier(obj(row.repository).id) !== repo.id ||
      !Array.isArray(row.pull_requests)
    )
      continue;
    const linked = list(row.pull_requests).some((pr) => {
      if (pr.number !== proposal.number || !pr.head || !pr.base) return false;
      const head = obj(pr.head),
        base = obj(pr.base);
      return (
        head.sha === proposal.headSha &&
        base.ref === repo.branch &&
        !!head.repo &&
        !!base.repo &&
        identifier(obj(head.repo).id) === repo.id &&
        identifier(obj(base.repo).id) === repo.id
      );
    });
    if (!linked) continue;
    const id = identifier(row.id);
    if (seen.has(id)) continue;
    seen.add(id);
    if (row.status === "completed" && row.conclusion === "success") total.success++;
    else if (
      row.status === "action_required" ||
      row.conclusion === "action_required" ||
      row.status === "waiting"
    )
      total.attention++;
    else if (
      row.conclusion == null &&
      ["queued", "requested", "pending", "in_progress"].includes(String(row.status))
    )
      total.pending++;
    else total.other++;
  }
  return total;
}

async function observe<T>(work: () => Promise<Observation<T>>): Promise<Observation<T>> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof GitHubError && (e.issue === "denied" || e.issue === "missing")) return "unavailable";
    throw e;
  }
}

// Advisory only. Nothing from these read APIs enters the approval journal,
// deployment checks or a receipt. A changed head invalidates the observation.
export async function checkActivity(
  connection: Connection,
  saved: Revision,
  op: AgentOperation,
  proposal: Proposal,
): Promise<Activity> {
  const { repo } = saved;
  const { api, installation } = connection;
  requireThat(installation.pullRequests, "access");
  requireThat(proposal.repoId === repo.id && proposal.baseSha === saved.head, "stale");
  await requestFor(saved, op);
  await confirmConnection(connection, repo);
  const check = async () => {
    const current = await pull(connection, repo, op, proposal.number);
    if (current.head !== proposal.headSha) throw new PullStateError("head");
    return current;
  };
  const first = await check();
  const prefix = repoRoute(repo);
  const reviews = await observe<Reviews>(async () =>
    reviewCounts(
      repo,
      proposal,
      (await api.get(prefix + "/pulls/" + proposal.number + "/reviews?per_page=100")).items,
    ),
  );
  const workflows =
    installation.actionsRead || installation.actions
      ? await observe<Workflows>(async () =>
          workflowCounts(
            repo,
            proposal,
            await api.get(
              prefix + "/actions/runs?event=pull_request&head_sha=" + proposal.headSha + "&per_page=100",
            ),
          ),
        )
      : "unavailable";
  const latest = await check();
  if (first.branch !== latest.branch) throw new PullStateError("head");
  return {
    checked: new Date().toISOString(),
    number: proposal.number,
    head: proposal.headSha,
    reviews,
    workflows,
  };
}
