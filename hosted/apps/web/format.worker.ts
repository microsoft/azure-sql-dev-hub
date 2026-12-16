import { formatSource } from "../../packages/compiler/format.ts";

self.onmessage = async ({ data }: MessageEvent<{ path: string; source: string }>) => {
  self.postMessage(await formatSource(data.path, data.source));
};
