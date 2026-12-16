// Exercise the real workflow entry points with fictional enrollment data.
// Only a fresh temporary copy gets the synthetic organization. There is no
// switch, environment variable, network fallback or input to the shipped app.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { dirname, join, resolve } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { demoAccount, uploadOrigin } from "../../packages/rehearsal/azure.ts";
import { digest } from "../../packages/contracts/index.ts";
import { starter } from "../../scripts/starter.ts";
import { temp } from "../temp.ts";

const profile = "packages/azure/policy.ts";
const cohort = "const approvedPilots: readonly Qualification[] = [];";
const entry = "tests/delivery/run.ts";

export async function isolatedRelease() {
  const actual = readFileSync(profile, "utf8");
  assert.equal(actual.split(cohort).length, 2, "Review the release fixture against the enrollment registry");
  const synthetic = {
    scopeDigest: await digest({
      ...demoAccount,
      repoId: "1000",
      githubOwnerId: "57",
      githubActorId: "41",
      branch: "trunk",
    }),
    reviewerId: "202",
    sqlRegions: ["westus2"],
    workspace: "https://studio.example.org",
    appDomain: "test.builder.invalid",
    uploadOrigin,
    setupRole: "b32f688a-0000-4444-9999-000000000001",
    updateRole: "b32f688a-0000-4444-9999-000000000002",
    adminSid: "principalId",
  };
  // Copy the checked-in module graph. Load source with Node 24 as the job
  // does. Do not build or run a checkout from the application repository.
  const graph = await build({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    write: false,
    metafile: true,
    packages: "external",
  });
  const paths = Object.keys(graph.metafile.inputs);
  assert.ok(paths.includes(profile) && paths.includes("scripts/release/run.ts"));
  mkdirSync(".cache", { recursive: true });
  const dir = temp(resolve(".cache"));
  const put = (path: string, bytes: string | Buffer) => {
    assert.match(path, /^(?:packages|scripts|templates|tests)\/[a-zA-Z0-9_./-]+$|^package\.json$/);
    assert.ok(!path.split("/").includes(".."));
    const target = join(dir.root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: "wx" });
  };
  try {
    assert.ok(paths.includes("package.json"));
    for (const path of paths) {
      if (path.startsWith("templates/")) continue;
      put(
        path,
        path === profile
          ? actual.replace(cohort, cohort.replace("[];", JSON.stringify([synthetic]) + ";"))
          : readFileSync(path),
      );
    }
    for (const [path, text] of Object.entries(starter())) put("templates/task-board/react-dab/" + path, text);
    const run: typeof import("./run.ts") = await import(pathToFileURL(join(dir.root, entry)).href);
    return {
      run,
      root: dir.root,
      dispose() {
        dir.dispose();
        assert.equal(readFileSync(profile, "utf8"), actual);
      },
    };
  } catch (error) {
    dir.dispose();
    throw error;
  }
}
