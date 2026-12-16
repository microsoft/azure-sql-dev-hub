// Source included only when the owner adds the Loans example. It runs with
// the exported application's existing dependencies in the isolated preview.

export const loanLogic = String.raw`import { emptyTask, filterTasks, overdue, validDate, type Task } from "../data/board.ts";

export function loansByStatus(tasks: Task[], today: string) {
  const items = filterTasks(tasks, {}, today).filter((task) => task.equipment?.trim());
  return {
    overdue: items.filter((task) => overdue(task, today)),
    current: items.filter((task) => task.status !== "done" && !overdue(task, today)),
    returned: items.filter((task) => task.status === "done"),
  };
}

export function checkout(projectId: number, name: string, borrower: number, due: string): Task | undefined {
  const equipment = name.trim();
  if (!equipment || equipment.length > 80 || !borrower || !validDate(due)) return;
  return {
    ...emptyTask(projectId),
    title: "Loan · " + equipment,
    equipment,
    status: "doing",
    memberId: borrower,
    dueDate: due,
  };
}

export function returned(task: Task): Task {
  return { ...task, status: "done" };
}
`;

export const loanView = String.raw`import { useLayoutEffect, useRef, useState } from "react";
import { emptyTask, type Board, type Task } from "../data/board.ts";
import { useSample } from "../env.ts";
import { checkout, loansByStatus, returned } from "./loans.ts";

function borrower(board: Board, task: Task) {
  return board.members.find((m) => m.id === task.memberId)?.name || "Borrower missing";
}

type Desk = {
  board: Board;
  today: string;
  busy: boolean;
  project?: number;
  open: (task: Task) => void;
  edit: (task: Task) => void;
};

export function LoanDesk({ board, today, busy, project, open, edit }: Desk) {
  const { overdue, current, returned } = loansByStatus(board.tasks, today);
  const ready = board.members.length > 0 && board.projects.length > 0;
  function group(label: string, tasks: Task[]) {
    return (
      <section className="loan-group" key={label}>
        <h3 className={tasks === overdue ? "late" : ""}>
          {label} · {tasks.length}
        </h3>
        {tasks.map((task) => (
          <article className="loan-row" key={task.id}>
            <div>
              <strong>{task.equipment}</strong>
              <p>
                {borrower(board, task)} · {board.projects.find((p) => p.id === task.projectId)?.name}
              </p>
            </div>
            <span className={tasks === overdue ? "late" : ""}>
              {task.dueDate ? "Due " + task.dueDate : "Due date missing"}
            </span>
            <button
              className="link"
              disabled={busy}
              aria-label={"Edit task for " + task.equipment}
              onClick={() => edit(task)}
            >
              Edit task
            </button>
            {task.status !== "done" && (
              <button disabled={busy} aria-label={"Return " + task.equipment} onClick={() => open(task)}>
                Return
              </button>
            )}
          </article>
        ))}
      </section>
    );
  }
  return (
    <div className="loan-desk">
      <div className="row">
        <strong>All projects · {overdue.length + current.length} checked out</strong>
        <button
          className="primary"
          disabled={busy || !ready}
          onClick={() => open(emptyTask(project || board.projects[0].id))}
        >
          Check out
        </button>
      </div>
      <p>A task with equipment is a loan. Done means returned. This board cannot prevent double booking.</p>
      {!ready && <p className="warning">Add a project and borrower before checking out equipment.</p>}
      {overdue.length > 0 && group("Overdue", overdue)}
      {current.length > 0 && group("Checked out", current)}
      {overdue.length + current.length === 0 && (
        <p className="notice">No equipment is out. Choose Check out to record a loan.</p>
      )}
      {returned.length > 0 && group("Returned", returned)}
    </div>
  );
}

type EditorProps = {
  initial: Task;
  board: Board;
  busy: boolean;
  close: () => void;
  save: (task: Task) => Promise<void>;
  retry: (() => void) | null;
  error: string;
};

export function LoanEditor({ board, initial, busy, close, save, retry, error }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [item, setItem] = useState("");
  const [project, setProject] = useState(initial.projectId);
  const [member, setMember] = useState(0);
  const [date, setDate] = useState("");
  const returning = initial.id !== 0;
  const next = returning ? returned(initial) : checkout(project, item, member, date);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="loan-heading"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && !retry && next) void save(next);
        }}
      >
        <h2 id="loan-heading">{returning ? "Return equipment?" : "Check out equipment"}</h2>
        {returning ? (
          <p className="notice loan-summary">
            Mark the loan for <strong>{initial.equipment}</strong> held by {borrower(board, initial)} as Done?
          </p>
        ) : (
          <fieldset disabled={busy || !!retry}>
            <label className="wide">
              Equipment
              <input
                required
                maxLength={80}
                value={item}
                onChange={(e) => setItem(e.target.value)}
                autoFocus
              />
            </label>
            <label className="wide">
              Project
              <select value={project} onChange={(e) => setProject(Number(e.target.value))}>
                {board.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Borrower
              <select required value={member || ""} onChange={(e) => setMember(Number(e.target.value))}>
                <option value="">Select a member</option>
                {board.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Due date
              <input
                required
                type="date"
                max="9999-12-31"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            {useSample && (
              <button
                className="wide link"
                type="button"
                onClick={() => {
                  setItem("Tripod kit");
                  setMember(board.members[0].id);
                  setDate("2027-03-14");
                }}
              >
                Fill sample loan
              </button>
            )}
          </fieldset>
        )}
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
        <div className="row actions">
          <button disabled={busy} type="button" onClick={close}>
            Cancel
          </button>
          {retry ? (
            <button className="primary" disabled={busy} type="button" onClick={retry}>
              Retry
            </button>
          ) : (
            <button className="primary" type="submit" disabled={busy || !next}>
              {returning ? "Mark returned" : "Save loan"}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
`;

