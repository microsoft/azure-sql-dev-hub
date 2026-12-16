import { stdin, argv } from "node:process";
import { workflowPin } from "../packages/azure/workflow.ts";
import { compare, example } from "./qualification.ts";
import { starter } from "./starter.ts";

const limit = 512 * 1024;

async function input() {
  if (stdin.isTTY) throw new Error();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.byteLength;
    if (size > limit) throw new Error();
    chunks.push(chunk);
  }
  const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  // Count member separators outside strings before parsing. JSON.parse normally
  // discards repeated keys, including equivalent escaped spellings of a key.
  let depth = 0;
  let members = 0;
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quoted && c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (!quoted) {
      if (c === ":") members++;
      if (c === "{" || c === "[") depth++;
      if (c === "}" || c === "]") depth--;
      if (depth > 16) throw new Error();
    }
  }
  const parsed: unknown = JSON.parse(raw, (_key, value: unknown) => {
    if (value && typeof value === "object" && !Array.isArray(value)) members -= Object.keys(value).length;
    return value;
  });
  if (members) throw new Error();
  return parsed;
}

async function main() {
  const pin = workflowPin(starter());
  const [mode, ...extra] = argv.slice(2);
  if (extra.length || (mode !== "--example" && mode !== "--check")) {
    console.error("Use --example or pipe one private UTF-8 JSON projection to --check.");
    process.exitCode = 2;
    return;
  }
  if (mode === "--example") {
    console.log(JSON.stringify(example(pin), null, 2));
    return;
  }
  try {
    const report = compare(await input(), pin);
    console.log(JSON.stringify(report, null, 2));
    if (!report.matches) process.exitCode = 1;
  } catch {
    console.error("Invalid projection. Check the schema, proposed identifiers, size and encoding.");
    process.exitCode = 2;
  }
}

main().catch(() => {
  console.error("Cannot load the current starter. Check the trusted tooling checkout.");
  process.exitCode = 2;
});
