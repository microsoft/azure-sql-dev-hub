// Loopback only. Exercise the regular REST client and persist provider state
// independently from the workspace journal. No outbound requests or credentials.
import { agentEndpoint, type MockPull, type MockTask } from "./requests.ts";
import type { Files } from "../contracts/index.ts";
import { GitHub, apiVersion } from "../github/api.ts";
import { blobId, fullTree, snapshotDigest } from "../github/source.ts";
import { deploySteps } from "../github/job-progress.ts";
import { checkSteps } from "../github/actions.ts";
import type { GitHubGrant } from "../github/auth.ts";

export const simulatedOwner = { login: "demo-owner", id: 41, type: "User" };
export const simulatedOrg = { login: "demo-team", id: 57, type: "Organization" };
export const pilotName = "team-pilot";
const fake = "local-placeholder";
export const simulatedGrant = (): GitHubGrant => ({ token: fake, expiresAt: Date.now() + 1800000 });
export const simulatedSlug = "sql-app-workspace-demo";
const workflowId = 201;
type Commit = { sha: string; tree: { sha: string }; parents: { sha: string }[]; message: string };
export interface MockRun {
  id: number;
  started: number;
  inputs?: Record<string, string>;
  approval?: string;
  display_title: string;
  workflow_id: number;
  path: string;
  event: string;
  head_sha: string;
  head_branch: string;
  repository: { id: number };
  head_repository: { id: number };
  actor: typeof simulatedOwner;
  triggering_actor: typeof simulatedOwner;
  run_attempt: number;
  conclusion: string | null;
  status: string;
}
export interface Repository {
  meta: {
    id: number;
    name: string;
    owner: typeof simulatedOwner;
    default_branch: string;
    private: boolean;
    visibility: string;
    permissions: { push: boolean };
    description: string;
    created_at: string;
  };
  head: string;
  commits: Record<string, Commit>;
  trees: Record<string, Files>;
  runs: MockRun[];
  ledger?: string;
  pulls: MockPull[];
  tasks: MockTask[];
}
export interface World {
  next: number;
  repos: Repository[];
}
export const newWorld = (): World => ({ next: 1000, repos: [] });
const reply = (value: unknown, status = 200) => Response.json(value, { status });
const reject = (status = 404) => reply({}, status);
const encoder = new TextEncoder();
function base64(data: string) {
  const bytes = encoder.encode(data);
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}
// Mock Git trees are immutable. Hash each recorded tree once per session,
// including after a simulated reload. Blob reads then reuse the same index.
const indexes = new WeakMap<Files, ReturnType<typeof fullTree>>();
function index(files: Files) {
  const cached = indexes.get(files);
  if (cached) return cached;
  const next = fullTree(files);
  indexes.set(files, next);
  return next;
}
async function addTree(repo: Repository, files: Files) {
  const id = await blobId(JSON.stringify(await index(files)));
  repo.trees[id] = files;
  return id;
}
async function addCommit(repo: Repository, tree: string, parents: string[], message: string) {
  const id = await blobId(JSON.stringify([tree, parents, message]));
  const commit = { sha: id, tree: { sha: tree }, parents: parents.map((sha) => ({ sha })), message };
  repo.commits[id] = commit;
  return commit;
}
export async function commitFiles(
  repo: Repository,
  files: Files,
  parents = [repo.head],
  message = "Reviewed update",
) {
  return (await addCommit(repo, await addTree(repo, files), parents, message)).sha;
}
export const contents = (repo: Repository, sha = repo.head) => repo.trees[repo.commits[sha].tree.sha];
export async function initRepo(world: World, name: string, description = "", created = Date.now()) {
  const repo: Repository = {
    meta: {
      id: world.next++,
      name,
      owner: simulatedOwner,
      private: true,
      visibility: "private",
      description,
      default_branch: "trunk",
      created_at: new Date(created).toISOString(),
      permissions: { push: true },
    },
    head: "",
    commits: {},
    trees: {},
    runs: [],
    pulls: [],
    tasks: [],
  };
  repo.head = await commitFiles(repo, { "README.md": "# " + name + "\n" }, [], "Initial commit");
  world.repos.push(repo);
  return repo;
}

export async function ensurePilot(world: World) {
  if (world.repos.some((item) => item.meta.owner.id === simulatedOrg.id)) return;
  const sample = await initRepo(world, pilotName);
  sample.meta.owner = simulatedOrg;
}

