import { format } from "prettier/standalone";
import * as ts from "prettier/plugins/typescript";
import * as estree from "prettier/plugins/estree";
import * as babel from "prettier/plugins/babel";
import * as postcss from "prettier/plugins/postcss";
import { editable, modelPath } from "./model.ts";

export type FormatResult = { text: string } | { failure: "validation" | "capacity" | "unsupported" };
// Keep the formatter separate from the first render and the live editor.
// Use fixed bundled parsers only. No project config, imports or plugins.
export async function formatSource(path: string, source: string): Promise<FormatResult> {
  if (!editable(path)) return { failure: "unsupported" };
  try {
    const json = path === modelPath;
    const css = path.endsWith(".css");
    const text = await format(source, {
      filepath: path,
      parser: json ? "json" : css ? "css" : "typescript",
      plugins: json ? [babel, estree] : css ? [postcss] : [ts, estree],
      embeddedLanguageFormatting: "off",
      endOfLine: "lf",
      printWidth: 110,
      tabWidth: 2,
    });
    if (json && JSON.stringify(JSON.parse(text)) !== JSON.stringify(JSON.parse(source)))
      return { failure: "validation" };
    if (!text.isWellFormed() || text.includes("\0")) return { failure: "validation" };
    if (new TextEncoder().encode(text).length > 512 * 1024) return { failure: "capacity" };
    return { text };
  } catch {
    return { failure: "validation" };
  }
}
