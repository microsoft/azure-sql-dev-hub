import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { uiLibrary } from "../../scripts/ui-library.ts";
import { starter } from "../../scripts/starter.ts";
import { canonical } from "../../packages/contracts/index.ts";
import { temp } from "../temp.ts";
import { packageHost } from "../../scripts/platform/package.ts";
import { verifyHost } from "../../scripts/platform/inventory.ts";
import { readSettings } from "../../scripts/platform/settings.ts";

test(
  "a release is reproducible, self-contained and independent of shell configuration",
  { timeout: 120000 },
  async () => {
    const setting = readSettings("infra/preview.example.json");
    const { root, dispose } = temp();
    const marker = randomBytes(32).toString("hex");
    try {
      const a = await packageHost(setting, root);
      process.env.GITHUB_APP_CLIENT_SECRET = marker;
      process.env.GITHUB_APP_CLIENT_ID = marker;
      process.env.WORKSPACE_ORIGIN = "https://unwanted.example.com";
      process.env.BUILD_VERSION = marker.slice(0, 12);
      const b = await packageHost(setting, root);
      assert.notEqual(a.root, b.root);
      assert.equal(a.checksum, b.checksum);
      assert.equal(b.build, "example-preflight-1");
      const json = (file: string) => JSON.parse(readFileSync(join(b.root, file), "utf8"));
      const manifest = json("manifest.json");
      assert.equal(
        readFileSync(join(b.root, "web/starter.json"), "utf8"),
        canonical(json("web/starter.json")),
      );
      for (const [name, source] of [
        ["license", "LICENSE"],
        ["notices", "THIRD-PARTY-NOTICES.md"],
      ]) {
        assert.equal(
          readFileSync(join(b.root, "web/formatter-" + name + ".txt"), "utf8"),
          readFileSync("node_modules/prettier/" + source, "utf8").replace(/\r\n?/g, "\n"),
        );
      }
      assert.ok(readFileSync(join(b.root, "web/workers/format.js")).length > 0);
      const types = canonical(uiLibrary(starter()));
      assert.equal(readFileSync(join(b.root, "web/ui-types.json"), "utf8"), types);
      assert.ok(Buffer.byteLength(types) < 2 * 1024 * 1024);
      assert.deepEqual(readdirSync(b.root).sort(), ["api", "manifest.json", "preview", "web"]);
      assert.deepEqual(readdirSync(join(b.root, "api")).sort(), [
        "dist",
        "host.json",
        "node_modules",
        "package.json",
      ]);
      assert.equal(manifest.needsGitHubSecret, false);
      assert.equal(manifest.deployment.simulation, false);
      assert.equal(json("web/staticwebapp.config.json").platform.apiRuntime, manifest.runtime);
      assert.equal(json("preview/staticwebapp.config.json").platform, undefined);
      for (const site of ["web", "preview"]) {
        const config = json(site + "/staticwebapp.config.json");
        assert.deepEqual(config.routes, [
          { route: "/.auth/login/aad", statusCode: 404 },
          { route: "/.auth/login/github", statusCode: 404 },
        ]);
        assert.equal(config.globalHeaders["Referrer-Policy"], "no-referrer");
        assert.equal(config.globalHeaders["Cache-Control"], "no-store");
        assert.equal(config.mimeTypes[".wasm"], "application/wasm");
      }
      const zip: { path: string; digest: string }[] = manifest.files.filter((f: { path: string }) =>
        f.path.endsWith(".zip"),
      );
      assert.equal(zip.length, 1);
      assert.equal(zip[0].path, "web/task-board-" + zip[0].digest.slice(7) + ".zip");
      assert.equal(json("web/staticwebapp.config.json").mimeTypes[".zip"], "application/zip");
      assert.equal(json("preview/staticwebapp.config.json").mimeTypes[".zip"], undefined);
      assert.equal(json("web/controls.json").starterHash, manifest.deployment.starterHash);
      assert.equal(json("web/controls.json").paused.join(","), manifest.api.PAUSED_OPERATIONS);
      assert.equal(json("api/package.json").main, "dist/index.js");
      for (const { path } of [...manifest.files, { path: "manifest.json" }]) {
        assert.doesNotMatch(path, /\.(map|ts|tsx|env)$|local.settings.json|package-lock.json|\/tests\//);
        const data = readFileSync(join(b.root, path));
        for (const value of [marker, "SQL_WORKSPACE_TEST_VALUE", "loopback-grant/", "github-transport.cjs"]) {
          assert.equal(data.includes(value), false);
        }
      }
      assert.equal(verifyHost(b.root, a.checksum).files, manifest.files.length);
      const cli = (...args: string[]) =>
        spawnSync(process.execPath, ["scripts/package-host.ts", ...args], {
          encoding: "utf8",
          windowsHide: true,
        });
      const audit = cli("verify", b.root, a.checksum);
      assert.equal(audit.status, 0, audit.stderr);
      assert.equal(JSON.parse(audit.stdout).checksum, a.checksum);
      const copy = join(root, "invalid.json");
      writeFileSync(copy, JSON.stringify({ GITHUB_APP_CLIENT_SECRET: marker }));
      const bad = cli("build", copy);
      assert.equal(bad.status, 1);
      assert.equal((bad.stdout + bad.stderr).includes(marker), false);
      const zipPath = join(b.root, zip[0].path);
      const original = readFileSync(zipPath);
      writeFileSync(zipPath, "substituted");
      assert.throws(() => verifyHost(b.root, b.checksum), /Invalid host package/);
      writeFileSync(zipPath, original);
      assert.equal(verifyHost(b.root, b.checksum).files, manifest.files.length);
      writeFileSync(join(b.root, "api", "dist", "index.js"), "throw Error('replaced')");
      assert.equal(cli("verify", b.root, b.checksum).status, 1);
      assert.equal(verifyHost(a.root, a.checksum).files, manifest.files.length);
    } finally {
      dispose();
    }
  },
);
