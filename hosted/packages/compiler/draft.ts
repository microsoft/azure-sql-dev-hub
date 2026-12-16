import type { Files } from "../contracts/index.ts";
import { checkFiles } from "../contracts/integrity.ts";
import { compile, editable, getModel, modelPath } from "./model.ts";

export function edits(files: Files) {
  return Object.fromEntries(Object.entries(files).filter(([path]) => editable(path)));
}

// All scripts, dependencies, workflows and generated files come from the
// current verified starter and compiler. Preserve the edited model's formatting.
export function rebuildDraft(base: Files, raw: Files): Files {
  checkFiles(raw);
  const files = { ...base, ...edits(raw) };
  const result = { ...compile(files, getModel(files)), [modelPath]: files[modelPath] };
  checkFiles(result);
  return result;
}
