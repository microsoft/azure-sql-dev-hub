import type * as TS from "typescript";
import type { Files } from "../contracts/index.ts";
import { uiFiles } from "./typecheck.ts";

export interface Lookup {
  path: string;
  offset: number;
  files: Files;
}
export interface Target {
  path: string;
  line: number;
  column: number;
  length: number;
}

// Resolve relative imports and local declarations against one immutable draft.
// This language service has no disk, plugin, package or network resolver.
export function localDefinition(ts: typeof TS, { path, offset, files }: Lookup): Target | undefined {
  const sources = uiFiles(files);
  if (
    !Object.hasOwn(sources, path) ||
    !/\.tsx?$/.test(path) ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > sources[path].length
  )
    return;
  const snapshots = new Map<string, TS.IScriptSnapshot>();
  for (const [file, text] of Object.entries(sources))
    snapshots.set("/" + file, ts.ScriptSnapshot.fromString(text));
  const options: TS.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    noEmit: true,
    noLib: true,
    types: [],
  };
  const service = ts.createLanguageService({
    getScriptFileNames: () => Array.from(snapshots.keys()).filter((f) => /\.tsx?$/.test(f)),
    getScriptVersion: () => "1",
    getScriptSnapshot: (name) => snapshots.get(name),
    getCompilationSettings: () => options,
    getDefaultLibFileName: () => "/lib.d.ts",
    getCurrentDirectory: () => "/",
    useCaseSensitiveFileNames: () => true,
    fileExists: (name) => snapshots.has(name),
    readFile: (name) => {
      const doc = snapshots.get(name);
      return doc?.getText(0, doc.getLength());
    },
  });
  try {
    const definitions = service.getDefinitionAtPosition("/" + path, offset);
    for (const def of definitions ?? []) {
      // TypeScript can return the import itself when it cannot resolve a
      // package. Do not present that fallback as a local definition.
      if (def.kind === ts.ScriptElementKind.alias || !snapshots.has(def.fileName)) continue;
      const next = def.fileName.slice(1);
      const { start, length } = def.textSpan;
      if (!Object.hasOwn(sources, next) || start < 0 || length < 0 || start + length > sources[next].length)
        continue;
      const unit = service.getProgram()?.getSourceFile(def.fileName);
      if (!unit) continue;
      const location = unit.getLineAndCharacterOfPosition(start);
      return { path: next, line: location.line + 1, column: location.character + 1, length };
    }
  } finally {
    service.dispose();
  }
}
