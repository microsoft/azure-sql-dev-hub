import { type Files, type AgentRequest, type Proposal } from "../contracts/index.ts";
import { exampleEdits } from "../compiler/examples.ts";
import { simulatedExample } from "../agent-handoff/examples.ts";
import { type GitHub, requireThat } from "../github/api.ts";
import { type Revision } from "../github/repository.ts";
import { commitFiles, contents, providers, simulatedOwner, type Repository, type World } from "./github.ts";

export interface MockTask {
  id: string;
  name: string;
  state: string;
  created_at: string;
  html_url: string;
  creator: { id: number };
  creator_type: string;
  repository: { id: number };
  owner: { id: number };
}
export interface MockPull {
  number: number;
  title: string;
  body: string;
  html_url: string;
  base: { repo: Repository["meta"]; ref: string; sha: string };
  head: { repo: Repository["meta"]; ref: string; sha: string };
  draft: boolean;
  state: string;
  merged: boolean;
  mergeable_state: string;
  merge_commit_sha?: string;
  merged_at?: string;
  merged_by?: typeof simulatedOwner;
}
const url = (repo: Repository) => "https://github.com/" + repo.meta.owner.login + "/" + repo.meta.name;
const reject = (status = 404) => Response.json({}, { status });
export function agentEndpoint(
  world: World,
  method: string,
  path: string,
  data: Record<string, unknown>,
  now: () => number,
  delay: number,
) {
  const [, prefix, login, name, ...parts] = path.replace(/^\/agents\/repos\//, "/agents/").split("/");
  if (!name || !login) return;
  const repo = world.repos.find((r) => r.meta.owner.login === login && r.meta.name === name);
  if (!repo) return;
  const action = parts.join("/");
  repo.pulls ??= [];
  repo.tasks ??= [];
  if (prefix === "agents" && parts[0] === "tasks") {
    if (method === "POST") {
      if (
        data.base_ref !== repo.meta.default_branch ||
        data.create_pull_request !== true ||
        typeof data.prompt !== "string"
      )
        return reject(422);
      const id = crypto.randomUUID();
      const task: MockTask = {
        id,
        name: data.prompt,
        state: "queued",
        created_at: new Date(now()).toISOString(),
        html_url: url(repo) + "/copilot/tasks/" + id,
        creator: simulatedOwner,
        creator_type: "user",
        repository: { id: repo.meta.id },
        owner: repo.meta.owner,
      };
      repo.tasks.push(task);
      return Response.json(task, { status: 201 });
    }
    if (!parts[1]) return Response.json({ tasks: repo.tasks });
    const task = repo.tasks.find((t) => t.id === parts[1]);
    if (!task) return reject();
    const elapsed = now() - Date.parse(task.created_at);
    const state =
      task.state === "queued"
        ? elapsed >= delay * 2
          ? "completed"
          : elapsed >= delay
            ? "in_progress"
            : "queued"
        : task.state;
    return Response.json({
      ...task,
      state,
      artifacts: [{ provider: "github", type: "pull", data: { id: 7403 } }],
    });
  }
  if (prefix !== "repos") return;
  if (action === "actions/runs" && method === "GET")
    return Response.json({ total_count: 0, workflow_runs: [] });
  if (parts[0] === "pulls") {
    if (parts.length === 1 && method === "GET") return Response.json(repo.pulls.slice(-25).reverse());
    const pull = repo.pulls.find((p) => p.number === Number(parts[1]));
    if (pull && parts[2] === "reviews" && method === "GET") return Response.json([]);
    return pull ? Response.json(pull) : reject();
  }
  if (parts[0] === "compare") {
    const [base, head] = parts[1].split("...");
    let current = head;
    for (let i = 0; i < 20 && repo.commits[current]; i++) {
      current = repo.commits[current].parents[0]?.sha;
      if (current === base) return Response.json({ status: "ahead", merge_base_commit: { sha: base } });
    }
    return Response.json({ status: "diverged", merge_base_commit: { sha: repo.head } });
  }
  const pull = repo.pulls.find((p) => action.endsWith("/heads/" + p.head.ref));
  if (!pull) return;
  if (action === "git/ref/heads/" + pull.head.ref)
    return Response.json({
      ref: "refs/heads/" + pull.head.ref,
      object: { sha: pull.head.sha, type: "commit" },
    });
  if (action === "git/refs/heads/" + pull.head.ref && method === "PATCH") {
    if (
      typeof data.sha !== "string" ||
      data.force !== false ||
      repo.commits[data.sha]?.parents[0]?.sha !== pull.head.sha
    )
      return reject(409);
    pull.head.sha = data.sha;
    return Response.json({ object: { sha: data.sha } });
  }
}

export function example(files: Files, scope: AgentRequest["scope"]) {
  return exampleEdits(files, scope === "add-field" ? "reference" : "soon");
}

function context(api: GitHub, saved: Revision) {
  const provider = providers.get(api);
  const repo = provider?.world.repos.find((r) => String(r.meta.id) === saved.repo.id);
  requireThat(provider && api.simulation && repo && repo.head === saved.head, "stale");
  return { repo, commit: () => provider.persist?.(provider.world) };
}
export async function examplePull(api: GitHub, saved: Revision, request: AgentRequest, patch?: Files) {
  const { repo, commit } = context(api, saved);
  const existing = repo.pulls.find((p) => p.title.includes(request.requestId));
  if (existing) return existing.number;
  const number = repo.pulls.length + 1;
  const files = patch || exampleEdits(contents(repo), simulatedExample(saved.files, request));
  const sha = await commitFiles(repo, files, [saved.head], "Propose " + request.requestId);
  repo.pulls.push({
    number,
    title: "Task board proposal " + request.requestId,
    body: "Fixture changes",
    html_url: url(repo) + "/pull/" + number,
    state: "open",
    merged: false,
    draft: true,
    mergeable_state: "clean",
    base: { repo: repo.meta, sha: saved.head, ref: repo.meta.default_branch },
    head: { repo: repo.meta, ref: "demo/" + request.requestId, sha },
  });
  await commit();
  return number;
}
export async function exampleMerge(api: GitHub, saved: Revision, proposal: Proposal) {
  const { repo, commit } = context(api, saved);
  const pull = repo.pulls.find((p) => p.number === proposal.number);
  requireThat(
    pull &&
      pull.state === "open" &&
      !pull.merged &&
      pull.mergeable_state !== "blocked" &&
      pull.mergeable_state !== "dirty" &&
      proposal.reviewedSha === pull.head.sha &&
      saved.head === pull.base.sha,
    "stale",
  );
  const sha = await commitFiles(
    repo,
    contents(repo, pull.head.sha),
    [saved.head],
    "Squash merge #" + pull.number,
  );
  Object.assign(pull, {
    merged: true,
    draft: false,
    state: "closed",
    merged_at: new Date().toISOString(),
    merged_by: simulatedOwner,
    merge_commit_sha: sha,
  });
  repo.head = sha;
  await commit();
  return sha;
}
