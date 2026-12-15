import * as esbuild from "esbuild-wasm";
import { options } from "../../packages/compiler/bundle.ts";
import type { Files } from "../../packages/contracts/index.ts";
import { checkFiles } from "../../packages/contracts/integrity.ts";

const ready = esbuild.initialize({ wasmURL: "/esbuild.wasm", worker: false });
self.onmessage = async ({ data }: { data: { id: number; files: Files } }) => {
  const { id, files } = data;
  try {
    checkFiles(files);
    await ready;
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
