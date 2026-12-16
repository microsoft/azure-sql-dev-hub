// The bundled worker exports the language service as JavaScript only.
declare module "monaco-editor/esm/vs/language/typescript/ts.worker.js" {
  export const ts: { typescript: typeof import("typescript") };
}
