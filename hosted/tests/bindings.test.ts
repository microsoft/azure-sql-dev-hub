import assert from "node:assert/strict";
import { test } from "node:test";
import ts from "typescript";
import { inspectBinding, insertBinding, type Binding } from "../packages/compiler/bindings.ts";
import { components } from "../apps/web/agent-context.ts";
import { starter } from "../scripts/starter.ts";
import { localExample } from "../packages/compiler/examples.ts";

const base = starter();
const slots = ["card", "editor", "header"] as const;
test("selectable starter and example components keep their markers during model regeneration", () => {
  for (const files of [
    base,
    localExample(base, base, "loans"),
    localExample(base, base, "soon"),
    localExample(base, base, "reference"),
  ]) {
    for (const slot of slots) {
      const text = files[components[slot].path];
      const result = inspectBinding(ts, slot, text);
      assert.equal(result.state, "attached");
      assert.equal(insertBinding(text, result), undefined);
    }
  }
});

test("a missing literal can be restored without changing any surrounding bytes", () => {
  for (const slot of slots) {
    const attr = ' data-slot="' + slot + '"';
    const text =
      "// Marker " +
      attr +
      " 👓\r\n" +
      base[components[slot].path].replace(attr, "").replaceAll("\n", "\r\n");
    const result = inspectBinding(ts, slot, text);
    assert.equal(result.state, "missing");
    assert.ok(result.line > 1);
    const output = insertBinding(text, result)!;
    assert.equal(output.replaceAll(attr, ""), text.replaceAll(attr, ""));
    assert.equal(output.length, text.length + attr.length);
    assert.equal(inspectBinding(ts, slot, output).state, "attached");
  }
});

test("parse syntax and JSX element ownership, never match comments or rewrite a custom layout", () => {
  const card = (markup: string) => "export function TaskCard() {return (" + markup + ");}";
  for (const marker of ["'card'", '{"card"}', "{`card`}"]) {
    const result = inspectBinding(ts, "card", card("<button data-slot=" + marker + ">hello</button>"));
    assert.equal(result.state, "attached");
  }
  const cases = [
    '<button data-slot={"component"}>hello</button>',
    "<button data-slot={name}>hello</button>",
    "<button {...props}>hello</button>",
    '<button data-slot="card" data-slot="card">hello</button>',
    '<button><span data-slot="card">hello</span></button>',
    "<><button>one</button><button>two</button></>",
    "<><button>one</button><article>two</article></>",
    "<div><button>one</button></div>",
    "<button/>",
    "a?<button>one</button>:<article>two</article>",
  ].map(card);
  cases.push(
    "export const TaskCard=()=> <button>hello</button>;",
    "export function TaskCard(){ if(a)return <button>one</button>; return <button>two</button>;}",
    card("<button>one</button>") + card("<button>two</button>"),
  );
  for (const text of cases) {
    const result = inspectBinding(ts, "card", text);
    assert.equal(result.state, "custom", text);
    assert.equal(insertBinding(text, result), undefined);
  }
  const bad = inspectBinding(ts, "card", card("<button>"));
  assert.equal(bad.state, "invalid");
  const valid = card("<button>hello</button>");
  const result = inspectBinding(ts, "card", valid);
  for (const insert of [-1, 0, 1, 4.5, valid.length, Infinity])
    assert.equal(insertBinding(valid, { ...result, insert }), undefined);
  assert.equal(insertBinding("unrelated", result), undefined);
  const wrong: Binding = { ...result, slot: "header" };
  assert.equal(insertBinding(valid, wrong), undefined);
});
