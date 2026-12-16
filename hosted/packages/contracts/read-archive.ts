import { archive, checkFiles } from "./integrity.ts";
import type { Files } from "./index.ts";

// Read just the deterministic ZIP format produced by archive(). No extraction
// to disk, guessing encodings, data descriptors, ZIP64, extras or directories.
export const zipLimit = 6 * 1024 * 1024;

function check(value: unknown): asserts value {
  if (!value) throw new Error("Unsupported project ZIP");
}

function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function inspect(bytes: Uint8Array) {
  check(bytes.length >= 22 && bytes.length <= zipLimit);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const end = bytes.length - 22;
  const count = u16(end + 10);
  const index = u32(end + 16);
  check(
    u32(end) === 0x06054b50 &&
      u32(end + 4) === 0 &&
      !u16(end + 20) &&
      count > 0 &&
      count <= 200 &&
      u16(end + 8) === count &&
      index + u32(end + 12) === end,
  );

  const records: { path: string; size: number; data: Uint8Array }[] = [];
  let directory = index;
  let local = 0;
  let total = 0;
  for (let i = 0; i < count; i++) {
    check(directory + 46 <= end && local + 30 <= index);
    const length = u16(directory + 28);
    const packed = u32(directory + 20);
    const size = u32(directory + 24);
    const start = local + 30 + length;
    total += size;
    check(
      length > 0 &&
        length <= 180 &&
        directory + 46 + length <= end &&
        packed > 0 &&
        packed <= 600 * 1024 &&
        start + packed <= index &&
        size <= 512 * 1024 &&
        total <= 5 * 1024 * 1024,
    );
    // Central and local file metadata must agree, including name, CRC,
    // flags, compression method and sizes. Each record starts at the last end.
    check(
      u32(directory) === 0x02014b50 &&
        u16(directory + 4) === 20 &&
        u16(directory + 6) === 20 &&
        !u16(directory + 8) &&
        u16(directory + 10) === 8 &&
        !u32(directory + 30) &&
        !u32(directory + 34) &&
        !u32(directory + 38) &&
        u32(directory + 42) === local &&
        u32(local) === 0x04034b50 &&
        same(bytes.subarray(directory + 6, directory + 32), bytes.subarray(local + 4, local + 30)),
    );
    const name = bytes.subarray(directory + 46, directory + 46 + length);
    check(name.every((byte) => byte < 128) && same(name, bytes.subarray(local + 30, start)));
    const path = String.fromCharCode(...name);
    check(!i || path > records[i - 1].path);
    records.push({ path, size, data: bytes.subarray(start, start + packed) });
    local = start + packed;
    directory += 46 + length;
  }
  check(directory === end && local === index);
  checkFiles(Object.fromEntries(records.map(({ path }) => [path, ""])));
  return records;
}

async function inflate(data: Uint8Array, size: number) {
  // Feed small compressed chunks with backpressure. Never allocate an output
  // buffer larger than the checked length, even if that length is a lie.
  let offset = 0;
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset === data.length) return controller.close();
      const chunk = data.slice(offset, offset + 512);
      offset += chunk.length;
      controller.enqueue(chunk);
    },
  });
  const reader = input.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const output = new Uint8Array(size);
  let written = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      check(written + value.length <= size);
      output.set(value, written);
      written += value.length;
    }
    check(written === size);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(output);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function readArchive(bytes: Uint8Array): Promise<Files> {
  const records = inspect(bytes);
  const files: Record<string, string> = Object.create(null);
  for (const { path, size, data } of records) files[path] = await inflate(data, size);
  // Check CRC, time, DEFLATE bytes and all other metadata against the writer.
  // A matching archive format says nothing about the trustworthiness of its source.
  check(same(bytes, archive(files)));
  return files;
}
