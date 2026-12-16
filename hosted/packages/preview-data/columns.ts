import type { AppModel } from "../contracts/index.ts";
import { fieldKinds, type Field } from "../compiler/model.ts";

export const tables = { tasks: "Tasks", projects: "Projects", members: "Members" };
export type Table = keyof typeof tables;
export interface Column {
  id: string;
  label: string;
  kind: Field["kind"];
  sql: string;
  nullable: boolean;
  usage: string;
}

// The data inspector and sample reads describe the same managed projections.
// Dates in the views are ISO strings. Their storage type is still SQL date.
export function columns(table: Table, model: AppModel): Column[] {
  const key: Column = {
    id: "id",
    label: "ID",
    kind: "integer",
    sql: "int · key",
    nullable: false,
    usage: table === "tasks" ? "Task number" : "Reference key",
  };
  if (table !== "tasks")
    return [
      key,
      {
        id: "name",
        label: "Name",
        kind: "shortText",
        sql: "nvarchar(80)",
        nullable: false,
        usage: "Board and filters",
      },
    ];
  const placement = (shown: boolean) => (shown ? "Card and form" : "Form");
  return [
    key,
    {
      id: "title",
      label: "Title",
      kind: "shortText",
      sql: "nvarchar(120)",
      nullable: false,
      usage: "Card and form",
    },
    {
      id: "status",
      label: "Status",
      kind: "shortText",
      sql: "varchar(8)",
      nullable: false,
      usage: "Board and form",
    },
    {
      id: "priority",
      label: "Priority",
      kind: "shortText",
      sql: "varchar(8)",
      nullable: false,
      usage: "Card and form",
    },
    {
      id: "projectId",
      label: "Project",
      kind: "integer",
      sql: "int → Projects",
      nullable: false,
      usage: "Filter and form",
    },
    {
      id: "memberId",
      label: "Assigned to",
      kind: "integer",
      sql: "int → Members",
      nullable: true,
      usage: placement(model.showMember),
    },
    {
      id: "dueDate",
      label: "Due date",
      kind: "date",
      sql: "date",
      nullable: true,
      usage: placement(model.showDue),
    },
    {
      id: "version",
      label: "Version",
      kind: "integer",
      sql: "int",
      nullable: false,
      usage: "Concurrency check",
    },
    ...model.fields.map(({ id, label, kind, card }) => ({
      id,
      label,
      kind,
      sql: fieldKinds[kind].sql,
      nullable: true,
      usage: placement(card),
    })),
  ];
}
