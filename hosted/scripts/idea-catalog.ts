import { readFileSync, writeFileSync } from "node:fs";

// Package reviewed public descriptions only. Never embed setup commands,
// credentials, executable templates or agent links from the Hub catalog.
interface Item {
  id: string;
  title: string;
  tagline: string;
  stack: { label: string };
  detail: { whatYouGet: string[]; sql: { title: string; text: string }[] };
}
const catalog = JSON.parse(readFileSync("../_data/sqlapp/catalog.json", "utf8")) as { items: Item[] };
export const summaries = catalog.items.map((item) => ({
  id: item.id,
  title: item.title,
  stack: item.stack.label,
  goal: item.tagline,
  examples: item.detail.whatYouGet.slice(0, 4),
  feature: item.detail.sql.map((sql) => sql.title + " · " + sql.text),
}));
if (import.meta.main)
  writeFileSync("packages/ideas/catalog.generated.json", JSON.stringify(summaries, null, 2) + "\n");
