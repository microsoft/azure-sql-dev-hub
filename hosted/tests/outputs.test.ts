import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  realpathSync,
  existsSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join, dirname, basename } from "node:path";
import { buildOutputs } from "../scripts/outputs.ts";

function put(root: string, name: string, value: string) {
  const file = join(root, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, value);
}
const fake = (content: string) => async (stage: string) => {
  for (const file of [
    "web/app.js",
    "web/index.html",
    "web/controls.json",
    "web/esbuild.wasm",
    "web/starter.json",
    "web/starter.html",
    "web/starter.css",
    "web/formatter-license.txt",
    "web/formatter-notices.txt",
    "web/workers/format.js",
    "web/ui-types.json",
    "web/workers/typescript.js",
    "web/github.html",
    "web/azure.html",
    "web/staticwebapp.config.json",
    "web/workers/compile.js",
    "web/workers/restore.js",
    "preview/boot.js",
    "preview/runtime.js",
    "preview/index.html",
    "preview/staticwebapp.config.json",
    "api/index.js",
  ])
    put(stage, file, content);
};
async function fixture(check: (root: string) => Promise<void>) {
  mkdirSync(".cache", { recursive: true });
  const safe = realpathSync(".cache");
  const root = mkdtempSync(join(safe, "output-test-"));
  try {
    await check(root);
  } finally {
    assert.equal(realpathSync(root), root);
    assert.equal(dirname(root), safe);
    assert.match(basename(root), /^output-test-[a-zA-Z0-9]{6}$/);
    rmSync(root, { recursive: true, maxRetries: 3 });
  }
}

test("build failures and unexpected assets leave every previous output readable", () =>
  fixture(async (root) => {
    await buildOutputs(root, false, fake("old"));
    await assert.rejects(
      buildOutputs(root, false, async (stage) => {
        await fake("broken")(stage);
        throw new Error("compile failed");
      }),
      /compile failed/,
    );
    for (const asset of [
      "web/starter.html",
      "web/starter.css",
      "web/formatter-license.txt",
      "web/formatter-notices.txt",
      "web/workers/format.js",
      "web/ui-types.json",
      "web/workers/typescript.js",
      "api/index.js",
    ])
      await assert.rejects(
        buildOutputs(root, false, async (stage) => {
          await fake("broken")(stage);
          unlinkSync(join(stage, asset));
        }),
        /incomplete/,
      );
    await assert.rejects(
      buildOutputs(root, false, async (stage) => {
        await fake("broken")(stage);
        put(stage, "preview/private.txt", "secret");
      }),
      /Unexpected/,
    );
    for (const name of ["dist/web/app.js", "dist/preview/boot.js", "services/auth/dist/index.js"])
      assert.equal(readFileSync(join(root, name), "utf8"), "old");
    assert.deepEqual(readdirSync(join(root, ".cache")), []);
  }));

test("success retires old chunks and keeps unrecognized files outside both sites", () =>
  fixture(async (root) => {
    await buildOutputs(root, false, fake("old"));
    put(root, "dist/web/chunks/unused-B3D39124.js", "stale");
    await buildOutputs(root, false, fake("current"));
    assert.deepEqual(readdirSync(join(root, ".cache")), []);
    assert.ok(!existsSync(join(root, "dist/web/chunks/unused-B3D39124.js")));
    put(root, "dist/web/handwritten.txt", "retain");
    await buildOutputs(root, false, fake("latest"));
    const past = readdirSync(join(root, ".cache"));
    assert.equal(past.length, 1);
    assert.ok(!existsSync(join(root, "dist/web/handwritten.txt")));
    assert.equal(
      readFileSync(join(root, ".cache", past[0], "previous-web/handwritten.txt"), "utf8"),
      "retain",
    );
    await buildOutputs(root, true, fake("staged"));
    assert.equal(readFileSync(join(root, ".cache/host/web/app.js"), "utf8"), "staged");
    for (const name of ["dist/web/app.js", "dist/preview/boot.js", "services/auth/dist/index.js"])
      assert.equal(readFileSync(join(root, name), "utf8"), "latest");
  }));

test("do not follow a redirect in an output parent", () =>
  fixture(async (root) => {
    put(root, "elsewhere/keep.txt", "untouched");
    const link = join(root, "dist");
    symlinkSync(join(root, "elsewhere"), link, process.platform === "win32" ? "junction" : "dir");
    try {
      await assert.rejects(buildOutputs(root, false, fake("new")), /local build directory/);
      assert.deepEqual(readdirSync(join(root, "elsewhere")), ["keep.txt"]);
    } finally {
      unlinkSync(link);
    }
  }));
