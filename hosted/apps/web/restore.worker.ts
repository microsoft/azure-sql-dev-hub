import type { Files } from "../../packages/contracts/index.ts";
import { zipLimit } from "../../packages/contracts/read-archive.ts";
import { inspectProject } from "../../packages/github/restore.ts";

// This dedicated worker reads data only. Never import, compile or evaluate
// modules from the ZIP. Return only a sanitized local draft for review.
self.onmessage = async ({ data }: { data: { file: File; base: Files } }) => {
  try {
    if (!data.file.size || data.file.size > zipLimit) return self.postMessage({ problem: "invalid" });
    try {
      new DecompressionStream("deflate-raw");
    } catch {
      return self.postMessage({ problem: "unsupported" });
    }
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    self.postMessage(await inspectProject(data.base, bytes));
  } catch {
    self.postMessage({ problem: "unavailable" });
  }
};
