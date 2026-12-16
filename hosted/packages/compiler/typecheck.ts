import type * as TS from "typescript";
import type { Files } from "../contracts/index.ts";

export interface UiLibrary {
  compiler: string;
  declarations: Files;
  notices: Files;
}
interface Location {
  file: string;
  line: number;
  column: number;
}
export interface TypeProblem extends Location {
  code: number;
  message: string;
}
export interface Findings {
  total: number;
  problems: TypeProblem[];
  fields: (Location & { field: string })[];
}

const prefix = "dab/ui/src/";
const globals = `interface ImportMeta {
  readonly env: { readonly DEV:boolean; readonly MODE:string; readonly VITE_BOARD_RELEASE?:string };
}
declare module "*.css" {}
`;
export function uiFiles(project: Files): Files {
  return Object.fromEntries(
    Object.entries(project).filter(
      ([path]) =>
        path.startsWith(prefix) &&
        /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.(?:tsx?|json)$/.test(path.slice(prefix.length)),
    ),
  );
}

// Match the starter's strict client check for supported imports. No ts.sys,
// local paths, config files, plugins, package installation or remote resolution.
export function checkTypes(ts: typeof TS, standard: Files, library: UiLibrary, project: Files): Findings {
  if (ts.version !== library.compiler) throw Error("Compiler version mismatch");
  const files = new Map<string, string>();
  for (const [name, source] of Object.entries(standard))
    if (/^lib(?:\.[a-z0-9]+)*\.d\.ts$/.test(name)) files.set("/lib/" + name, source);
  for (const [name, source] of Object.entries(library.declarations)) files.set("/" + name, source);
  files.set("/environment.d.ts", globals);
  const roots = ["/environment.d.ts"];
  const names = new Map<string, string>();
  for (const [path, text] of Object.entries(uiFiles(project))) {
    const name = "/src/" + path.slice(prefix.length);
    files.set(name, text);
    names.set(name, path);
    if (/\.tsx?$/.test(name)) roots.push(name);
  }
  if (!files.has("/src/main.tsx")) throw Error("Missing UI entry");
  const options: TS.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    verbatimModuleSyntax: true,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    types: [],
  };
  const host: TS.CompilerHost = {
    getSourceFile(name, language) {
      const source = files.get(name);
      return source == null ? undefined : ts.createSourceFile(name, source, language);
    },
    getDefaultLibFileName: () => "/lib/lib.es2022.full.d.ts",
    writeFile: () => {
      throw Error("Read-only");
    },
    getCurrentDirectory: () => "/",
    fileExists: (name) => files.has(name),
    readFile: (name) => files.get(name),
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
  };
  const program = ts.createProgram(roots, options, host);
  if (program.getOptionsDiagnostics().length || program.getGlobalDiagnostics().length)
    throw Error("UI type library unavailable");
  const problems: TypeProblem[] = [];
  const fields: Findings["fields"] = [];
  const checker = program.getTypeChecker();
  // Task has an index signature for dynamic data. Flag probable typos in
  // direct property reads separately from actual TypeScript errors.
  function checkField(node: TS.Node) {
    if (fields.length === 10) return;
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
      const type = checker.getNonNullableType(checker.getTypeAtLocation(node.expression));
      const symbol = type.getSymbol();
      if (
        symbol?.name === "Task" &&
        symbol.declarations?.some(
          (d) => ts.isInterfaceDeclaration(d) && d.getSourceFile().fileName === "/src/data/board.ts",
        ) &&
        checker.getIndexTypeOfType(type, ts.IndexKind.String) &&
        !checker.getPropertyOfType(type, node.name.text)
      ) {
        const unit = node.getSourceFile();
        const point = unit.getLineAndCharacterOfPosition(node.name.getStart(unit));
        fields.push({
          file: names.get(unit.fileName)!,
          line: point.line + 1,
          column: point.character + 1,
          field: node.name.text.slice(0, 80),
        });
      }
    }
    ts.forEachChild(node, checkField);
  }
  let total = 0;
  function collect(source: TS.SourceFile, group: readonly TS.Diagnostic[]) {
    for (const d of group) {
      if (d.category !== ts.DiagnosticCategory.Error) continue;
      total++;
      if (problems.length >= 20) continue;
      const point = source.getLineAndCharacterOfPosition(d.start || 0);
      problems.push({
        file: names.get(source.fileName)!,
        line: point.line + 1,
        column: point.character + 1,
        code: d.code,
        message: ts.flattenDiagnosticMessageText(d.messageText, " ").slice(0, 400),
      });
    }
  }
  // Report syntax first across the project so a flood of secondary type
  // failures can't hide a broken file outside the displayed twenty.
  const sources = roots
    .slice(1)
    .sort()
    .map((name) => {
      const source = program.getSourceFile(name);
      if (!source) throw Error("Missing source");
      const syntax = program.getSyntacticDiagnostics(source);
      collect(source, syntax);
      if (!syntax.length) checkField(source);
      return source;
    });
  for (const source of sources) collect(source, program.getSemanticDiagnostics(source));
  return { problems, total, fields };
}
