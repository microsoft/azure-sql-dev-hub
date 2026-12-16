import { test } from "node:test";
import assert from "node:assert/strict";
import { isMetric, recorder, durationBucket, productMetric, type Metric } from "../packages/checks/events.ts";
import { request } from "../packages/preview-data/index.ts";
import { starter } from "../scripts/starter.ts";
import { getModel } from "../packages/compiler/model.ts";
import { settings, headers } from "../scripts/hosting.ts";
import { update, type History } from "../apps/web/history.ts";

test("keep diagnostics bounded and reject any extra dimension", () => {
  const record = recorder("0.1", () => {
    throw new Error("offline");
  });
  for (let i = 0; i < 150; i++) record.note("compile", "pass", "none", i);
  const events = record.records();
  assert.equal(events.length, 100);
  assert.equal(events[0].durationMs, 50);
  const { elapsedMs, ...metric } = events[0];
  assert.ok(isMetric(metric));
  for (const extra of [
    { code: "source" },
    { result: "URL" },
    { action: "unknown" },
    { durationMs: NaN },
    { build: "path/to/repo" },
  ])
    assert.ok(!isMetric({ ...metric, ...extra }));
});

test("only rounded durations and approved dimensions can leave the page", () => {
  const sent: Metric[] = [];
  const record = recorder(
    "local",
    (m) => sent.push(m),
    () => 42,
  );
  for (const ms of [0, 1, 24, 51, 300, 401, 500, 501, 750, 751, 1250, 10000, 85000, 299999, 3600010]) {
    record.note("verificationJob", "pass", "none", ms);
  }
  assert.deepEqual(
    sent.map((m) => m.durationMs),
    [0, 10, 25, 100, 400, 500, 500, 750, 750, 1000, 1500, 10000, 90000, 300000, 3600000],
  );
  assert.equal(record.records()[2].durationMs, 24);
  for (const m of sent) {
    assert.ok(isMetric(m));
    assert.equal(durationBucket(m.durationMs), m.durationMs);
    assert.deepEqual(productMetric(Object.assign({ repo: "private", elapsedMs: 123 }, m)), m);
  }
});

test("draft undo groups continuous typing and discards redo on a branch", () => {
  const start: History = { present: { a: "" }, past: [], future: [] };
  const a = update(start, { type: "apply", next: { a: "A" }, key: "a", at: 0 });
  const b = update(a, { type: "apply", next: { a: "AB" }, key: "a", at: 200 });
  const undone = update(b, { type: "undo" });
  assert.deepEqual(undone.present, start.present);
  assert.deepEqual(update(undone, { type: "redo" }).present, b.present);
  assert.deepEqual(update(undone, { type: "apply", next: { a: "Other" }, at: 900 }).future, []);
});

test("API sample query handles sorting, projection, first and unsupported shapes", () => {
  const files = starter();
  const q = (params: string) => request(files, getModel(files), "tasks", "/api/tasks?" + params, "Success");
  assert.deepEqual(q("$filter=projectId eq 1&$select=id&$orderby=id desc&$first=2").body, {
    value: [{ id: 10 }, { id: 9 }],
  });
  for (const params of ["$filter=all", "$where=x", "$select=secret", "$first=101", "$first=2&$first=4"])
    assert.equal(q(params).status, 400);
});

test("task commands distinguish HTTP results from procedure receipts", () => {
  const files = starter();
  const send = (outcome: Parameters<typeof request>[4]) =>
    request(files, getModel(files), "task-commands", "/api/task-commands", outcome);
  for (const [example, code] of [
    ["Success", "applied"],
    ["Conflict", "version_conflict"],
    ["Validation", "invalid_request"],
  ] as const) {
    const response = send(example);
    assert.equal(response.status, 201);
    assert.deepEqual(response.body, {
      value: [{ code, id: code === "applied" ? 1 : null, version: code === "applied" ? 2 : null }],
    });
  }
  assert.equal(send("Not signed in").status, 401);
  assert.equal(send("Forbidden").status, 403);
  assert.equal(send("Cold start").status, 503);
});

test("distinct HTTPS hosts, explicit isolation and local-only simulation", () => {
  assert.throws(() => settings("", { PREVIEW_ORIGIN: "http://127.0.0.1:4173" }));
  assert.throws(() => settings("", { WORKSPACE_ORIGIN: "http://workspace.example" }));
  const cfg = settings("", {
    WORKSPACE_ORIGIN: "https://app.example",
    PREVIEW_ORIGIN: "https://preview.example",
    SIMULATE_PROVIDERS: "true",
  });
  assert.equal(cfg.simulation, false);
  const sandbox = headers(cfg, true)["Content-Security-Policy"];
  assert.match(sandbox, /connect-src 'none'/);
  assert.match(sandbox, /form-action 'none'/);
  assert.match(sandbox, /frame-ancestors https:\/\/app\.example/);
  assert.doesNotMatch(headers(cfg, false)["Content-Security-Policy"], /'unsafe-eval'/);
});
