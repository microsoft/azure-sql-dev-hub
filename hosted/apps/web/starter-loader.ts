import { verifyPackage } from "../../packages/contracts/integrity.ts";
import type { Files } from "../../packages/contracts/index.ts";

type Failure = "network" | "timeout" | "unavailable" | "integrity";
export class StarterError extends Error {
  cause: Failure;
  constructor(cause: Failure) {
    super("Starter unavailable");
    this.cause = cause;
  }
}

// The static build knows the uncompressed UTF-8 size. Content-Length can
// refer to compressed bytes. Bound the decoded stream before parsing JSON.
export async function loadStarter(
  expectedHash: string,
  size: number,
  send: typeof fetch = fetch,
): Promise<Files> {
  const signal = AbortSignal.timeout(30000);
  let raw: Uint8Array;
  try {
    const response = await send("/starter.json", {
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
    if (
      !response.ok ||
      !response.body ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
    ) {
      void response.body?.cancel().catch(() => {});
      throw new StarterError("unavailable");
    }
    raw = new Uint8Array(size);
    let length = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.byteLength > size) {
        void reader.cancel().catch(() => {});
        throw new StarterError("integrity");
      }
      raw.set(value, length);
      length += value.byteLength;
    }
    if (length !== size) throw new StarterError("integrity");
  } catch (error) {
    if (signal.aborted) throw new StarterError("timeout");
    if (error instanceof StarterError) throw error;
    throw new StarterError("network");
  }
  try {
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    return (await verifyPackage(data, expectedHash)).files;
  } catch {
    throw new StarterError("integrity");
  }
}
