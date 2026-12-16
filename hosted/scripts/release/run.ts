import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  GitHub,
  GitHubError,
  branchName,
  identifier,
  login,
  repoName,
  sha,
  type Repo,
} from "../../packages/github/api.ts";
import { canonical } from "../../packages/contracts/index.ts";
import { Arm, AzureError, ensure } from "../../packages/azure/arm.ts";
import { execute } from "../../packages/azure/release.ts";
import { withPhaseTimes, type PhaseTime } from "../../packages/azure/phase-times.ts";
import { writeTimes } from "./summary.ts";
import {
  approvalText,
  approval,
  caller,
  callerPath,
  confirmInputs,
  confirmJob,
  sourceForJob,
  type Inputs,
} from "../../packages/azure/workflow.ts";
import { published, readLedger, recordResult } from "../../packages/azure/history.ts";
import { qualified } from "../../packages/azure/policy.ts";
import { validateBinding } from "../../packages/azure/access.ts";
import { starter, packageStarter } from "../starter.ts";
import { available, ControlError } from "../../packages/checks/controls.ts";
import { credentials, awaitAccess } from "./identity.ts";
import { migration } from "./database.ts";

// Invoked only by the pinned reusable workflow. Treat every caller-controlled
// value as data. Never print an exception, provider body, uploaded link or JWT.
function required(env: NodeJS.ProcessEnv, key: string) {
  const value = env[key];
  ensure(value && value.length <= 65536, "binding");
  return value;
}
export function context(env: NodeJS.ProcessEnv) {
  const read = (key: string) => required(env, key);
  const parts = read("GITHUB_REPOSITORY").split("/");
  ensure(parts.length === 2, "binding");
  const repo: Repo = {
    name: repoName(parts[1]),
    id: identifier(read("GITHUB_REPOSITORY_ID")),
    owner: { login: login(parts[0]), id: identifier(read("GITHUB_REPOSITORY_OWNER_ID")) },
    branch: branchName(read("GITHUB_REF_NAME")),
  };
  const actor = { login: login(read("GITHUB_ACTOR")), id: identifier(read("GITHUB_ACTOR_ID")) };
  if (actor.id !== repo.owner.id) {
    ensure(actor.login.toLowerCase() !== repo.owner.login.toLowerCase(), "binding");
    repo.operator = actor;
  } else ensure(actor.login === repo.owner.login, "binding");
  ensure(
    env.GITHUB_ACTIONS === "true" &&
      env.GITHUB_SERVER_URL === "https://github.com" &&
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_REF === "refs/heads/" + repo.branch &&
      env.GITHUB_TRIGGERING_ACTOR === actor.login &&
      env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY + "/" + callerPath + "@" + env.GITHUB_REF,
    "binding",
  );
  const runId = identifier(read("GITHUB_RUN_ID"));
  const attempt = identifier(read("GITHUB_RUN_ATTEMPT"));
  const inputs: Inputs = {
    publish_id: read("PUBLISH_ID"),
    expected_sha: sha(read("EXPECTED_SHA")),
    snapshot_digest: read("SNAPSHOT_DIGEST"),
    review_commit: sha(read("REVIEW_COMMIT")),
    review_digest: read("REVIEW_DIGEST"),
  };
  ensure(
    attempt === "1" &&
      env.GITHUB_SHA === inputs.expected_sha &&
      /^[a-f0-9]{32}$/.test(inputs.publish_id) &&
      [inputs.snapshot_digest, inputs.review_digest].every((hash) => /^sha256:[a-f0-9]{64}$/.test(hash)),
    "binding",
  );
  return { repo, inputs, runId, attempt };
}

