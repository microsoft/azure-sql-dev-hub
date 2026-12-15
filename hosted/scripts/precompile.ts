import { build } from "esbuild";
import { options } from "../packages/compiler/bundle.ts";
import { clientHash, generatedModel, type Prebuilt } from "../packages/compiler/prebuilt.ts";
import type { Files } from "../packages/contracts/index.ts";

export async function precompile(files: Files): Promise<Prebuilt> {
  const token = "__SQL_BOARD_VALIDATED_JSON_VALUE__";
  const entry = { ...files, [generatedModel]: "export const model=JSON.parse(" + token + ");" };
  const { outputFiles } = await build(options(entry));
  const parts = outputFiles.find((f) => f.path.endsWith(".js"))?.text.split(token);
  const css = outputFiles.find((f) => f.path.endsWith(".css"))?.text;
  if (!css || !parts || parts.length !== 2) throw new Error("Cannot precompile the reviewed task board");
  return { prefix: parts[0], suffix: parts[1], css, clientHash: await clientHash(files) };
}
