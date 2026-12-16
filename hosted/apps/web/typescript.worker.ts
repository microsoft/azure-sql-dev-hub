// Keep Monaco's worker initializer for editor requests. A dedicated instance
// of that same asset can inspect draft TSX without loading another parser.
import type { Files } from "../../packages/contracts/index.ts";
import { checkTypes, type UiLibrary, type Findings } from "../../packages/compiler/typecheck.ts";
import { ts, libFileMap } from "monaco-editor/esm/vs/language/typescript/ts.worker.js";
import { localDefinition, type Lookup } from "../../packages/compiler/definition.ts";
import { inspectBinding } from "../../packages/compiler/bindings.ts";
import type { Slot } from "./bridge.ts";

export interface Inspect {
  id: number;
  entries: { slot: Slot; text: string }[];
}
if (self.name === "board-definition") {
  self.onmessage = ({ data }: MessageEvent<Lookup>) => {
    try {
      self.postMessage({ target: localDefinition(ts.typescript, data) });
    } catch {
      self.postMessage({ failure: "unavailable" });
    }
  };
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

declare const __UI_TYPES_HASH__: string;
export type TypeResult = { findings: Findings } | { failure: "integrity" | "network" | "unavailable" };

// Fetch only the fixed declaration asset on explicit request. The draft
// never appears in a URL, request body or header. Refuse mixed site builds.
async function readLibrary(response: Response): Promise<UiLibrary> {
  if (!response.body) throw Error();
  const reader = response.body.getReader();
  const bytes = new Uint8Array(2 * 1024 * 1024);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > bytes.length) {
      await reader.cancel();
      throw Error();
    }
    bytes.set(value, size);
    size += value.length;
  }
  const raw = bytes.subarray(0, size);
  const signature = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const hash = "sha256:" + Array.from(signature, (b) => b.toString(16).padStart(2, "0")).join("");
  if (hash !== __UI_TYPES_HASH__) throw Error();
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
}

async function check(data: Files): Promise<TypeResult> {
  let failure: "integrity" | "network" | "unavailable" = "network";
  try {
    const response = await fetch("/ui-types.json", {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-cache",
    });
    if (!response.ok) return { failure };
    failure = "integrity";
    const library = await readLibrary(response);
    failure = "unavailable";
    return { findings: checkTypes(ts.typescript, libFileMap, library, data) };
  } catch {
    return { failure };
  }
}
if (self.name === "board-types") {
  self.onmessage = async ({ data }: MessageEvent<Files>) => self.postMessage(await check(data));
}
