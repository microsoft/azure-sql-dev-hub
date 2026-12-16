import type * as TS from "typescript";
import type { PreviewMessage } from "../contracts/index.ts";

type Slot = Extract<PreviewMessage, { type: "selection" }>["slotId"];
const targets = {
  card: ["TaskCard", "button"],
  editor: ["TaskEditor", "dialog"],
  header: ["TeamBoard", "header"],
} as const satisfies Record<Slot, readonly [string, string]>;

export interface Binding {
  slot: Slot;
  state: "attached" | "missing" | "custom" | "invalid";
  line: number;
  insert?: number;
}

// Parse only. Do not load imports, transpile or evaluate the user's source.
// Only propose a change to the starter's unambiguous top-level JSX target.
export function inspectBinding(ts: typeof TS, slot: Slot, text: string): Binding {
  const source = ts.createSourceFile("component.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const errors = (source as TS.SourceFile & { parseDiagnostics: readonly TS.Diagnostic[] }).parseDiagnostics;
  if (!errors || errors.length) return { slot, state: "invalid", line: 1 };
  const [name, tag] = targets[slot];
  const functions = source.statements.filter(ts.isFunctionDeclaration).filter((fn) => fn.name?.text === name);
  const fn = functions[0];
  let line = 1;
  const custom = (): Binding => ({ slot, state: "custom", line });
  if (
    functions.length !== 1 ||
    !fn.body ||
    !fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  )
    return custom();
  line = source.getLineAndCharacterOfPosition(fn.getStart(source)).line + 1;
  const returns = fn.body.statements.filter(ts.isReturnStatement);
  if (returns.length !== 1) return custom();
  let root = returns[0].expression;
  while (root && ts.isParenthesizedExpression(root)) root = root.expression;
  if (!root) return custom();
  const elements =
    slot === "header" && ts.isJsxFragment(root)
      ? root.children.filter(ts.isJsxElement)
      : ts.isJsxElement(root)
        ? [root]
        : [];
  const choices = elements.filter((e) => e.openingElement.tagName.getText(source) === tag);
  if (choices.length !== 1) return custom();
  const target = choices[0].openingElement;
  line = source.getLineAndCharacterOfPosition(target.getStart(source)).line + 1;
  const markers: TS.JsxAttribute[] = [];
  let matchingElements = 0;
  function visit(node: TS.Node) {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === "data-slot") markers.push(node);
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(source) === tag
    )
      matchingElements++;
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (target.attributes.properties.some(ts.isJsxSpreadAttribute)) return custom();
  if (!markers.length)
    return matchingElements === 1
      ? { slot, state: "missing", line, insert: target.tagName.getEnd() }
      : custom();
  const marker = markers[0];
  if (markers.length !== 1 || marker.parent !== target.attributes) return custom();
  const init = marker.initializer;
  const value = init && ts.isJsxExpression(init) ? init.expression : init;
  return value && ts.isStringLiteralLike(value) && value.text === slot
    ? { slot, state: "attached", line }
    : custom();
}

export function insertBinding(text: string, finding: Binding) {
  const { slot, insert } = finding;
  if (
    finding.state !== "missing" ||
    insert === undefined ||
    !Number.isSafeInteger(insert) ||
    insert < 1 ||
    insert >= text.length
  )
    return;
  const tag = targets[slot][1];
  if (!text.slice(0, insert).endsWith("<" + tag) || !/^[\s>]/.test(text.slice(insert))) return;
  return text.slice(0, insert) + ' data-slot="' + slot + '"' + text.slice(insert);
}
