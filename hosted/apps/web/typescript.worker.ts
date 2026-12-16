// Keep Monaco's worker initializer for editor requests. A dedicated instance
// of that same asset can inspect draft TSX without loading another parser.
import { ts } from "monaco-editor/esm/vs/language/typescript/ts.worker.js";
import { inspectBinding } from "../../packages/compiler/bindings.ts";
import type { Slot } from "./bridge.ts";

export interface Inspect {
  id: number;
  entries: { slot: Slot; text: string }[];
}
if (self.name === "board-bindings") {
  self.onmessage = ({ data }: { data: Inspect }) => {
    const { id, entries } = data;
    try {
      const syntax = ts.typescript;
      const bindings = entries.map(({ slot, text }) => inspectBinding(syntax, slot, text));
      self.postMessage({ id, bindings });
    } catch {
      self.postMessage({ id });
    }
  };
}
