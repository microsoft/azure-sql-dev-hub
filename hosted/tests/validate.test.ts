import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { localSettings, plan, validate } from "../scripts/validate.ts";

test("local validation selects only fixed checks, builds once and requires explicit container terms", () => {
  assert.deepEqual(plan([]), plan(["checks"]));
  assert.throws(() => plan(["constructor"]));
  assert.throws(() => plan(["sql"]));
  assert.throws(() => plan(["browser", "unknown"]));
  const standard = plan(["gallery", "browser", "host", "checks", "export", "checks"]);
  assert.equal(standard.filter((s) => s.args.includes("build")).length, 1);
  assert.ok(standard.findIndex((s) => s.id === "Build") < standard.findIndex((s) => s.id === "Editor"));
  assert.equal(standard.filter((s) => s.id === "Static package").length, 0);
  assert.ok(standard.every((s) => !s.args.includes("test:sql")));
  const sql = plan(["--accept-sql-container-terms"]);
  assert.equal(sql.length, 1);
  assert.deepEqual(sql[0].args, ["run", "test:sql"]);
  const journey = "Browser release to SQL";
  assert.ok(standard.every((s) => s.id !== journey));
  const complete = plan(["--accept-sql-container-terms", "browser", "browser"]);
  assert.equal(complete.filter((s) => s.id === journey).length, 1);
  assert.equal(complete.at(-2)?.id, sql[0].id);
  assert.deepEqual(complete.at(-1), {
    id: journey,
    tool: "npm",
    args: ["run", "test:browser", "--", "--config", "tests/journey/playwright.config.ts"],
  });
  assert.deepEqual(
    localSettings({
      Path: "node",
      FUNC_NODE22: "node22",
      AZURE_TENANT: "secret",
      ARM_CLIENT_SECRET: "secret",
      ACTIONS_ID_TOKEN_REQUEST_URL: "secret",
      github_app_client_secret: "secret",
      HUB_URL: "other",
      NODE_TEST_CONTEXT: "child-v8",
    }),
    { Path: "node", FUNC_NODE22: "node22" },
  );
});

test("an interrupted stage exits with a bounded record and leaves subsequent checks pending", () => {
  for (const failure of [1, null]) {
    let count = 0;
    const logs: string[] = [];
    assert.equal(
      validate(
        plan(["browser"]),
        () => (++count === 1 ? 0 : failure),
        (results) => logs.push(JSON.stringify(results)),
      ),
      false,
    );
    assert.equal(count, 2);
    const final = JSON.parse(logs.at(-1)!);
    assert.deepEqual(
      final.map((s: { state: string }) => s.state),
      ["passed", "failed", "pending", "pending", "pending"],
    );
    assert.ok(logs.some((entry) => entry.includes("running")));
    for (const step of final) assert.deepEqual(Object.keys(step), ["id", "state", "durationMs"]);
  }
});

test("workspace checks stay manual, unprivileged and separate from release workflows", () => {
  const yml = readFileSync("../.github/workflows/check-sql-workspace.yml", "utf8").replaceAll("\r\n", "\n");
  assert.match(yml, /^on:\n  workflow_dispatch:/m);
  assert.match(yml, /type: boolean\n        default: false/);
  assert.match(yml, /^permissions:\n  contents: read\n\njobs:/m);
  assert.match(yml, /fetch-depth: 0\n          persist-credentials: false/);
  assert.match(yml, /package-manager-cache: false/);
  assert.doesNotMatch(
    yml,
    /secrets\.|id-token|pull_request|workflow_run:|push:|schedule:|uses: .+@(?!(?:[0-9a-f]{40})\b)|upload-artifact|actions\/cache/,
  );
  const commands = yml.split("\n").filter((line) => line.includes("run: node scripts/validate.ts "));
  assert.equal(commands.length, 2);
  const args = commands.map((line) => line.split("scripts/validate.ts ")[1].split(" "));
  assert.deepEqual(args[0], ["checks", "browser", "gallery", "export"]);
  assert.deepEqual(args[1], ["--accept-sql-container-terms"]);
  assert.match(
    yml,
    /if: inputs.accept_sql_container_terms\n        working-directory: hosted\n        run: node scripts\/validate.ts --accept-sql-container-terms/,
  );
});
