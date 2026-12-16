import { starter } from "../scripts/starter.ts";
import { localExample } from "../packages/compiler/examples.ts";
import { compile, getModel } from "../packages/compiler/model.ts";
import { release, type Receipt } from "../packages/contracts/index.ts";
import { snapshotDigest } from "../packages/github/source.ts";
import { desktopSnapshot } from "../packages/github/desktop.ts";
import { dueSoon, prepare } from "../packages/agent-handoff/request.ts";

export async function exportedBoard() {
  const base = starter();
  const files = localExample(
    base,
    compile(base, { ...getModel(base), businessName: "Atelier Étoile" }),
    "loans",
  );
  const repo = {
    id: "1234",
    owner: { id: "42", login: "sample-owner" },
    name: "private-project",
    branch: "main",
  };
  const initial = { files, digest: await snapshotDigest(files), head: "a".repeat(40), repo };
  const task = await prepare(initial, dueSoon);
  const saved = {
    ...initial,
    files: task.files,
    digest: await snapshotDigest(task.files),
    head: "b".repeat(40),
  };
  const receipt: Receipt = {
    schema: 1,
    release,
    environment: "simulation",
    observedAt: "2026-12-15T20:30:00.000Z",
    runId: "456",
    repoId: repo.id,
    operationId: "operation_1234",
    activeAppVersionId: "v1",
    activeDeploymentId: "d1",
    sha: saved.head,
    digest: saved.digest,
    requestId: task.request.requestId,
  };
  return { base, files, saved, receipt, bytes: await desktopSnapshot(saved, receipt) };
}
