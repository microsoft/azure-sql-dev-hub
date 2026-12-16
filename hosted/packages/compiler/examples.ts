import type { Files } from "../contracts/index.ts";
import type { Example } from "../agent-handoff/examples.ts";
import { apply, compile, getModel, modelPath, uiRoot } from "./model.ts";
import { loanLogic, loanView, loanCss, loanTests } from "./loan-source.ts";

const screen = uiRoot + "screens/Board.tsx";
const theme = uiRoot + "theme.css";

function insert(source: string, changes: [string, string][]) {
  for (const [before, after] of changes) {
    const start = source.indexOf(before);
    if (start === -1 || source.indexOf(before, start + 1) !== -1) {
      throw new Error("The board has changed. Review the source or start a separate draft.");
    }
    source = source.slice(0, start) + after + source.slice(start + before.length);
  }
  return source;
}

function dueSoonBoard(source: string) {
  return (
    'import { dueSoon } from "../components/dueSoon.ts";\n' +
    insert(source, [
      ['list: "List",', 'list: "List", soon: "Due soon",'],
      [
        "const tasks = filterTasks(board.tasks, filters, today);",
        'const filtered = filterTasks(board.tasks, filters, today);\n  const tasks = view === "soon" ? dueSoon(filtered, today) : filtered;',
      ],
      [
        'const inBoard = view === "board" || view === "list";',
        'const inBoard = view === "board" || view === "list" || view === "soon";',
      ],
      [
        '{view === "list" && (',
        '{view === "soon" && <p className="notice">Unfinished tasks from {today} through the next six days. <button className="link" onClick={() => changeView("board")}>Back to board</button></p>}\n        {(view === "list" || view === "soon") && (',
      ],
    ])
  );
}

function loanBoard(source: string) {
  return (
    'import { LoanDesk, LoanEditor } from "../components/LoanDesk.tsx";\n' +
    insert(source, [
      ['members: "People",', 'loans: "Loans", members: "People",'],
      [
        "const [editing, setEditing]",
        "const [loan, setLoan] = useState<Task>();\n  const [editing, setEditing]",
      ],
      ["setEditing(undefined);", "setLoan(undefined);\n    setEditing(undefined);"],
      ['if (input.action !== "delete") {', 'if (!loan && input.action !== "delete") {'],
      [
        'await refresh(input.action === "delete" ? "Task deleted." : "Task saved.");',
        `await refresh(
        loan ? (loan.id ? "Equipment returned." : "Loan recorded.") :
          input.action === "delete" ? "Task deleted." : "Task saved.",
      );`,
      ],
      [
        '{view === "members" && (',
        `{view === "loans" && (
          <LoanDesk
            board={board}
            today={today}
            busy={busy}
            project={filters.projectId}
            open={setLoan}
            edit={setEditing}
          />
        )}
        {view === "members" && (`,
      ],
      [
        "{editing && (",
        `{loan && (
        <LoanEditor
          initial={loan}
          board={board}
          close={close}
          save={(task) => submit(command(task))}
          busy={busy}
          error={error}
          retry={pending ? () => submit(pending) : null}
        />
      )}
      {editing && (`,
      ],
    ])
  );
}

// Use the same edits for the anonymous review and the simulated PR. Only the
// reviewed local path emits SQL. A PR must first pass the normal model gate.
export function exampleEdits(files: Files, kind: Example): Files {
  const next = { ...files };
  const names = new Set(Object.keys(files).map((path) => path.toLowerCase()));
  function add(path: string, source: string) {
    if (names.has(path.toLowerCase())) throw new Error("An example file already exists.");
    next[path] = source;
  }
  if (kind !== "soon") {
    const field =
      kind === "loans" ? { id: "equipment", label: "Equipment" } : { id: "reference", label: "Reference" };
    const model = apply(getModel(files), {
      op: "addField",
      field: { ...field, kind: "shortText", card: kind === "reference" },
    });
    next[modelPath] = JSON.stringify(model, null, 2) + "\n";
  }
  if (kind === "reference") add("tests/agent-reference.test.ts", referenceTest);
  if (kind === "soon") {
    add(uiRoot + "components/dueSoon.ts", filterSource);
    add("tests/agent-due-soon.test.ts", filterTest);
    next[screen] = dueSoonBoard(files[screen]);
  }
  if (kind === "loans") {
    add(uiRoot + "components/loans.ts", loanLogic);
    add(uiRoot + "components/LoanDesk.tsx", loanView);
    add("tests/agent-loans.test.ts", loanTests);
    next[screen] = loanBoard(files[screen]);
    next[theme] = files[theme] + "\n" + loanCss;
  }
  return next;
}

export function localExample(base: Files, files: Files, kind: Example) {
  if (kind !== "reference" && files[screen] !== base[screen]) {
    const other = kind === "loans" ? dueSoonBoard : loanBoard;
    if (files[screen] !== other(base[screen])) {
      throw new Error("This example needs the original board or the other supported view.");
    }
  }
  const edits = exampleEdits(files, kind);
  return kind === "soon" ? edits : compile(edits, getModel(edits));
}

const filterSource = `import type { Task } from "../data/board.ts";

export function dueSoon(tasks: Task[], today: string) {
  const end = new Date(today + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 6);
  const until = end.toISOString().slice(0, 10);
  return tasks
    .filter((task) => task.status !== "done" && task.dueDate &&
      task.dueDate >= today && task.dueDate <= until)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.id - b.id);
}
`;
const filterTest = `import { test } from "node:test";
import assert from "node:assert/strict";
import { dueSoon } from "../dab/ui/src/components/dueSoon.ts";
import { sample } from "../dab/ui/src/data/fixture.ts";
import { filterTasks } from "../dab/ui/src/data/board.ts";

test("due soon includes both boundaries, preserves filters and leaves the data intact", () => {
  const { tasks } = sample().board;
  const before = structuredClone(tasks);
  const day = "2027-03-15";
  const project = filterTasks(tasks, { projectId: 1 }, day);
  assert.deepEqual(dueSoon(project, day).map(t => t.id), [1, 2, 4]);
  const member = filterTasks(tasks, { projectId: 1, memberId: tasks[0].memberId! }, day);
  assert.ok(dueSoon(member, day).every(task => task.memberId === tasks[0].memberId));
  assert.deepEqual(tasks, before);
});
`;

const referenceTest = `import { test } from "node:test";
import assert from "node:assert/strict";
import { command } from "../dab/ui/src/data/board.ts";
import { fixture } from "../dab/ui/src/data/fixture.ts";

test("existing tasks accept an optional reference up to 80 characters and allow clearing it", async () => {
  const api = fixture();
  const first = (await api.read()).tasks[0];
  assert.equal(first.reference, null);
  const limit = "R".repeat(80);
  const save = command({ ...first, reference: limit });
  const receipt = await api.write(save);
  assert.equal(receipt.code, "applied");
  assert.deepEqual(await api.write(save), receipt);
  const updated = (await api.read()).tasks.find((task) => task.id === first.id)!;
  assert.equal(updated.reference, limit);
  assert.equal((await api.write(command({ ...updated, reference: limit + "x" }))).code, "invalid_request");
  assert.equal((await api.write(command({ ...updated, reference: null }))).code, "applied");
  assert.equal((await api.read()).tasks.find((task) => task.id === first.id)?.reference, null);
});
`;
