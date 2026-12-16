import {
  command,
  decimalText,
  emptyTask,
  validTask,
  validField,
  type Board,
  type Command,
  type Field,
  type Receipt,
  type Task,
  type Value,
} from "../../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import { sample, fixture } from "../../templates/task-board/react-dab/dab/ui/src/data/fixture.ts";
import { deployed } from "../../templates/task-board/react-dab/dab/ui/src/data/runtime.ts";

export const scenarios = {
  once: "Send once",
  replay: "Retry the same request",
  stale: "Edit from an older version",
  reuse: "Reuse the ID with a changed request",
  invalid: "Omit the required title",
} as const;

export type Action = Command["action"];
export type Scenario = keyof typeof scenarios;
export type Input = Record<string, string>;
export type Step = { label: string; input: Command };
export type Plan = { steps: Step[]; target: number };
export type Turn = Step & { receipt: Receipt; row?: Task };
export type Trial = { before?: Task; turns: Turn[] };
type Schema = readonly Field[];

export function startingRow(schema: Schema, board: Board, id: number): Task {
  if (!id) return { ...emptyTask(board.projects[0].id, schema), title: "Review the launch plan" };
  const row = board.tasks.find((t) => t.id === id);
  if (!row) throw Error("Select a sample task.");
  return { ...emptyTask(row.projectId, schema), ...row };
}

export function startEditing(row: Task): Input {
  const values = Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, value === null ? "" : String(value)]),
  );
  if (row.id) values.status = row.status === "todo" ? "doing" : row.status === "doing" ? "done" : "todo";
  return values;
}

export function fieldValue(kind: Field["kind"], text: string): Value | undefined {
  if (text === "") return null;
  if (kind === "decimal") return decimalText(text);
  let value: Value = text;
  if (kind === "integer") {
    if (!/^-?\d{1,10}$/.test(text)) return undefined;
    value = Number(text);
  }
  if (kind === "boolean") {
    if (text !== "true" && text !== "false") return undefined;
    value = text === "true";
  }
  return validField(kind, value) ? value : undefined;
}

export function prepare(
  board: Board,
  schema: Schema,
  original: Task,
  values: Input,
  action: Action,
  scenario: Scenario,
): Plan | undefined {
  const remove = action === "delete";
  if (
    (action === "create") !== !original.id ||
    (!original.id && scenario === "stale") ||
    (remove && scenario === "invalid")
  )
    return;
  const task = { ...original };
  if (!remove) {
    for (const { id, kind } of schema) {
      const value = fieldValue(kind, values[id]);
      if (value === undefined) return;
      task[id] = value;
    }
    task.title = scenario === "invalid" ? original.title : values.title.trim();
    task.priority = values.priority as Task["priority"];
    task.status = values.status as Task["status"];
    task.projectId = Number(values.projectId);
    task.memberId = values.memberId === "" ? null : Number(values.memberId);
    task.dueDate = values.dueDate || null;
    if (!validTask(task, board, schema)) return;
  }
  const input = command(task, remove, schema);
  const steps: Step[] = [{ label: "Your request", input }];
  if (scenario === "replay") steps.push({ label: "Identical retry", input: { ...input } });
  if (scenario === "stale")
    steps.unshift({
      label: "Another edit arrives first",
      input: command({ ...original, title: "Changed by another editor" }, false, schema),
    });
  if (scenario === "reuse") {
    const changed: Task = remove
      ? { ...task, version: task.version + 1 }
      : { ...task, priority: task.priority === "high" ? "normal" : "high" };
    steps.push({
      label: "Changed request with the same ID",
      input: { ...command(changed, remove, schema), requestId: input.requestId },
    });
  }
  if (scenario === "invalid") {
    const body = JSON.parse(input.payload);
    delete body.title;
    steps[0] = { label: "Request without a title", input: { ...input, payload: JSON.stringify(body) } };
  }
  return { steps, target: task.id };
}

// Use the shipped client's serializer and decoder against an in-memory
// transport. The only receiver is a fresh sample. Never read the preview
// frame, execute a draft file or dispatch a network request.
export async function runSample(schema: Schema, plan: Plan): Promise<Trial> {
  const local = fixture(sample(), undefined, schema);
  const transport = deployed(async (path, init) => {
    const headers = new Headers(init?.headers);
    if (
      path !== "/api/task-commands" ||
      init?.method !== "POST" ||
      headers.get("Content-Type") !== "application/json" ||
      headers.get("X-Board-Command") !== "1" ||
      typeof init.body !== "string"
    )
      throw Error("Unexpected command");
    const receipt = await local.write(JSON.parse(init.body));
    return Response.json({ value: [receipt] }, { status: 201 });
  });
  let id = plan.target;
  const read = async () => (await local.read()).tasks.find((t) => t.id === id);
  const before = await read();
  const turns: Turn[] = [];
  for (const step of plan.steps) {
    const receipt = await transport.write(step.input);
    if (!id && receipt.id) id = receipt.id;
    turns.push({ ...step, receipt, row: await read() });
  }
  return { before, turns };
}
