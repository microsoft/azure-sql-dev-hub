import * as esbuild from "esbuild-wasm";
import { options } from "../../packages/compiler/bundle.ts";
import type { Files } from "../../packages/contracts/index.ts";
import { checkFiles } from "../../packages/contracts/integrity.ts";

import { substitute, type Prebuilt } from "../../packages/compiler/prebuilt.ts";

declare const __BOARD_PREVIEW__: Prebuilt;
let ready: Promise<void> | undefined;
self.onmessage = async ({ data }: { data: { id: number; files: Files } }) => {
  const { id, files } = data;
  try {
    checkFiles(files);
    const preset = await substitute(files, __BOARD_PREVIEW__);
    if (preset) {
      self.postMessage({ id, ...preset });
      return;
    }
    ready ??= esbuild.initialize({ wasmURL: "/esbuild.wasm", worker: false });
    try {
      await ready;
    } catch {
      self.postMessage({
        id,
        cause: "unavailable",
        problem: {
          file: "",
          line: 0,
          column: 0,
          message: "The source compiler could not load. Check your connection and restart the preview.",
        },
      });
      return;
    }
    const output = await esbuild.build(options(files));
    const js = output.outputFiles.find((f) => f.path.endsWith(".js"))?.text;
    const css = output.outputFiles.find((f) => f.path.endsWith(".css"))?.text;
    if (!js || js.length > 4000000 || (css?.length ?? 0) > 524288)
      throw new Error("Preview size limit reached");
    self.postMessage({ id, js, css: css || "" });
  } catch (error) {
    const issue = (error as esbuild.BuildFailure).errors?.[0];
    const location = issue?.location;
    self.postMessage({
      id,
      problem: {
        message: (issue?.text || (error instanceof Error ? error.message : "Cannot build the app.")).slice(
          0,
          400,
        ),
        file: location?.file.replace(/^board:/, "") || "",
        line: location?.line || 1,
        column: (location?.column || 0) + 1,
      },
    });
  }
};
