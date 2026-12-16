import { argv, stdin } from "node:process";
import { usageReport } from "../packages/checks/usage.ts";

// Use standard input only. Never open a path from an event or print a parser
// exception, build identifier, input text or other value outside the schema.
async function read() {
  const [current, baseline, ...extra] = argv.slice(2);
  if (stdin.isTTY || extra.length) throw Error();
  const report = usageReport(current, baseline);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let pending = "";
  function line(value: string) {
    if (value.length > 1024) throw Error();
    if (value.trim()) report.add(value);
  }
  for await (const chunk of stdin) {
    size += chunk.byteLength;
    if (size > 64 * 1024 * 1024) throw Error();
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop()!;
    if (pending.length > 1024) throw Error();
    for (const value of lines) line(value);
  }
  line(pending + decoder.decode());
  return report.finish();
}

try {
  console.log(JSON.stringify(await read(), null, 2));
} catch {
  console.error(
    "Pipe approved UTF-8 event JSON lines into node scripts/usage.ts CURRENT [BASELINE]. Check the projection, input size and coverage for each build.",
  );
  process.exitCode = 2;
}
