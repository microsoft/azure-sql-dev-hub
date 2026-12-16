import type { Files, AppModel } from "../contracts/index.ts";
import { decimalText } from "../../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import { columns, type Column, type Table } from "./columns.ts";

export type Value = string | number | boolean | null;
export type Row = Record<string, Value>;
export type ReadPlan = {
  fields?: string[];
  filter?: { key: string; value: Value };
  sort?: { key: string; desc: boolean };
  first?: number;
};
export interface PageInfo {
  number: number;
  pages: number;
  from: number;
  to: number;
  total: number;
  nullableSort: boolean;
}
export const queryLimit = 512;
const accepted = new Set(["$first", "$filter", "$orderby", "$select"]);

function literal(raw: string, column: Column): Value | undefined {
  if (raw === "null") return null;
  switch (column.kind) {
    case "integer": {
      if (!/^-?\d+$/.test(raw)) return;
      const num = Number(raw);
      return Number.isSafeInteger(num) ? num : undefined;
    }
    case "decimal": {
      const amount = decimalText(raw.slice(1, -1));
      return amount !== undefined && raw === "'" + amount + "'" ? amount : undefined;
    }
    case "boolean":
      return raw === "true" ? true : raw === "false" ? false : undefined;
    case "date":
    case "shortText":
      if (/^'(?:[^']|'')*'$/.test(raw)) return raw.slice(1, -1).replaceAll("''", "'");
  }
}

// Deliberately small local language. No evaluation, SQL or HTTP fallback.
export function parseRead(model: AppModel, table: Table, query: string): ReadPlan | { error: string } {
  const path = "/api/" + table;
  if (query.startsWith(path + "??") || (query !== path && !query.startsWith(path + "?")))
    return { error: "Use " + path + " or select another endpoint." };
  if (query.length > queryLimit || /[\u0000-\u001f\u007f#\\]/.test(query))
    return { error: "Use a short path and query without a fragment or control characters." };
  const params = new URLSearchParams(query.slice(path.length + 1));
  for (const [key, value] of params) {
    if (!accepted.has(key) || params.getAll(key).length !== 1)
      return { error: "Use $filter, $orderby, $select and $first at most once each." };
    if (/[\u0000-\u001f\u007f\ufffd]/.test(value))
      return { error: "Use a single line of valid text for each option." };
  }
  const schema = columns(table, model);
  const find = (name: string) => schema.find((c) => c.id === name);
  const plan: ReadPlan = {};
  const filter = params.get("$filter");
  if (filter !== null) {
    const match = /^(\w+) +eq +(.+)$/.exec(filter.trim());
    const column = match && find(match[1]);
    if (!match || !column)
      return { error: "Use one equality filter on a listed field. For example, id eq 1." };
    const value = literal(match[2], column);
    if (value === undefined && column.kind === "decimal")
      return { error: "Use single quotes and two decimal places, such as '12.50', or null." };
    if (value === undefined)
      return {
        error:
          column.kind === "integer"
            ? "Use an unquoted whole number or null."
            : column.kind === "boolean"
              ? "Use true, false or null without quotes."
              : "Use single quotes for text and dates. Double any apostrophe or use null without quotes.",
      };
    plan.filter = { key: column.id, value };
  }
  const sort = params.get("$orderby");
  if (sort !== null) {
    const order = /^(\w+)(?: +(asc|desc))?$/.exec(sort.trim());
    if (!order || !find(order[1])) return { error: "Order by one listed field. Optionally add asc or desc." };
    if (find(order[1])?.kind === "decimal")
      return { error: "Decimal amounts travel as text. Choose another field for ordering." };
    plan.sort = { key: order[1], desc: order[2] === "desc" };
  }
  const select = params.get("$select");
  if (select !== null) {
    const keys = select.split(",").map((k) => k.trim());
    if (keys.some((k) => !find(k))) return { error: "Choose listed field names separated by commas." };
    plan.fields = [...new Set(keys)];
  }
  const first = params.get("$first")?.trim();
  if (first !== undefined) {
    if (!/^\d+$/.test(first) || Number(first) < 1 || Number(first) > 100)
      return { error: "Use a whole number from 1 to 100 for $first in this sample." };
    plan.first = Number(first);
  }
  return plan;
}

export function formatRead(table: Table, plan: ReadPlan) {
  const params: string[] = [];
  const { fields, filter, sort, first } = plan;
  if (filter) {
    const raw =
      typeof filter.value === "string"
        ? "'" + filter.value.replaceAll("'", "''") + "'"
        : String(filter.value);
    const safe = encodeURIComponent(raw.toWellFormed()).replaceAll("%20", " ");
    params.push("$filter=" + filter.key + " eq " + safe);
  }
  if (sort) params.push("$orderby=" + sort.key + (sort.desc ? " desc" : " asc"));
  if (fields) params.push("$select=" + fields.join(","));
  if (first !== undefined) params.push("$first=" + first);
  return "/api/" + table + (params.length ? "?" + params.join("&") : "");
}

export function samples(files: Files, model: AppModel, table: Table): Row[] {
  const rows: Row[] = JSON.parse(files["dab/ui/src/data/seed.json"])[table];
  if (table !== "tasks") return rows;
  const extra = Object.fromEntries(model.fields.map((field) => [field.id, null]));
  return rows.map((row) => ({ ...row, ...extra }));
}
// Match the starter's ASCII values in the test database's case-insensitive
// collation. This isn't a general implementation of SQL collation rules.
function compare(left: Value, right: Value) {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  if (typeof left === "string" && typeof right === "string") {
    return left.replace(/ +$/, "").localeCompare(right.replace(/ +$/, ""), "en", { sensitivity: "accent" });
  }
  return Number(left) - Number(right);
}

export function readPage(files: Files, model: AppModel, table: Table, plan: ReadPlan, page = 1) {
  const schema = columns(table, model);
  const { sort, filter, first = 100 } = plan;
  let rows = samples(files, model, table);
  if (filter) rows = rows.filter((row) => compare(row[filter.key], filter.value) === 0);
  if (sort)
    rows.sort(
      (a, b) => compare(a[sort.key], b[sort.key]) * (sort.desc ? -1 : 1) || Number(a.id) - Number(b.id),
    );
  const pages = Math.max(1, Math.ceil(rows.length / first));
  const number = Number.isSafeInteger(page) ? Math.max(1, Math.min(pages, page)) : 1;
  const start = (number - 1) * first;
  const selected = plan.fields ?? schema.map((column) => column.id);
  const value = rows
    .slice(start, start + first)
    .map((row) => Object.fromEntries(selected.map((key) => [key, row[key]])));
  const info: PageInfo = {
    number,
    pages,
    total: rows.length,
    from: rows.length ? start + 1 : 0,
    to: start + value.length,
    nullableSort: !!sort && !!schema.find((c) => c.id === sort.key)?.nullable,
  };
  return { value, info };
}
