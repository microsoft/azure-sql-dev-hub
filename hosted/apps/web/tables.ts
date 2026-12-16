import type { AppModel } from "../../packages/contracts/index.ts";
import { fieldKinds } from "../../packages/compiler/model.ts";

export const tables = { tasks: "Tasks", projects: "Projects", members: "Members" };
const taskFields = [
  ["title", "nvarchar(120)", "No", "Card and form"],
  ["status", "varchar(8)", "No", "Board column"],
  ["priority", "varchar(8)", "No", "Card and form"],
  ["projectId", "int → Projects", "No", "Project filter"],
  ["memberId", "int → Members", "Yes", "Card and form"],
  ["dueDate", "date", "Yes", "Card and form"],
  ["version", "int", "No", "Concurrency check"],
];

export function tableColumns(table: keyof typeof tables, model: AppModel) {
  return [
    ["id", "int · key", "No", "Internal"],
    ...(table === "tasks"
      ? [
          ...taskFields,
          ...model.fields.map((f) => [
            f.id,
            fieldKinds[f.kind].sql,
            "Yes",
            f.card ? "Card and form" : "Form",
          ]),
        ]
      : [["name", "nvarchar(80)", "No", "Board and filters"]]),
  ];
}
