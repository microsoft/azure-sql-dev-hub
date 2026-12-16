import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import { starter } from "../../scripts/starter.ts";
import { currentRequest, type Provider } from "../../packages/agent-handoff/request.ts";
import { parse } from "../../packages/contracts/index.ts";
import { remoteRevision } from "../../packages/github/compare.ts";
import { examplePull, exampleMerge } from "../../packages/rehearsal/requests.ts";
import { contents, newWorld, simulation } from "../../packages/rehearsal/github.ts";

export const slug = "sql-workspace-example";
export function privateProject() {
  const world = newWorld();
  return simulation({
    world,
    delay: 0,
    async intercept(method, path, response) {
      if (method !== "GET") return response;
      if (path === "/user/installations") {
        const { installations } = await response.json();
        for (const item of installations) item.app_slug = slug;
        return Response.json({ installations });
      }
      const pr = world.repos[0]?.pulls[0];
      if (!pr) return response;
      if (path.endsWith("/pulls/1/reviews"))
        return Response.json([
          {
            user: { type: "User", id: 522, login: "private-reviewer" },
            state: "APPROVED",
            commit_id: pr.head.sha,
            submitted_at: new Date().toISOString(),
            pull_request_url: "https://api.github.com" + path.slice(0, -"/reviews".length),
            body: "private review text",
          },
        ]);
      if (path.endsWith("/actions/runs"))
        return Response.json({
          total_count: 1,
          workflow_runs: [
            {
              id: 775,
              head_sha: pr.head.sha,
              status: "waiting",
              conclusion: null,
              event: "pull_request",
              repository: pr.base.repo,
              pull_requests: [{ number: pr.number, head: pr.head, base: pr.base }],
            },
          ],
        });
      return response;
    },
  });
}

// The browser uses the packaged non-simulation UI. Playwright confines all
// GitHub REST calls to this synthetic repository. A separate provider actor
// contributes the PR and performs the owner merge outside the workspace.
export async function guidedReview(
  page: Page,
  app: ReturnType<typeof privateProject>,
  provider: Extract<Provider, "github" | "claude" | "codex">,
) {
  const repo = app.world.repos[0];
  const before = repo.head;
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Back to workspace").click();
  await button("Project").click();
  await button("Build with an agent").click();
  await expect(dialog.locator('option[value="github-copilot"]')).toHaveCount(0);
  await page.getByLabel("Where to work").selectOption(provider);
  await button("Review task").click();
  await expect(dialog.locator(".diff")).toContainText("Due soon");
  assert.equal(repo.head, before);
  await page.getByLabel(/I reviewed the request/).check();
  await button("Commit reviewed brief").click();
  await expect(dialog).toContainText("Ready for approval");
  assert.notEqual(repo.head, before);
  const owner = await app.api.user();
  const installation = await app.api.installation(owner, slug);
  assert(installation);
  const saved = await remoteRevision({ api: app.api, owner, installation }, starter(), repo.meta.name);
  const request = await currentRequest(saved);
  assert(request && request.provider === provider);
  assert.equal(request.baseSha, before);
  const go = button("Prepare handoff");
  await expect(go).toBeDisabled();
  await page.getByLabel(/I understand the provider/).check();
  await go.click();
  const link = dialog.getByRole("link", { name: /Open (ChatGPT|Claude|GitHub Agents)/ });
  await expect(link).toBeVisible();
  const destination = new URL((await link.getAttribute("href"))!);
  assert.equal(
    destination.origin,
    { github: "https://github.com", claude: "https://claude.ai", codex: "https://chatgpt.com" }[provider],
  );
  assert.equal(destination.searchParams.has("repositories"), false);
  assert.doesNotMatch(decodeURIComponent(destination.href), /due soon|2027|acceptance|unfinished/i);
  assert.equal(repo.tasks.length, 0);
  await expect(button("Simulate pull request")).toHaveCount(0);
  await button("Find pull requests").click();
  await expect(dialog).toContainText("No matching pull request found.");
  assert.equal(await examplePull(app.api, saved, request), 1);
  await button("Find pull requests").click();
  await button("Inspect #1").click();
  await button("Check reviews and workflows").click();
  await expect(dialog).toContainText("1 approved");
  await expect(dialog).toContainText("1 need attention");
  await expect(dialog).not.toContainText("private review text");
  await expect(dialog.getByRole("link", { name: "Review on GitHub" })).toHaveAttribute(
    "href",
    repo.pulls[0].html_url,
  );
  await expect(button("Record my review")).toBeDisabled();
  await button("Try proposed app").click();
  const working = page.frameLocator("iframe[title='Proposed app']");
  await working.getByRole("button", { name: "Due soon", exact: true }).click();
  await expect(working.locator(".list button")).toHaveCount(3);
  await page.getByLabel(/I tried this version/).check();
  await button("Record my review").click();
  await expect(button("Check merged version")).toBeEnabled();
  await expect(button("Simulate owner merge")).toHaveCount(0);
  const reviewed = parse(
    "Proposal",
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("azure-sql-work-v1");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const all = db.transaction("projects").objectStore("projects").getAll();
          all.onsuccess = () => resolve(all.result.find((row) => row.data.proposal)?.data.proposal);
          all.onerror = () => reject(all.error);
        });
      } finally {
        db.close();
      }
    }),
  );
  assert.equal(reviewed.reviewedSha, repo.pulls[0].head.sha);
  assert.equal(repo.head, saved.head);
  assert.equal(repo.runs.length, 0);
  const merged = await exampleMerge(app.api, saved, reviewed);
  await button("Check merged version").click();
  await button("Load GitHub version").click();
  await expect(dialog).toContainText("Verify this revision");
  assert.equal(repo.runs.length, 0);
  await page.getByLabel(/I agree to the SQL Server/).check();
  await button("Run verification").click();
  await expect(dialog).toContainText("Run 1001");
  await button("Refresh checks").click();
  await expect(dialog).toContainText("Actions · Checks passed");
  await button("Inspect workflow steps").click();
  const steps = dialog.getByRole("region", { name: "Workflow steps" });
  await expect(steps.locator("li")).toHaveCount(4);
  await expect(steps).toContainText("Verification · Succeeded");
  await expect(steps.getByRole("link", { name: "Open job" })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/demo-owner\/[a-z0-9-]+\/actions\/runs\/1001\/job\/10010$/,
  );
  await button("Hide steps").click();
  assert.equal(repo.runs[0].head_sha, merged);
  assert.notEqual(repo.runs[0].head_sha, reviewed.reviewedSha);
  assert.ok(contents(repo)["tests/agent-due-soon.test.ts"]);
}
