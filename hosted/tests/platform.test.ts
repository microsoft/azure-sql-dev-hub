import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  lstatSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
  linkSync,
  unlinkSync,
  copyFileSync,
} from "node:fs";
import { temp } from "./temp.ts";
import { join, dirname } from "node:path";
import { checksum, inventory, verifyHost } from "../scripts/platform/inventory.ts";
import { publicSettings, readSettings } from "../scripts/platform/settings.ts";
import { copyText } from "../scripts/platform/text.ts";
import { runtimeFiles } from "../scripts/platform/runtime.ts";

const example = readSettings("infra/preview.example.json") as Record<string, string>;
const clients = {
  GITHUB_APP_CLIENT_ID: "Iv23DummyExample",
  GITHUB_APP_SLUG: "sql-workspace-example",
  AZURE_SPA_CLIENT_ID: "235e340a-3971-4da6-b45d-d3a850682cf5",
  AZURE_TENANT: "93fec3de-99f4-422c-82ce-8bb2a59f1913",
};
const digest = checksum("board");

test("archive line endings cannot change public HTML or API JSON bytes", () => {
  const { root, dispose } = temp();
  try {
    const source = join(root, "site.html");
    const out = join(root, "output.html");
    writeFileSync(source, "\uFEFFHello Δ\r\nNext\r\n");
    copyText(source, out);
    assert.equal(readFileSync(out, "utf8"), "Hello Δ\nNext\n");
    assert.throws(() => copyText(source, out));
    writeFileSync(source, Buffer.from([0xff, 0xff]));
    assert.throws(() => copyText(source, join(root, "bad.txt")));
  } finally {
    dispose();
  }
});
test("public host settings keep secrets and loopback behavior outside the package", () => {
  const a = publicSettings(example, digest);
  assert.equal(a.deployment.simulation, false);
  assert.equal(a.deployment.githubClientId, "");
  assert.deepEqual(a.api, {
    WORKSPACE_ORIGIN: example.WORKSPACE_ORIGIN,
    BUILD_VERSION: example.BUILD_VERSION,
    ENABLE_METRICS: "false",
    PAUSED_OPERATIONS: example.PAUSED_OPERATIONS,
  });
  const b = publicSettings(
    {
      ...example,
      ...clients,
      ENABLE_METRICS: "true",
      ENABLE_COPILOT_TASKS: "true",
      PAUSED_OPERATIONS: "save, deploy",
    },
    digest,
  );
  assert.equal(b.deployment.copilotTasks, true);
  assert.equal(b.deployment.azureTenant, clients.AZURE_TENANT);
  assert.deepEqual(b.api, {
    ...a.api,
    ENABLE_METRICS: "true",
    PAUSED_OPERATIONS: "save,deploy",
    GITHUB_APP_CLIENT_ID: clients.GITHUB_APP_CLIENT_ID,
  });
  assert.throws(() => publicSettings(Object.create(example), digest));
  for (const value of [null, "text", [], {}, 1]) assert.throws(() => publicSettings(value, digest));
  for (const patch of [
    { GITHUB_APP_CLIENT_SECRET: "example" },
    { SIMULATE_PROVIDERS: "on" },
    { BUILD_VERSION: "local" },
    { BUILD_VERSION: "Bearer ignored" },
    { BUILD_VERSION: "ghp_example" },
    { PAUSED_OPERATIONS: "github,github" },
    { PAUSED_OPERATIONS: "invalid" },
    { ENABLE_COPILOT_TASKS: "maybe" },
    { ENABLE_METRICS: true },
    { HUB_URL: example.PREVIEW_ORIGIN + "/" },
    { HUB_URL: "https://example.org/one/../" },
    { HUB_URL: "https://example.org/?q=1/" },
    { HUB_URL: "https://user@example.org/" },
    { PREVIEW_ORIGIN: example.WORKSPACE_ORIGIN },
    { PREVIEW_ORIGIN: "https://sub.workspace.example.org" },
    { WORKSPACE_ORIGIN: "https://example.net" },
    { PREVIEW_ORIGIN: "https://127.0.0.1" },
    { PREVIEW_ORIGIN: "https://localhost" },
    { PREVIEW_ORIGIN: "https://demo.local" },
    { WORKSPACE_ORIGIN: "https://dash-.com" },
    { WORKSPACE_ORIGIN: "http://127.0.0.1:4173", PREVIEW_ORIGIN: "http://127.0.0.1:4174" },
    { WORKSPACE_ORIGIN: "https://example.org:8443" },
    { GITHUB_APP_CLIENT_ID: "" },
    { GITHUB_APP_CLIENT_ID: "a".repeat(40) },
    { GITHUB_APP_CLIENT_ID: "12345678901" },
    { GITHUB_APP_SLUG: "name/path" },
    { AZURE_TENANT: "common" },
    { AZURE_TENANT: clients.AZURE_SPA_CLIENT_ID },
    { AZURE_TENANT: "9188040d-6c67-4c5b-b112-36a304b66dad" },
    { AZURE_SPA_CLIENT_ID: "00000000-0000-0000-0000-000000000000" },
  ])
    assert.throws(() => publicSettings({ ...example, ...clients, ...patch }, digest), JSON.stringify(patch));
  assert.throws(() => publicSettings({ ...example, ENABLE_COPILOT_TASKS: "true" }, digest));
});

test("checksums detect replacements, hard links, extra files and junctions without executing inputs", () => {
  const { root, dispose } = temp();
  try {
    const web = join(root, "web"),
      extra = join(root, "extra");
    mkdirSync(web);
    const file = join(web, "app.js");
    writeFileSync(file, 'throw Error("do not import");');
    const manifest = join(root, "manifest.json");
    const raw = JSON.stringify({
      schema: 1,
      runtime: "node:22",
      deployment: { build: "test" },
      files: inventory(root),
    });
    writeFileSync(manifest, raw);
    const expected = checksum(raw);
    assert.deepEqual(verifyHost(root, expected), { build: "test", files: 1, checksum: expected });
    const reject = () => assert.throws(() => verifyHost(root, expected));
    assert.throws(() => verifyHost(root, checksum(raw + " ")));
    writeFileSync(extra, "extra");
    reject();
    unlinkSync(extra);
    linkSync(file, extra);
    assert.throws(() => inventory(root));
    unlinkSync(extra);
    symlinkSync(web, extra, "junction");
    assert.throws(() => inventory(root));
    unlinkSync(extra);
    writeFileSync(manifest, raw + "\n");
    reject();
    writeFileSync(manifest, raw);
    writeFileSync(file, 'throw Error("do not change");');
    reject();
    unlinkSync(file);
    reject();
    writeFileSync(extra, "a".repeat(8193));
    assert.throws(() => readSettings(extra));
  } finally {
    dispose();
  }
});

test("only the reviewed production dependency bytes enter the Function", () => {
  const { root, dispose } = temp();
  try {
    const originals = runtimeFiles("node_modules");
    assert.equal(originals.size, 10);
    for (const name of originals.keys()) {
      const dest = join(root, name);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join("node_modules", name), dest);
    }
    assert.deepEqual(originals, runtimeFiles(root));
    const target = join(root, "cookie", "index.js");
    assert(lstatSync(target).isFile());
    writeFileSync(target, "changed");
    assert.throws(() => runtimeFiles(root), /reviewed dependency/);
  } finally {
    dispose();
  }
});
