import { digest, type Files } from "../contracts/index.ts";
import { generate, getModel, uiRoot } from "./model.ts";

export const generatedModel = uiRoot + "generated/model.ts";
export interface Prebuilt {
  clientHash: string;
  prefix: string;
  suffix: string;
  css: string;
}

// Every UI file outside the structured model must match the reviewed
// virtual filesystem. In particular, an added file or CSS change is source.
export const clientHash = (files: Files) =>
  digest(
    Object.fromEntries(
      Object.entries(files).filter(([key]) => key.startsWith(uiRoot) && key !== generatedModel),
    ),
  );

export async function substitute(files: Files, preview: Prebuilt) {
  if ((await clientHash(files)) !== preview.clientHash) return;
  const model = getModel(files);
  if (generate(model)[generatedModel] !== files[generatedModel]) return;
  // Embed a serialized string literal as the argument to JSON.parse. Never
  // insert a raw label, expression, or HTML into the bundle.
  const data = JSON.stringify(JSON.stringify(model));
  return { js: preview.prefix + data + preview.suffix, css: preview.css };
}
