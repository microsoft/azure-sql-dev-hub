import { changedPaths } from "../../packages/contracts/integrity.ts";
import type { Files } from "../../packages/contracts/index.ts";
import { compile, getModel, modelPath, uiRoot, validateModel } from "../../packages/compiler/model.ts";

const generated = uiRoot + "generated/model.ts";
type DisplayChange =
  | { state: "invalid" }
  | { state: "stale" }
  | { state: "unchanged" }
  | { state: "changed"; label: string; output: Files; changes: string[] };

// A display edit may update only the app model and its TypeScript projection.
// Reuse the compiler's rules for saved columns. Never rewrite prior migrations
// to update a card, including when a draft uses an older generator.
export function displayChange(files: Files, id: string, label: string, card: boolean): DisplayChange {
  let model;
  try {
    model = getModel(files);
  } catch {
    return { state: "stale" };
  }
  const existing = model.fields.find((f) => f.id === id);
  if (!existing) return { state: "stale" };
  try {
    const next = validateModel(
      { ...model, fields: model.fields.map((f) => (f.id === id ? { ...f, label, card } : f)) },
      model,
    );
    const clean = next.fields.find((f) => f.id === id)!;
    if (clean.label === existing.label && clean.card === existing.card) return { state: "unchanged" };
    const output = compile(files, next);
    const changes = changedPaths(files, output);
    if (changes.some((path) => path !== generated && path !== modelPath)) return { state: "stale" };
    return { state: "changed", label: clean.label, output, changes };
  } catch {
    return { state: "invalid" };
  }
}
