import assert from "node:assert/strict";
import { test } from "node:test";
import { starter } from "../scripts/starter.ts";
import { compile, getModel } from "../packages/compiler/model.ts";
import { parse, release, type Files } from "../packages/contracts/index.ts";
import { archive } from "../packages/contracts/integrity.ts";
import { GitHubError } from "../packages/github/api.ts";
import { desktopSnapshot, matchesRevision } from "../packages/github/desktop.ts";
import { recordedSource } from "../packages/github/recorded.ts";
import { selectedRepository } from "../packages/github/repository.ts";
import { snapshotDigest } from "../packages/github/source.ts";
import { simulation, initRepo, commitFiles, simulatedSlug } from "../packages/rehearsal/github.ts";

const base = starter();
async function setup(files: Files = base, revoked = false) {
  const calls: string[] = [];
  let checks = 0;
  const { api, world } = simulation({
    delay: 0,
    intercept(method, path, reply) {
      calls.push(method + " " + path);
      if (
        revoked &&
        path.startsWith("/user/installations/") &&
        path.endsWith("/repositories") &&
        ++checks === 2
      )
        return Response.json({ repositories: [] });
      return reply;
    },
  });
  const owner = await api.user();
  const installation = await api.installation(owner, simulatedSlug);
  assert(installation);
  const connection = { owner, installation, api };
  const store = await initRepo(world, "cedar");
  const repo = await selectedRepository(connection, "cedar");
  const prior = await commitFiles(store, files);
  store.head = prior;
  const newer = compile(base, { ...getModel(base), businessName: "Cedar revision" });
  store.head = await commitFiles(store, newer);
  const saved = { repo, head: store.head, digest: await snapshotDigest(newer), files: newer };
  const receipt = parse("Receipt", {
    schema: 1,
    release,
    repoId: repo.id,
    sha: prior,
    digest: await snapshotDigest(files),
    operationId: "restore",
    runId: "25",
    activeAppVersionId: "one",
    activeDeploymentId: "third",
    previousAppVersionId: "two",
    previousDeploymentId: "second",
    environment: "simulation",
    observedAt: new Date().toISOString(),
  });
  checks = 0;
  calls.length = 0;
  return { connection, saved, receipt, calls, store };
}
test("read the recorded app commit without using the default branch or changing it", async () => {
  const { connection, saved, receipt, calls, store } = await setup();
  const before = structuredClone(store);
  const local = structuredClone(saved);
  const prior = await recordedSource(connection, base, saved, receipt, true);
  assert.equal(matchesRevision(prior, receipt), true);
  assert.equal(matchesRevision(saved, receipt), false);
  assert.deepEqual({ ...prior.files }, base);
  assert.deepEqual(await desktopSnapshot(prior), archive(base));
  assert.deepEqual(saved, local);
  assert.deepEqual(store, before);
  assert(calls.some((c) => c.endsWith("/git/commits/" + receipt.sha)));
  assert(!calls.some((c) => c.includes("/git/ref/")));
  assert(calls.every((c) => c.startsWith("GET ")));
});
test("a different account, repo, environment or malformed receipt cannot select a commit", async () => {
  const { connection, saved, receipt, calls } = await setup();
  for (const bad of [
    { repoId: "91" },
    { environment: "azure" as const },
    { sha: "../other" },
    { unexpected: true },
  ])
    await assert.rejects(recordedSource(connection, base, saved, { ...receipt, ...bad }, true));
  await assert.rejects(
    recordedSource({ ...connection, owner: { ...connection.owner, id: "4332" } }, base, saved, receipt, true),
  );
  assert.equal(calls.length, 0);
});
test("recheck access after reading and fail closed on removed access or mismatched source", async () => {
  const { connection, saved, receipt, store } = await setup();
  for (const change of [{ sha: saved.head }, { digest: saved.digest }])
    await assert.rejects(
      recordedSource(connection, base, saved, { ...receipt, ...change }, true),
      GitHubError,
    );
  store.meta.private = false;
  await assert.rejects(recordedSource(connection, base, saved, receipt, true), GitHubError);
  const other = await setup(base, true);
  await assert.rejects(
    recordedSource(other.connection, base, other.saved, other.receipt, true),
    (error: unknown) => error instanceof GitHubError && error.issue === "access",
  );
});
test("an exact local digest cannot authorize changed tooling, generated SQL or a likely credential", async () => {
  for (const [path, value] of [
    ["package.json", " "],
    ["db/generated/views.sql", " "],
    ["dab/ui/src/theme.css", "/* Bearer fictional-test-value */"],
  ]) {
    const { connection, saved, receipt } = await setup({ ...base, [path]: base[path] + value });
    await assert.rejects(recordedSource(connection, base, saved, receipt, true), GitHubError);
  }
});