export interface Scenario {
  world?: World;
  persist?: (world: World) => Promise<void>;
  now?: () => number;
  delay?: number;
  intercept?: (method: string, path: string, response: Response) => Promise<Response> | Response;
}
export const providers = new WeakMap<GitHub, { world: World; persist?: Scenario["persist"] }>();
export function simulation({
  world = newWorld(),
  persist,
  now = Date.now,
  delay = 1200,
  intercept,
}: Scenario = {}) {
  const send: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (
      url.origin !== "https://api.github.com" ||
      headers.get("authorization") !== "Bearer " + fake ||
      headers.get("x-github-api-version") !== apiVersion ||
      init?.redirect !== "error" ||
      init?.credentials !== "omit"
    )
      return reject(401);
    const method = init?.method || "GET";
    const path = decodeURIComponent(url.pathname);
    const data = JSON.parse(String(init?.body || "{}"));
    const route = async () => {
      if (path === "/user") return reply(simulatedOwner);
      if (path === "/user/installations")
        return reply({
          installations: [simulatedOwner, simulatedOrg].map((account, index) => ({
            id: 30 + index,
            account,
            repository_selection: "selected",
            app_slug: simulatedSlug,
            permissions: {
              ...(index === 0 ? { administration: "write" } : {}),
              contents: "write",
              workflows: "write",
              actions: "write",
              pull_requests: "read",
              agent_tasks: "write",
            },
          })),
        });
      if (path === "/user/installations/30/repositories" || path === "/user/installations/31/repositories") {
        const account = path.includes("/30/") ? simulatedOwner : simulatedOrg;
        return reply({
          repositories: world.repos.filter((r) => r.meta.owner.id === account.id).map((r) => r.meta),
        });
      }
      if (path === "/user/repos" && method === "POST") {
        if (
          !data.private ||
          !data.auto_init ||
          world.repos.some(
            (r) =>
              r.meta.owner.id === simulatedOwner.id && r.meta.name.toLowerCase() === data.name.toLowerCase(),
          )
        )
          return reject(422);
        return reply((await initRepo(world, data.name, data.description, now())).meta, 201);
      }
      const agent = agentEndpoint(world, method, path, data, now, delay);
      if (agent) return agent;
      const [, prefix, account, name, ...parts] = path.split("/");
      if (prefix !== "repos" || !account || !name) return reject();
      const repo = world.repos.find(
        (r) => r.meta.owner.login === account && r.meta.name.toLowerCase() === name.toLowerCase(),
      );
      if (!repo) return reject();
      const { id, default_branch: branch } = repo.meta;
      const action = parts.join("/");
      if (!action) return reply(repo.meta);
      const ledger = "refs/heads/sql-app-releases";
      if (action === "git/ref/heads/sql-app-releases" && repo.ledger)
        return reply({ ref: ledger, object: { sha: repo.ledger, type: "commit" } });
      if (action === "git/refs" && method === "POST") {
        if (data.ref !== ledger || repo.ledger || !repo.commits[data.sha]) return reject(422);
        repo.ledger = data.sha;
        return reply({ ref: ledger, object: { sha: repo.ledger, type: "commit" } }, 201);
      }
      if (action === "git/refs/heads/sql-app-releases" && method === "PATCH") {
        if (!repo.ledger || data.force !== false || repo.commits[data.sha]?.parents[0]?.sha !== repo.ledger)
          return reject(409);
        repo.ledger = data.sha;
        return reply({ ref: ledger, object: { sha: repo.ledger, type: "commit" } });
      }
      if (action === "git/ref/heads/" + branch)
        return reply({ ref: "refs/heads/" + branch, object: { sha: repo.head, type: "commit" } });
      if (action === "git/refs/heads/" + branch && method === "PATCH") {
        const commit = repo.commits[data.sha];
        if (data.force !== false || !commit || commit.parents[0]?.sha !== repo.head) return reject(409);
        repo.head = data.sha;
        return reply({ object: { sha: repo.head } });
      }
      if (action === "git/trees" && method === "POST") {
        const files = { ...repo.trees[data.base_tree] };
        if (data.base_tree !== undefined && !repo.trees[data.base_tree]) return reject(422);
        for (const item of data.tree) {
          if (item.mode !== "100644" || item.type !== "blob" || typeof item.content !== "string")
            return reject(422);
          files[item.path] = item.content;
        }
        return reply({ sha: await addTree(repo, files) }, 201);
      }
      if (action === "git/commits" && method === "POST") {
        if (!repo.trees[data.tree] || (data.parents.length && !repo.commits[data.parents[0]]))
          return reject(422);
        return reply(await addCommit(repo, data.tree, data.parents, data.message), 201);
      }
      const hash = parts[2];
      if (action.startsWith("commits/") && repo.commits[parts[1]])
        return reply({ sha: parts[1], author: simulatedOwner });
      if (action.startsWith("git/commits/") && repo.commits[hash]) return reply(repo.commits[hash]);
      if (action.startsWith("git/trees/") && repo.trees[hash] && url.searchParams.get("recursive") === "1")
        return reply({ sha: hash, truncated: false, tree: await index(repo.trees[hash]) });
      if (action.startsWith("git/blobs/")) {
        for (const files of Object.values(repo.trees).reverse()) {
          const hit = (await index(files)).find((entry) => entry.sha === hash);
          if (hit)
            return reply({ sha: hash, size: hit.size, encoding: "base64", content: base64(files[hit.path]) });
        }
      }
      if (["verify.yml", "deploy.yml"].includes(parts[2]) && action.startsWith("actions/workflows/")) {
        const isDeploy = parts[2] === "deploy.yml";
        const workflow = ".github/workflows/" + parts[2];
        const requestedId = isDeploy ? 202 : workflowId;
        if (!contents(repo)[workflow]) return reject();
        if (!parts[3]) return reply({ id: requestedId, state: "active", path: workflow });
        if (parts[3] === "dispatches" && method === "POST") {
          const { inputs, ref } = data;
          if (
            ref !== branch ||
            inputs.expected_sha !== repo.head ||
            inputs.snapshot_digest !== (await snapshotDigest(contents(repo)))
          )
            return reject(422);
          const run: MockRun = {
            id: world.next++,
            started: now(),
            display_title: (isDeploy ? "Deploy " : "Verify ") + inputs.publish_id,
            workflow_id: requestedId,
            ...(isDeploy ? { inputs } : {}),
            path: workflow,
            event: "workflow_dispatch",
            head_sha: repo.head,
            head_branch: branch,
            repository: { id },
            head_repository: { id },
            actor: simulatedOwner,
            triggering_actor: simulatedOwner,
            run_attempt: 1,
            status: isDeploy ? "waiting" : "queued",
            conclusion: null,
          };
          repo.runs.push(run);
          return reply({ workflow_run_id: run.id });
        }
        if (parts[3] === "runs") {
          const runs = repo.runs.filter(
            (run) =>
              run.workflow_id === requestedId &&
              run.head_sha === url.searchParams.get("head_sha") &&
              run.event === url.searchParams.get("event"),
          );
          return reply({ total_count: runs.length, workflow_runs: runs });
        }
      }
      if (action.startsWith("actions/runs/")) {
        const run = repo.runs.find((item) => item.id === Number(parts[2]));
        if (!run) return reject();
        if (run.inputs) {
          if (parts[3] === "attempts" && parts[4] === String(run.run_attempt) && parts[5] === "jobs") {
            const jobs = (["review", "deploy", "record"] as const)
              .slice(0, run.conclusion === "success" ? 3 : 2)
              .map((name, index) => {
                const status = name === "review" ? "completed" : run.status;
                const conclusion = name === "review" ? "success" : run.conclusion;
                return {
                  id: run.id * 10 + index,
                  run_id: run.id,
                  run_attempt: run.run_attempt,
                  head_sha: run.head_sha,
                  name: "deliver / " + name,
                  status,
                  conclusion,
                  steps: status === "waiting" ? [] : [{ name: deploySteps[name], status, conclusion }],
                };
              });
            return reply({ total_count: jobs.length, jobs });
          }
          if (parts[3] === "approvals")
            return reply(
              run.approval
                ? [
                    {
                      state: "approved",
                      comment: run.approval,
                      environments: [{ name: "sql-app-test" }],
                      user: { type: "User", id: 202 },
                    },
                  ]
                : [],
            );
          if (method === "POST" && parts[3] === "cancel" && !run.conclusion) {
            run.status = "completed";
            run.conclusion = "cancelled";
            return reply({}, 202);
          }
          return reply(run);
        }
        if (parts[3] === "attempts" && parts[4] === String(run.run_attempt) && parts[5] === "jobs") {
          const done = run.conclusion !== null || now() - run.started >= delay;
          return reply({
            total_count: 1,
            jobs: [
              {
                name: "verify",
                id: run.id * 10,
                run_id: run.id,
                run_attempt: run.run_attempt,
                head_sha: run.head_sha,
                started_at: new Date(run.started).toISOString(),
                completed_at: done ? new Date(run.started + delay).toISOString() : null,
                status: done ? "completed" : "in_progress",
                conclusion: done ? run.conclusion || "success" : null,
                steps: checkSteps.map((name, i) => ({
                  name,
                  status: done ? "completed" : i === 0 ? "in_progress" : "queued",
                  conclusion: done ? run.conclusion || "success" : null,
                })),
              },
            ],
          });
        }
        const done = now() - run.started >= delay;
        if (run.conclusion) return reply(run);
        return reply({
          ...run,
          status: done ? "completed" : "in_progress",
          conclusion: done ? "success" : null,
        });
      }
      return reject();
    };
    const response = await route();
    if (response.ok && method !== "GET" && persist) await persist(world);
    return intercept ? await intercept(method, path, response) : response;
  };
  const api = new GitHub(simulatedGrant(), send);
  providers.set(api, { world, persist });
  return { api, world, send };
}
