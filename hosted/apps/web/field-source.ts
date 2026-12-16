import type { AppModel, Files } from "../../packages/contracts/index.ts";
import { cardPath, uiRoot } from "../../packages/compiler/model.ts";
import { endpoints } from "../../packages/preview-data/index.ts";
import { tableColumns, tables, type Table } from "./tables.ts";
import type { Location } from "./find.ts";

export type FieldLink = {
  label: string;
  path: string;
  location?: Location;
};
export const schema = "db/migrations/0001_init.sql";
const sql = "db/generated/views.sql";
const command = "db/generated/task-command.sql";
const config = "dab/dab-config.json";
const types = uiRoot + "data/board.ts";
const runtime = uiRoot + "data/runtime.ts";
const form = uiRoot + "components/TaskEditor.tsx";
const board = uiRoot + "screens/Board.tsx";

function source(files: Files, label: string, path: string, token: string, after = ""): FieldLink {
  const value = files[path];
  const fallback = { label, path };
  if (!value) return fallback;
  const first = value.indexOf(after);
  if (first < 0) return fallback;
  let start = value.indexOf(token, first + after.length);
  while (
    start >= 0 &&
    ((/^\w/.test(token) && /\w/.test(value[start - 1] ?? "")) ||
      (/\w$/.test(token) && /\w/.test(value[start + token.length] ?? "")))
  )
    start = value.indexOf(token, start + 1);
  if (start < 0) return fallback;
  const head = value.slice(0, start).split(/\r\n?|\n/);
  return {
    ...fallback,
    location: { path, line: head.length, column: head.at(-1)!.length + 1, length: token.length },
  };
}

const uses: Record<string, string> = {
  id: "SQL Server assigns the task number when a task is created. Updates and deletes identify the task by this number.",
  title:
    "The form requires a title with at least one non-space character. SQL stores up to 120 UTF-16 code units.",
  status: "The board groups tasks by status. Valid values are todo, doing and done.",
  priority: "The priority badge and filter use high, normal or low.",
  projectId: "Every task belongs to one project. The project selector uses its name.",
  memberId: "A task can have one assigned member or no member. An empty value means unassigned.",
  dueDate: "The API returns calendar dates in YYYY-MM-DD form without a time zone. An empty date is allowed.",
  version:
    "An update or delete must match the saved version. The write procedure advances the version after an update.",
};
export function columnQuery(model: AppModel, table: Table, key: string) {
  if (!tableColumns(table, model).some(([name]) => name === key)) return;
  return "/api/" + table + "?$select=" + (key === "id" ? "id" : "id," + key) + "&$first=3";
}

// Trace the starter contract using this draft's paths and text. Handwritten
// components may have changed. Never claim a code location without a match.
export function describeColumn(files: Files, model: AppModel, table: Table, key: string) {
  const row = tableColumns(table, model).find(([name]) => name === key);
  if (!row) return;
  const [, type, nullable, shown] = row;
  const task = table === "tasks";
  const extra = task ? model.fields.find((f) => f.id === key) : undefined;
  const label = extra?.label ?? key;
  const entity = tables[table];
  const view = endpoints[table][1];
  const query = columnQuery(model, table, key)!;
  const info = extra
    ? "The model keeps the label separate from the SQL column. Old rows start empty. Sending null clears a value. An update that omits this new field preserves it."
    : task
      ? uses[key]
      : key === "id"
        ? "Tasks refer to this key through " + (table === "members" ? "memberId" : "projectId") + "."
        : "The board reads this name for display and filtering. Changes to this table require a separate database workflow.";
  const column = extra ? "[" + key + "]" : key;
  const file = extra
    ? "db/migrations/" + String(model.fields.indexOf(extra) + 2).padStart(4, "0") + "_" + key + ".sql"
    : schema;
  const migration = Object.hasOwn(files, file) ? file : undefined;
  const storage = migration
    ? source(
        files,
        extra ? "Add column" : "Create table",
        migration,
        column,
        extra ? "ADD " : "CREATE TABLE dbo." + entity + " (",
      )
    : undefined;
  const projection = source(files, "View column", sql, column, "CREATE OR ALTER VIEW " + view + " AS");
  const reads = [
    source(files, "Read in the client", runtime, "/api/" + table),
    source(files, "REST entity", config, view),
    projection,
  ];
  const writes = task
    ? [
        source(files, "Save in the client", runtime, "/api/task-commands"),
        source(files, "Command entity", config, "app.task_command"),
        source(files, "Procedure input", command, "'$." + key + "'"),
      ]
    : [];
  const client: FieldLink[] = [];
  if (extra) {
    client.push(
      source(
        files,
        "Generated type",
        uiRoot + "generated/model.ts",
        key + ":",
        "export interface ExtraFields",
      ),
    );
    client.push(source(files, "Edit form", form, "task[f.id]"));
    if (extra.card) client.push(source(files, "Task card", cardPath, "task[field.id]"));
  } else if (task) {
    client.push(source(files, "Task type", types, key + ":", "export interface Task extends ExtraFields"));
    if (key !== "version") client.push(source(files, "Edit form", form, "task." + key));
    if (
      ["id", "title", "priority"].includes(key) ||
      (key === "memberId" && model.showMember) ||
      (key === "dueDate" && model.showDue)
    )
      client.push(source(files, "Task card", cardPath, "task." + key));
  } else {
    client.push(source(files, "Reference type", types, key + ":", "export type Entry"));
    client.push(source(files, "Board filter", board, (table === "members" ? "m." : "p.") + key));
  }
  return {
    table,
    entity,
    key,
    extra,
    label,
    view,
    query,
    nullable: nullable === "Yes",
    type,
    shown,
    info,
    client,
    projection,
    reads,
    writes,
    storage,
  };
}
