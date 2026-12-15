import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as core from "../../assets/js/sqlapp/sqlapp-core.mjs";

const data = (id) => JSON.parse(readFileSync(new URL(`../../_data/sqlapp/${id}.json`, import.meta.url)));
const descriptor = data("browser");
const catalog = data("catalog");
const joined = core.withBrowser(catalog, descriptor);
const item = core.getItem(joined, "task-board");

test("browser sidecar makes one preview discoverable without changing desktop features", () => {
  assert.equal(item.browser.id, "react-dab");
  assert.equal(core.hasStarter(item), false);
  assert.equal(core.getItem(catalog, "task-board").browser, undefined);
  assert.deepEqual(core.defaultOptions(item), core.defaultOptions(core.getItem(catalog, item.id)));
  assert.deepEqual(core.withBrowser(joined, null), catalog);
  assert.deepEqual(joined.taxonomy.deploysTo, catalog.taxonomy.deploysTo);
  assert.equal(joined.items.filter((i) => i.browser).length, 1);
  const state = core.decodeFilterState(joined, "browser=preview&framework=react");
  assert.deepEqual(core.filterItems(joined, state).map((i) => i.id), ["task-board"]);
  assert.equal(core.categoryCounts(joined, state).all, 1);
  assert.equal(core.facetCounts(joined, state).browser.preview, 1);
  assert.equal(core.facetCounts(joined, state).framework.nextjs, 0);
  assert.deepEqual(core.decodeFilterState(joined, core.encodeFilterState(state)), state);
  assert.deepEqual(core.decodeFilterState(catalog, "browser=preview").facets, {});
  state.facets.framework = ["nextjs"];
  assert.equal(core.filterItems(joined, state).length, 0);
  assert.equal(core.facetCounts(joined, state).browser.preview, 0);
});

test("unknown and withdrawn releases keep desktop and prompt flows available", () => {
  const old = core.getItem(catalog, item.id);
  for (const change of [{status:"disabled"}, {id:"custom"}, {release:"other"}, {capabilities:[]}, {evidenceId:null}]) {
    const sidecar = structuredClone(descriptor);
    Object.assign(sidecar.items[0].variants[0], change);
    assert.equal(core.browserVariant(sidecar, item.id), null);
    const next = core.getItem(core.withBrowser(catalog, sidecar), item.id);
    assert.equal(core.vscodeRedirectLink(catalog, next), core.vscodeRedirectLink(catalog, old));
    assert.deepEqual(core.renderAppPrompt(catalog, next), core.renderAppPrompt(catalog, old));
  }
  for (const bad of [null, [], {schema:2}, {schema:1, items:[null]}, {schema:1, items:"a"}]) {
    assert.equal(core.browserVariant(bad, item.id), null);
  }
});

test("workspace links contain only public identifiers on the configured origin", () => {
  const origin = "https://editor.example.com";
  const edit = "https://editor.example.com/?template=task-board&variant=react-dab";
  assert.equal(core.workspaceLink(origin, descriptor, item.id), edit);
  assert.equal(core.workspaceLink(origin, descriptor, item.id, "agent"), edit + "&intent=agent");
  assert.equal(core.workspaceLink(origin, descriptor, item.id, "agent&idea=secret"), null);
  assert.equal(core.workspaceLink(origin, descriptor, "not-a-template"), null);
  for (const value of ["javascript:alert(1)", "https://evil.com@editor.example.com", "http://editor.example.com", origin + "/bad", origin + "?name=secret"]) {
    assert.equal(core.workspaceLink(value, descriptor, item.id), null);
  }
});
