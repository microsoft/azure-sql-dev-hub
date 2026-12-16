import assert from "node:assert/strict";
import { type Page } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import type { ProjectState } from "../../apps/web/journal.ts";
import { starter } from "../../scripts/starter.ts";
import { payload } from "../../packages/azure/plan.ts";
import { parse, sha256, type Files } from "../../packages/contracts/index.ts";
import { withoutTask, requestPath, snapshotDigest } from "../../packages/github/source.ts";
import { sites } from "../browser/origins.ts";
import { button, dialog } from "../browser/workflow.ts";
import { downloadBoard } from "../browser/desktop.ts";

export async function guard(page: Page, baseURL: string | undefined) {
  const unexpected: string[] = [];
  assert.equal(baseURL, sites.workspace);
  await page.context().route("**/*", (route) => {
    if (sites.includes(route.request().url())) return route.continue();
    unexpected.push("external");
    return route.abort();
  });
  return () => assert.deepEqual(unexpected, []);
}
export async function release(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("azure-sql-work-v1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<ProjectState>((resolve, reject) => {
        const get = db.transaction("projects").objectStore("projects").getAll();
        get.onsuccess = () => {
          const saved = get.result.filter((record) => record.data.saved);
          if (saved.length !== 1) return reject(Error("Expected one saved project"));
          resolve(saved[0].data);
        };
        get.onerror = () => reject(get.error);
      });
    } finally {
      db.close();
    }
  });
}

export async function checkedExport(page: Page, expected: Files, agent = false) {
  const click = (name: string) => button(page, name).click();
  await click("Back to workspace");
  await click("Project");
  await click("Open in Codespaces");
  await dialog(page).getByRole("button", { name: "Continue in VS Code" }).click();
  await dialog(page)
    .getByLabel(/Include the simulated deployment receipt/)
    .check();
  const { [".azuresql/receipt.json"]: raw, ...files } = await downloadBoard(page, "Download saved revision");
  const state = await release(page);

  assert(state.saved && state.environment);
  const { saved, environment } = state;
  const { plan, receipt, evidence } = environment.release;
  assert.equal(environment.manualAt, undefined);
  assert.equal(receipt.environment, "simulation");
  assert.deepEqual(parse("Receipt", JSON.parse(raw)), receipt);
  assert.deepEqual(files, saved.files);
  assert.equal(saved.head, plan.sha);
  assert.equal(saved.head, receipt.sha);
  assert.equal(saved.digest, plan.digest);
  assert.equal(saved.digest, receipt.digest);

  assert.equal(await snapshotDigest(files), receipt.digest);
  const base = starter();
  // Only one non-executable agent request may accompany the known example.
  if (agent) assert.equal(Object.keys(files).filter((k) => requestPath.test(k)).length, 1);
  // Never execute scripts or UI from an arbitrary project. Check every
  // executable byte against this checkout's known example before extraction.
  assert.deepEqual(agent ? withoutTask(files, base) : files, expected);
  const bundle = await payload(base, { ...saved, files });
  assert.equal(bundle.archiveDigest, plan.archiveDigest);
  assert.equal(await sha256(bundle.bytes), evidence.archiveDigest);
  const runtime = Object.fromEntries(
    Object.entries(unzipSync(bundle.bytes)).map(([name, data]) => [name, strFromU8(data)]),
  );
  assert.deepEqual(
    runtime,
    Object.fromEntries(
      Object.entries(expected).filter(([name]) => name === "builder.yaml" || name.startsWith("dab/")),
    ),
  );

  assert.equal(bundle.structureDigest, plan.structureDigest);
  assert.equal(bundle.columns.length, evidence.columnCount);
  return { raw, files, saved, plan, receipt, bundle, runtime };
}
export type CheckedExport = Awaited<ReturnType<typeof checkedExport>>;