export const loanCss = String.raw`header nav {
  flex-wrap: wrap;
  row-gap: 0;
}
.loan-desk,
.loan-group {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr);
}
.loan-desk > p,
.loan-row p {
  color: var(--sub);
}
.loan-desk > .row,
.loan-row {
  flex-wrap: wrap;
}
.loan-group {
  margin-top: 8px;
}
.loan-summary,
.loan-row {
  overflow-wrap: anywhere;
}
.loan-row {
  display: flex;
  align-items: center;
  gap: 8px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 16px;
  background: var(--paper);
}
.loan-row > div {
  flex: 1 1 175px;
  min-width: 0;
}
.loan-row .late {
  font-weight: 600;
}
@media (max-width: 520px) {
  .loan-row > div {
    flex-basis: 100%;
  }
  .loan-row > span {
    margin-right: auto;
  }
}
`;

export const loanTests = String.raw`import { test } from "node:test";
import assert from "node:assert/strict";
import { checkout, loansByStatus, returned } from "../dab/ui/src/components/loans.ts";
import { command, emptyTask } from "../dab/ui/src/data/board.ts";
import { fixture } from "../dab/ui/src/data/fixture.ts";

const day = "2027-03-15";
test("equipment identifies a loan, including an incomplete entry from the task form", () => {
  const normal = { ...emptyTask(1), title: "Loan · Title alone", dueDate: "2027-03-12" };
  const incomplete = { ...normal, equipment: "Projector", dueDate: null };
  const today = checkout(1, "Camera", 1, day)!;
  const late = checkout(1, "Tripod", 1, "2027-03-14")!;
  const done = returned(late);
  const data = [normal, incomplete, today, late, done];
  const copy = structuredClone(data);
  assert.deepEqual(loansByStatus(data, day), {
    overdue: [late],
    current: [today, incomplete],
    returned: [done],
  });
  assert.deepEqual(data, copy);
  assert.equal(checkout(1, " ", 1, day), undefined);
  assert.equal(checkout(1, "a".repeat(81), 1, day), undefined);
  assert.equal(checkout(1, "Lens", 0, day), undefined);
  assert.equal(checkout(1, "Lens", 1, "2027-02-29"), undefined);
});

test("checkout and return each apply once and stale edits fail", async () => {
  const client = fixture();
  const before = (await client.read()).tasks;
  assert.deepEqual(loansByStatus(before, day).current, []);
  const checkoutCommand = command(checkout(1, "  Camera  ", 1, day)!);
  const receipt = await client.write(checkoutCommand);
  assert.equal(receipt.code, "applied");
  assert.deepEqual(await client.write(checkoutCommand), receipt);
  const { current } = loansByStatus((await client.read()).tasks, day);
  assert.equal(current.length, 1);
  const task = current[0];
  assert.equal(task.equipment, "Camera");
  const finish = command(returned(task));
  const saved = await client.write(finish);
  assert.equal(saved.code, "applied");
  assert.deepEqual(await client.write(finish), saved);
  assert.equal((await client.write(command(task))).code, "version_conflict");
  const after = (await client.read()).tasks;
  assert.deepEqual(
    after.filter((row) => row.id !== receipt.id),
    before,
  );
  const complete = loansByStatus(after, "2027-03-20");
  assert.equal(complete.overdue.length, 0);
  assert.deepEqual(complete.returned, [{ ...task, status: "done", version: task.version + 1 }]);
});
`;
