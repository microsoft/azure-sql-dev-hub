import {
  parse,
  release,
  sha256,
  type AgentOperation,
  type AgentRequest,
  type Files,
} from "../contracts/index.ts";
import { requireThat, repoUrl, operatorOf, type Repo } from "../github/api.ts";
import { operationId, type Revision } from "../github/repository.ts";
import { requestPath, reviewText } from "../github/source.ts";

export type Provider = AgentRequest["provider"];
export interface Brief {
  goal: string;
  acceptance: string;
  scope: AgentRequest["scope"];
  provider: Provider;
}
export interface Prepared {
  request: AgentRequest;
  text: string;
  path: string;
  record: string;
  files: Files;
}

export const dueSoon: Brief = {
  goal: "Add a Due soon view for unfinished tasks due today through day six. Keep the board as the default, preserve project and member filters, and let me open each task.",
  acceptance:
    "With today fixed at 2027-03-15, include unfinished tasks due March 15 and 21. Exclude March 14, March 22, completed tasks and unscheduled tasks. Sort by date and then task ID. Show an empty state and a keyboard-accessible way back to the board. Changing views must leave task data unchanged.",
  provider: "github",
  scope: "ui",
};
export const names: Record<Provider, string> = {
  github: "Choose an agent on GitHub",
  "github-copilot": "GitHub Copilot",
  claude: "Claude Code on the web",
  codex: "Codex in ChatGPT",
  manual: "Copy task for another tool",
};
export function cleanText(input: string) {
  const text = input.trim().replaceAll("\r\n", "\n").normalize("NFC");
  requireThat(
    text.length >= 5 &&
      text.length <= 2000 &&
      text.isWellFormed() &&
      !/[\p{Cf}\u0000-\u0009\u000b-\u001f]/u.test(text),
    "invalid",
  );
  reviewText(text, "prose");
  return text;
}
export const requestFile = (id: string) => ".azuresql/requests/" + id + ".json";
export function document(brief: Brief, id: string) {
  requireThat(requestPath.test(requestFile(id)));
  return [
    "# Task board change · " + id,
    "",
    "## Goal",
    "",
    cleanText(brief.goal),
    "",
    "## Acceptance examples",
    "",
    cleanText(brief.acceptance),
    "",
    "## Current behavior and limits",
    "",
    "Use the existing React task board and typed data client. Preserve the board, list, people, filters and task editing. Keep the design system, keyboard support and sample mode.",
    "",
    "Change only files under dab/ui/src/components and dab/ui/src/screens (except Verify.tsx), dab/ui/src/theme.css and new tests/agent-*.test.ts files.",
    brief.scope === "ui"
      ? "Do not change the data model, API, SQL or generated files."
      : "You may also append one nullable task field in model/app.json. Do not edit generated files or SQL. The workspace will regenerate them for review.",
    "Keep dependencies, authentication, grants, workflows, deploy scripts, instructions, fixtures and request records unchanged. If the request cannot fit, explain the gap. Do not deploy or request Azure credentials.",
    "",
    "## Return",
    "",
    "Follow AGENTS.md, run the documented non-cloud checks and add focused tests. Report checks skipped and any remaining concerns. Open a draft pull request with " +
      id +
      " in the title or description. Leave review and merge to the owner.",
    "",
  ].join("\n");
}
export async function prepare(
  saved: Revision,
  brief: Brief,
  key = operationId(),
  time = new Date().toISOString(),
): Promise<Prepared> {
  const requestId = "rq_" + key;
  const path = requestFile(requestId);
  requireThat(!Object.hasOwn(saved.files, path), "conflict");
  const text = document(brief, requestId);
  const request = parse("AgentRequest", {
    schema: 1,
    requestId,
    repoId: saved.repo.id,
    release,
    baseBranch: saved.repo.branch,
    baseSha: saved.head,
    briefDigest: await sha256(text),
    provider: brief.provider,
    actor: operatorOf(saved.repo).id,
    scope: brief.scope,
    confirmedAt: time,
    costDisclosure: "1",
  });
  const record = JSON.stringify(request, null, 2) + "\n";
  return { request, text, path, record, files: { ...saved.files, "BRIEF.md": text, [path]: record } };
}
export async function currentRequest(saved: Revision): Promise<AgentRequest | undefined> {
  const text = saved.files["BRIEF.md"];
  const digest = await sha256(text);
  const matches = Object.keys(saved.files)
    .filter((p) => requestPath.test(p))
    .map((p) => parse("AgentRequest", JSON.parse(saved.files[p])))
    .filter((r) => r.briefDigest === digest);
  if (!matches.length) return;
  requireThat(matches.length === 1);
  const request = matches[0];
  requireThat(
    request.repoId === saved.repo.id &&
      request.actor === operatorOf(saved.repo).id &&
      request.baseBranch === saved.repo.branch &&
      text.startsWith("# Task board change · " + request.requestId + "\n") &&
      Object.hasOwn(saved.files, requestFile(request.requestId)),
    "account",
  );
  return request;
}
export function initialOperation(request: AgentRequest, head: string): AgentOperation {
  return parse("AgentOperation", {
    schema: 1,
    requestId: request.requestId,
    repoId: request.repoId,
    baseSha: head,
    provider: request.provider,
    launchMode: request.provider === "github-copilot" ? "direct" : "guided",
    state: "prepared",
    observedAt: new Date().toISOString(),
    source: "local",
    retry: "none",
  });
}
export function pointer(request: AgentRequest) {
  return (
    "Read BRIEF.md and AGENTS.md. Implement " +
    request.requestId +
    " within its scope. Add tests and return a draft pull request with the request ID. Do not deploy."
  );
}

// Links use a short pointer. The actual request and source stay out of URLs.
export function guidedLink(repo: Repo, request: AgentRequest, shareRepo: boolean) {
  requireThat(request.repoId === repo.id && request.actor === operatorOf(repo).id, "account");
  const base = repoUrl(repo);
  switch (request.provider) {
    case "github":
      return base + "/agents";
    case "claude": {
      const url = new URL("https://claude.ai/code");
      if (shareRepo) url.searchParams.set("repositories", repo.owner.login + "/" + repo.name);
      url.searchParams.set("prompt", pointer(request));
      return url.href;
    }
    case "codex":
      return "https://chatgpt.com/codex";
    default:
      return undefined;
  }
}
export function issueLink(repo: Repo, request: AgentRequest) {
  requireThat(request.repoId === repo.id && request.actor === operatorOf(repo).id, "account");
  const url = new URL(repoUrl(repo) + "/issues/new");
  url.searchParams.set("title", "Task board change " + request.requestId);
  url.searchParams.set("body", pointer(request));
  return url.href;
}
