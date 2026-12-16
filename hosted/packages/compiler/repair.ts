import { changedPaths, checkFiles } from "../contracts/integrity.ts";
import type { Files } from "../contracts/index.ts";
import { compile, editable, getModel, modelPath } from "./model.ts";

// Returning to one file can be useful after making other edits during an
// outage. Never copy a generated migration or protected file individually.
export function repairFile(current: Files, source: Files, path: string): Files {
  if (!editable(path) || !Object.hasOwn(source, path) || !Object.hasOwn(current, path))
    throw new Error("No matching editable file");
  const next = {
    ...(path === modelPath ? compile(current, getModel(source)) : current),
    [path]: source[path],
  };
  checkFiles(next);
  return next;
}

export function repairChoices(current: Files, source: Files) {
  return changedPaths(current, source).filter(
    (path) => editable(path) && Object.hasOwn(source, path) && Object.hasOwn(current, path),
  );
}
