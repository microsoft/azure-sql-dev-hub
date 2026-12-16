import {
  command,
  emptyTask,
  filterTasks,
  type Field,
  type Task,
} from "../../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import { fixture } from "../../templates/task-board/react-dab/dab/ui/src/data/fixture.ts";

export const checkLabels = [
  "Combine project, member and overdue filters",
  "Match % and _ as text",
  "Create once across a retry",
  "Reject a stale update",
  "Keep and clear optional fields",
] as const;
const examples = {
  shortText: "Café 🌿",
  date: "2028-02-29",
  integer: 0,
  decimal: "-9999999999999999.99",
  boolean: false,
};

// Run separately from the editable preview. Validate the actual field list
// with synthetic values, including zero and false, then simulate an older UI.
export async function runProjectChecks(schema: readonly Field[]) {
  const api = fixture(undefined, undefined, schema);
  const data = await api.read();
  const combined = filterTasks(data.tasks, { projectId: 1, memberId: 3, overdue: true }, "2027-03-15");
  const matches = (text: string, id: number) => {
    const rows = filterTasks(data.tasks, { search: text });
    return rows.length === 1 && rows[0].id === id;
  };
  const extra = Object.fromEntries(schema.map((f) => [f.id, examples[f.kind]]));
  const values: Task = {
    ...emptyTask(1, schema),
    title: "Check task",
    dueDate: "2028-02-29",
    memberId: 1,
    ...extra,
  };
  const create = command(values, false, schema);
  const receipt = await api.write(create);
  const repeat = await api.write(create);
  const after = await api.read();
  const row = after.tasks.find((t) => t.id === receipt.id);
  const created =
    receipt.code === "applied" &&
    receipt.version === 1 &&
    repeat.code === receipt.code &&
    repeat.id === receipt.id &&
    repeat.version === receipt.version &&
    after.tasks.length === data.tasks.length + 1 &&
    row?.version === 1;
  const results = [
    combined.length === 1 && combined[0].id === 8,
    matches("%", 13) && matches("_", 19),
    created,
  ];
  if (!row) return [...results, false, false];
  const update = command({ ...row, title: "Saved with an older UI" });
  const older = JSON.parse(update.payload);
  for (const field of schema) delete older[field.id];
  const saved = await api.write({ ...update, payload: JSON.stringify(older) });
  const stale = await api.write(command({ ...row, title: "Outdated task" }));
  const current = async () => (await api.read()).tasks.find((t) => t.id === row.id);
  const kept = await current();
  const conflict =
    saved.code === "applied" &&
    stale.code === "version_conflict" &&
    kept?.version === 2 &&
    kept.title === older.title;
  if (!kept) return [...results, conflict, false];
  const blank = emptyTask(1, schema);
  const cleared = await api.write(
    command({ ...blank, title: kept.title, id: kept.id, version: kept.version }),
  );
  const final = await current();
  const optional = ["memberId", "dueDate", ...schema.map((f) => f.id)];
  const preserved =
    cleared.code === "applied" &&
    final?.version === 3 &&
    optional.every((key) => row[key] === values[key] && kept[key] === values[key] && final[key] === null);
  return [...results, conflict, preserved];
}
