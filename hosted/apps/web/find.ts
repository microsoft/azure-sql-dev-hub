import type { Files } from "../../packages/contracts/index.ts";
import { editable, uiRoot } from "../../packages/compiler/model.ts";

// Keep this classification aligned with generate() in compiler/model.ts.
// The base migration, grants, seed and DAB configuration are fixed inputs.
export function modelOutput(path: string) {
  return (
    path === uiRoot + "generated/model.ts" ||
    path === ".azuresql/quickstart.json" ||
    path === "db/generated/views.sql" ||
    path === "db/generated/task-command.sql" ||
    (path !== "db/migrations/0001_init.sql" && /^db\/migrations\/\d{4}_/.test(path))
  );
}

export type Location = { path: string; line: number; column: number; length?: number };
export type Finding = Location & { fragment?: { before: string; match: string; after: string } };
export const maxQuery = 200;
const limit = 100;

export function recentPaths(previous: string[], path: string) {
  return [path, ...previous.filter((p) => p !== path)].slice(0, 8);
}

function order(files: Files, recent: string[]) {
  const paths = Object.keys(files).sort();
  const rest = paths.filter((p) => !recent.includes(p));
  return [
    ...recent.filter((p) => Object.hasOwn(files, p)),
    ...rest.filter(editable),
    ...rest.filter((p) => !editable(p)),
  ];
}

export function findPaths(files: Files, current: string, recent: string[], query: string): Finding[] {
  const parts = query
    .slice(0, maxQuery)
    .trim()
    .match(/^(.*?):([1-9]\d{0,6})(?::([1-9]\d{0,6}))?$/);
  const terms = (parts ? parts[1] : query.slice(0, maxQuery))
    .toLowerCase()
    .trim()
    .replaceAll("\\", "/")
    .split(/\s+/);
  const paths = parts && !parts[1] ? [current] : order(files, recent);
  const matches = (s: string) => terms.every((word) => s.toLowerCase().includes(word));
  const found = paths.filter((p) => Object.hasOwn(files, p) && matches(p));
  // Stable sort preserves recent and editable paths among equal results.
  if (terms[0])
    found.sort((a, b) => Number(matches(b.split("/").at(-1)!)) - Number(matches(a.split("/").at(-1)!)));
  return found.map((path) => ({
    path,
    line: parts ? Number(parts[2]) : 1,
    column: parts?.[3] ? Number(parts[3]) : 1,
  }));
}

// Escaped literals only. Use match indices on the original source so case
// folding can't shift a selection. The editors use 1-based UTF-16 columns.
export function findText(files: Files, recent: string[], query: string, exactCase = false, only?: string) {
  const hits: Finding[] = [];
  if (!query || query.length > maxQuery || /[\r\n]/.test(query)) return { hits, more: false };
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), exactCase ? "gu" : "giu");
  for (const path of only === undefined ? order(files, recent) : [only]) {
    if (!Object.hasOwn(files, path)) continue;
    const text = files[path];
    let line = 1,
      start = 0,
      cursor = 0;
    for (const match of text.matchAll(pattern)) {
      if (hits.length === limit) return { hits, more: true };
      const at = match.index;
      for (; cursor < at; cursor++) {
        const c = text.charCodeAt(cursor);
        if (c === 10 || (c === 13 && text.charCodeAt(cursor + 1) !== 10)) {
          line++;
          start = cursor + 1;
        }
      }
      const end = at + match[0].length;
      const left = Math.max(at - 50, start);
      const right = text.slice(end, end + 81).split(/[\r\n]/, 1)[0];
      hits.push({
        path,
        line,
        column: at - start + 1,
        length: match[0].length,
        fragment: {
          before: (left === start ? "" : "…") + text.slice(left, at).replace(/^[\uDC00-\uDFFF]/, ""),
          match: match[0],
          after: right.length > 80 ? right.slice(0, 80).replace(/[\uD800-\uDBFF]$/, "") + "…" : right,
        },
      });
    }
  }
  return { hits, more: false };
}
