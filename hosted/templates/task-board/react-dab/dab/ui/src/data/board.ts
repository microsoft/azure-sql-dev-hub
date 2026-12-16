import { model, type ExtraFields } from "../generated/model.ts";

export const stages = { todo: "To do", doing: "In progress", done: "Done" } as const;
export const priorities = { high: "High", normal: "Normal", low: "Low" } as const;
export type Stage = keyof typeof stages;
export type Priority = keyof typeof priorities;
export type Field = {
  id: string;
  label: string;
  kind: "shortText" | "date" | "integer" | "boolean";
  card: boolean;
};
export const fields: readonly Field[] = model.fields;
export type Value = string | number | boolean | null;
export type Entry = { id: number; name: string };
export interface Task extends ExtraFields {
  [key: string]: Value;
  id: number;
  title: string;
  status: Stage;
  priority: Priority;
  projectId: number;
  memberId: number | null;
  dueDate: string | null;
  version: number;
}
export interface Board {
  projects: Entry[];
  members: Entry[];
  tasks: Task[];
}
export type Command = { requestId: string; action: "create" | "update" | "delete"; payload: string };
export type Receipt = {
  code: "applied" | "access_denied" | "version_conflict" | "request_id_conflict" | "invalid_request";
  id: number | null;
  version: number | null;
};
export interface Client {
  read: (onWake?: () => void) => Promise<Board>;
  write: (command: Command) => Promise<Receipt>;
}
export type Filters = {
  projectId?: number;
  memberId?: number;
  status?: string;
  priority?: string;
  search?: string;
  overdue?: boolean;
};

export function dateOnly(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function validDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000"))
    return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function displayDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(value + "T00:00:00Z"),
  );
}

export function overdue(task: Task, today: string) {
  return !!task.dueDate && task.dueDate < today && task.status !== "done";
}

export function filterTasks(tasks: Task[], filters: Filters, today = dateOnly()) {
  const query = filters.search?.trim().toLowerCase();
  return tasks
    .filter(
      (task) =>
        (!filters.projectId || task.projectId === filters.projectId) &&
        (!filters.memberId || task.memberId === filters.memberId) &&
        (!filters.status || task.status === filters.status) &&
        (!filters.priority || task.priority === filters.priority) &&
        (!filters.overdue || overdue(task, today)) &&
        (!query || task.title.toLowerCase().includes(query)),
    )
    .sort((a, b) => (a.dueDate || "z").localeCompare(b.dueDate || "z") || a.id - b.id);
}

export function emptyTask(projectId: number, schema: readonly Field[] = fields) {
  return Object.assign(
    {
      id: 0,
      version: 0,
      title: "",
      status: "todo",
      priority: "normal",
      projectId,
      memberId: null,
      dueDate: null,
    },
    Object.fromEntries(schema.map((f) => [f.id, null])),
  ) as Task;
}

export function validField(kind: Field["kind"], value: Value) {
  if (value === null) return true;
  switch (kind) {
    case "shortText":
      return typeof value === "string" && value.length <= 80;
    case "date":
      return validDate(value);
    case "integer":
      return (
        typeof value === "number" && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
      );
    case "boolean":
      return typeof value === "boolean";
  }
}

export function validTask(task: Task, board: Board, schema: readonly Field[] = fields) {
  const known = emptyTask(1, schema);
  return (
    typeof task.title === "string" &&
    task.title.trim().length > 0 &&
    task.title.length <= 120 &&
    typeof task.status === "string" &&
    Object.hasOwn(stages, task.status) &&
    typeof task.priority === "string" &&
    Object.hasOwn(priorities, task.priority) &&
    board.projects.some((p) => p.id === task.projectId) &&
    (task.memberId === null || board.members.some((m) => m.id === task.memberId)) &&
    (task.dueDate === null || validDate(task.dueDate)) &&
    schema.every((f) => validField(f.kind, task[f.id])) &&
    Object.keys(task).every((key) => Object.hasOwn(known, key))
  );
}

export function command(task: Task, remove = false): Command {
  const { id, version, ...values } = task;
  return {
    requestId: crypto.randomUUID(),
    action: remove ? "delete" : id ? "update" : "create",
    payload: JSON.stringify(remove ? { id, version } : id ? task : values),
  };
}
