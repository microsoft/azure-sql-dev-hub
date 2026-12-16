import { test } from "node:test";
import assert from "node:assert/strict";
import { typescript as ts } from "monaco-editor/esm/vs/language/typescript/lib/typescriptServices.js";
import { starter } from "../scripts/starter.ts";
import { cardPath, modelPath, uiRoot, editable } from "../packages/compiler/model.ts";
import { localDefinition } from "../packages/compiler/definition.ts";
import { formatSource } from "../packages/compiler/format.ts";

const files = starter();
function lookup(name: string) {
  return localDefinition(ts, { files, path: cardPath, offset: files[cardPath].lastIndexOf(name) });
}
test("resolve local TypeScript imports and generated symbols against the draft", () => {
  for (const [word, source] of [
    ["displayDate", "data/board.ts"],
    ["model", "generated/model.ts"],
    ["open", "components/TaskCard.tsx"],
  ]) {
    const found = lookup(word);
    assert.ok(found);
    assert.equal(found.path, uiRoot + source);
    const line = files[found.path].split("\n")[found.line - 1];
    assert.equal(line.slice(found.column - 1, found.column - 1 + found.length), word);
  }
  const path = uiRoot + "components/Custom.tsx";
  const helper = uiRoot + "components/math.ts";
  const text = 'import {value as source} from "./math.ts";\nexport const result=source;';
  const pos = {
    files: { ...files, [path]: text, [helper]: "// 🧮\nexport const value = 4;" },
    path,
    offset: text.lastIndexOf("source"),
  };
  assert.deepEqual(localDefinition(ts, pos), { path: helper, line: 2, column: 14, length: 5 });
});

test("no definition is returned for an external reference, invalid cursor or non-app source", () => {
  const source = 'import {unsafe} from "../../external.ts";\nunsafe();';
  const data = {
    files: { [cardPath]: source, "dab/ui/external.ts": "export function unsafe(){}" },
    path: cardPath,
    offset: source.lastIndexOf("unsafe"),
  };
  assert.equal(localDefinition(ts, data), undefined);
  const bare = 'import { useEffect as effect } from "react";\neffect();';
  assert.equal(
    localDefinition(ts, { files: { [cardPath]: bare }, path: cardPath, offset: bare.lastIndexOf("effect") }),
    undefined,
  );
  for (const offset of [-1, NaN, 0.5, source.length + 1])
    assert.equal(localDefinition(ts, { ...data, offset }), undefined);
  assert.equal(localDefinition(ts, { ...data, path: "dab/ui/external.ts", offset: 5 }), undefined);
  assert.equal(lookup("button"), undefined);
});

test("the pinned formatter leaves the editable starter intact and keeps generated source locked", async () => {
  for (const [path, text] of Object.entries(files)) {
    const result = await formatSource(path, text);
    assert.deepEqual(result, editable(path) ? { text } : { failure: "unsupported" });
  }
});
test("format only the supplied content, reject syntax errors and keep a large result out of the draft", async () => {
  for (const [path, source, expected] of [
    [cardPath, "export const item={x:1}", "export const item = { x: 1 };\n"],
    [uiRoot + "theme.css", ".a{color:red}", ".a {\n  color: red;\n}\n"],
    [modelPath, '{"x":1}', '{ "x": 1 }\n'],
    ["tests/agent-ui.test.ts", "let a=0", "let a = 0;\n"],
  ]) {
    assert.deepEqual(await formatSource(path, source), { text: expected });
  }
  for (const [path, source] of [
    [cardPath, "let a = ;"],
    [modelPath, '{"x":}'],
    [uiRoot + "theme.css", ".a{color:"],
  ]) {
    assert.deepEqual(await formatSource(path, source), { failure: "validation" });
  }
  assert.deepEqual(await formatSource(cardPath, "//" + "a".repeat(512 * 1024 - 2)), { failure: "capacity" });
});
