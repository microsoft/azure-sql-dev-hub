import { parse } from "../contracts/index.ts";
import type { AppModel, Files, ModelOp } from "../contracts/index.ts";
import { buildCommand, buildViews } from "./sql.ts";

export type Field = AppModel["fields"][number];
export const fieldKinds = {
  shortText: { sql: "nvarchar(80)", label: "Text (80 characters)", ts: "string" },
  date: { sql: "date", label: "Date", ts: "string" },
  integer: { sql: "int", label: "Whole number", ts: "number" },
  decimal: { sql: "decimal(18,2)", label: "Decimal (2 places)", ts: "string" },
  boolean: { sql: "bit", label: "Yes or no", ts: "boolean" },
};

const reserved = new Set([
  "id",
  "title",
  "status",
  "memberid",
  "projectid",
  "priority",
  "duedate",
  "version",
  "requestid",
  "action",
  "payload",
  "tenantid",
  "actorid",
  "member",
  "project",
  "due",
  "constructor",
  "prototype",
  "then",
  "tostring",
  "valueof",
  "hasownproperty",
  "tojson",
]);

export function suggestId(label: string) {
  const words =
    label
      .normalize("NFKD")
      .replace(/\p{Mark}/gu, "")
      .match(/[A-Za-z0-9]+/g) || [];
  return words
    .map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w[0].toLowerCase() + w.slice(1)))
    .join("")
    .slice(0, 60);
}

function clean(label: string) {
  if (!label.isWellFormed() || !label.trim() || /[\p{Cc}\p{Cf}]/u.test(label))
    throw new Error("Use a visible label without control characters.");
  return label.trim().normalize("NFC");
}

// Display labels never participate in SQL generation. Physical IDs may only be
// appended. Changing a label or visibility must preserve all deployed columns.
export function validateModel(value: unknown, previous?: AppModel): AppModel {
  const m = parse("AppModel", value);
  const ids = new Set(reserved);
  const labels = new Set(["title", "status", "priority", "member", "project", "due date"]);
  const fields = m.fields.map((field) => {
    const label = clean(field.label);
    const key = field.id.toLowerCase();
    if (ids.has(key) || labels.has(label.toLowerCase()))
      throw new Error("Choose a unique field name and label.");
    ids.add(key);
    labels.add(label.toLowerCase());
    return { ...field, label };
  });
  if (previous?.fields.some((field, i) => field.id !== fields[i]?.id || field.kind !== fields[i]?.kind)) {
    throw new Error("Keep saved columns in order with their original names and types.");
  }
  return { ...m, fields, businessName: clean(m.businessName), cardLabel: clean(m.cardLabel) };
}

export function apply(model: AppModel, op: ModelOp): AppModel {
  parse("ModelOp", op);
  const next = structuredClone(model);
  switch (op.op) {
    case "rename":
      next.businessName = op.value;
      break;
    case "theme":
      next.theme = op.value;
      break;
    case "label":
      next.cardLabel = op.value;
      break;
    case "addField":
      next.fields.push(op.field);
      break;
    case "showField":
      if (op.id === "member") next.showMember = op.visible;
      else if (op.id === "due") next.showDue = op.visible;
      else {
        const field = next.fields.find((f) => f.id === op.id);
        if (!field) throw new Error("Select an existing field.");
        field.card = op.visible;
      }
      break;
  }
  return validateModel(next, model);
}

export const modelPath = "model/app.json";
export const uiRoot = "dab/ui/src/";
export const cardPath = uiRoot + "components/TaskCard.tsx";

export function editable(path: string) {
  if (path === uiRoot + "screens/Verify.tsx") return false;
  return (
    /^tests\/agent-[a-zA-Z0-9-]{1,60}\.test\.ts$/.test(path) ||
    path === modelPath ||
    path === uiRoot + "theme.css" ||
    /^dab\/ui\/src\/(?:components|screens)\/[A-Za-z][a-zA-Z0-9_-]{0,59}\.tsx?$/.test(path)
  );
}

export function getModel(files: Files): AppModel {
  return validateModel(JSON.parse(files[modelPath]));
}

export function generate(model: AppModel): Files {
  const m = validateModel(model);
  const output: Record<string, string> = {};
  output[modelPath] = JSON.stringify(m, null, 2) + "\n";
  const keys = m.fields.map((f) => `  ${f.id}: ${fieldKinds[f.kind].ts} | null;`);
  output[uiRoot + "generated/model.ts"] = `// Generated from model/app.json. Edit the model in the workspace.
export const model = ${JSON.stringify(m, null, 2)} as const;

export interface ExtraFields {
${keys.join("\n")}
}
`;
  m.fields.forEach((f, i) => {
    const index = String(i + 2).padStart(4, "0");
    output[`db/migrations/${index}_${f.id}.sql`] =
      `ALTER TABLE dbo.Tasks ADD [${f.id}] ${fieldKinds[f.kind].sql} NULL;\n`;
  });
  output["db/generated/views.sql"] = buildViews(m.fields);
  output["db/generated/task-command.sql"] = buildCommand(m.fields);
  const quickstart = {
    schema: 1,
    template: { id: "task-board", title: "Team task board", version: "1.0.0", mode: "starter" },
    options: {
      start: "starter",
      database: "local",
      businessName: m.businessName,
      addons: [],
      stack: "typescript",
    },
    tasks: {},
    appUrl: null,
    journey: { setup: "done", build: "done", sent: [], done: [] },
  };
  output[".azuresql/quickstart.json"] = JSON.stringify(quickstart, null, 2) + "\n";
  return output;
}

export function compile(files: Files, proposed: AppModel): Files {
  const preserved = Object.fromEntries(
    Object.entries(files).filter(
      ([k]) => !/^db\/migrations\/\d{4}_/.test(k) || k === "db/migrations/0001_init.sql",
    ),
  );
  return { ...preserved, ...generate(proposed) };
}