export async function main(command: string, env: NodeJS.ProcessEnv) {
  const { repo, inputs, runId, attempt } = context(env);
  ensure(["review", "deploy", "record"].includes(command), "binding");
  if (command !== "deploy")
    ensure(!env.ACTIONS_ID_TOKEN_REQUEST_TOKEN && !env.ACTIONS_ID_TOKEN_REQUEST_URL, "binding");
  const api = new GitHub({ token: required(env, "RELEASE_GITHUB_TOKEN"), expiresAt: Date.now() + 1800000 });
  try {
    const ledger = await readLedger(api, repo);
    ensure(ledger, "history");
    const { plan, access } = ledger.snapshot;
    const policy = await qualified(repo, plan, plan.workflow);
    ensure(policy, "binding");
    const grant = { repo, policy, plan, access, runId };
    await validateBinding(grant);
    if (command === "record") {
      const encoded = required(env, "RELEASE_RESULT");
      ensure(/^[A-Za-z0-9_-]{1,32768}$/.test(encoded), "history");
      const result = published(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")), repo, false);
      ensure(
        result.receipt.runId === runId &&
          result.plan.operationId === inputs.publish_id &&
          result.plan.sha === inputs.expected_sha,
        "history",
      );
      await approval(api, repo, runId, policy, inputs.review_digest);
      if (ledger.snapshot.outcome) {
        ensure(canonical(ledger.snapshot.outcome) === canonical(result), "history");
        return;
      }
      // A later edit does not erase evidence of the release just served.
      const pending = await confirmInputs(api, repo, inputs, true);
      await recordResult(api, repo, pending, result);
      return;
    }
    const base = { ...starter(), [callerPath]: caller(plan.workflow) };
    const loaded = await sourceForJob(api, repo, inputs, base, policy);
    // This origin is provided only by the immutable enrollment. The reviewed
    // caller is the sole starter byte that changes after the toolchain pin.
    const expected = { workspace: policy.workspace, starterHash: (await packageStarter(base)).hash };
    await available(expected, plan.mode);
    ensure(loaded.ledger.commit === ledger.commit, "stale");
    if (command === "review") {
      const lines = [
        "## Review the SQL test deployment",
        "",
        "The private repository's sql-app-releases branch holds the approved plan.",
        "Check the source, project owner, dedicated target, synthetic data, cost and public network exception in release.json.",
        "The recovery owner must retain SQL administrator access. Reject if any detail differs.",
        "",
        "- Review commit `" + inputs.review_commit + "`",
        "- App commit `" + inputs.expected_sha + "`",
        "- Repository owner ID `" + plan.githubOwnerId + "`, deploying user ID `" + plan.githubActorId + "`",
        "- Operation `" + plan.mode + "` in `" + plan.region + "` with SQL in `" + plan.sqlRegion + "`",
        "",
        "If you approve, use the following exact comment on the protected environment review.",
        "",
        "`" + approvalText(inputs.review_digest) + "`",
        "",
      ];
      appendFileSync(required(env, "GITHUB_STEP_SUMMARY"), lines.join("\n"));
      return;
    }
    const check = async () => {
      await available(expected, plan.mode);
      await confirmJob(api, repo, runId, inputs, policy, loaded.review.revision);
    };
    await check();
    const get = credentials(
      {
        url: required(env, "ACTIONS_ID_TOKEN_REQUEST_URL"),
        token: required(env, "ACTIONS_ID_TOKEN_REQUEST_TOKEN"),
        attempt,
      },
      grant,
    );
    const arm = new Arm(() => get("arm"), {}, policy.uploadOrigin);
    const timings: PhaseTime[] = [];
    try {
      await awaitAccess(arm, grant, () => get("arm", true));
      await withPhaseTimes(
        async (progress) => {
          const result = await execute({
            arm,
            grant,
            review: loaded.review,
            authorize: check,
            login: required(env, "RECOVERY_LOGIN"),
            migrate: migration(
              () => get("sql"),
              (seconds) => arm.wait(seconds),
            ),
            probe: fetch,
            progress,
          });
          const receipt = Buffer.from(canonical(result), "utf8").toString("base64url");
          appendFileSync(required(env, "GITHUB_OUTPUT"), "result=" + receipt + "\n");
        },
        async (phase) => console.log("::notice title=SQL app::" + phase),
        (timing) => {
          timings.push(timing);
          console.log("SQL app timing " + JSON.stringify(timing));
        },
      );
    } finally {
      arm.close();
      writeTimes(env.GITHUB_STEP_SUMMARY, timings);
    }
  } finally {
    api.disconnect();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv[2], process.env).catch((error) => {
    const code =
      error instanceof AzureError || error instanceof GitHubError || error instanceof ControlError
        ? error.issue
        : "invalid";
    const id = error instanceof AzureError || error instanceof GitHubError ? error.requestId : undefined;
    console.error("::error title=SQL app release::" + code + (id ? " · provider request " + id : ""));
    process.exitCode = 1;
  });
}
