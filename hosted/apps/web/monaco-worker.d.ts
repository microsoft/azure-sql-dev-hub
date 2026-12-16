// The bundled worker exports the language service as JavaScript only.
declare module "monaco-editor/esm/vs/language/typescript/ts.worker.js" {
  export const libFileMap: Readonly<Record<string, string>>;
  export const ts: { typescript: typeof import("typescript") };
}
declare module "monaco-editor/esm/vs/language/typescript/lib/lib.js" {
  export const libFileMap: Readonly<Record<string, string>>;
}
declare module "monaco-editor/esm/vs/language/typescript/lib/typescriptServices.js" {
  export const typescript: typeof import("typescript");
}
