// These files ship only after the owner accepts this UI example. Use the
// board's client, validation, retry behavior, tokens and dialog styles.
export const problemLogic = String.raw`import { emptyTask, validTask, type Board, type Task } from "../data/board.ts";

export const areas = ["Access", "Content", "Navigation"] as const;

export function problemTask(board: Board, projectId: number, area: string,
  summary: string, blocked: boolean): Task | undefined {
  const description = summary.trim();
  if (!description || !areas.some((a) => a === area)) return;
  const task = emptyTask(projectId);
  task.title = "[" + area + "] " + description;
  task.priority = blocked ? "high" : "normal";
  return validTask(task, board) ? task : undefined;
}
`;
export const problemForm = String.raw`import { useLayoutEffect, useRef, useState } from "react";
import type { Board, Task } from "../data/board.ts";
import { areas, problemTask } from "./problem.ts";

interface Props {
  board: Board;
  project?: number;
  busy: boolean;
  error: string;
  close: () => void;
  save: (row: Task) => Promise<void>;
  retry: (() => void) | null;
}

export function ProblemForm({ board, project, busy, error, close, save, retry }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [projectId, setProject] = useState(project ?? board.projects[0]?.id);
  const [area, setArea] = useState<string>(areas[0]);
  const [summary, setSummary] = useState("");
  const [blocked, setBlocked] = useState(false);
  const task = problemTask(board, projectId, area, summary, blocked);
  const length = area.length + 3 + summary.trim().length;
  const tooLong = length > 120;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog aria-labelledby="problem-heading" ref={ref} onCancel={(event) => {
      event.preventDefault();
      if (!busy) close();
    }}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (task && !busy && !retry) void save(task);
      }}>
        <h2 id="problem-heading">Report a problem</h2>
        <p>Use sample details for this task.</p>
        <fieldset disabled={busy || !!retry} style={{ gap: 8, padding: "10px 0 0" }}>
          <label className="wide">
            What went wrong?
            <input required autoFocus value={summary} placeholder="The sign-in link is missing"
              aria-describedby="problem-length" aria-invalid={tooLong}
              onChange={(event) => setSummary(event.target.value)} />
          </label>
          <label>
            Project
            <select value={projectId} onChange={(event) => setProject(Number(event.target.value))}>
              {board.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>
            Area
            <select value={area} onChange={(event) => setArea(event.target.value)}>
              {areas.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label className="wide">
            Impact
            <select value={blocked ? "blocked" : "normal"}
              onChange={(event) => setBlocked(event.target.value === "blocked")}>
              <option value="normal">Can continue · Normal</option>
              <option value="blocked">Work is blocked · High</option>
            </select>
          </label>
        </fieldset>
        <div className="notice" style={{overflowWrap: "anywhere"}}>
          <small id="problem-length" role="status">
            {tooLong ? "Title too long · " + length + " / 120 characters" :
              length + " / 120 characters including the area"}
          </small>
          <div><strong>{task?.title || (tooLong ? "Shorten the description" : "Add a short description")}</strong></div>
          <small>To do · Unassigned · {blocked ? "High" : "Normal"} priority</small>
        </div>
        {error && <p className="warning" role="alert">{error}</p>}
        <div className="row actions" style={{position: "sticky", bottom: -1, background: "var(--paper)", padding: "5px 0", marginTop: 0}}>
          <button type="button" onClick={close} disabled={busy}>Cancel</button>
          {retry ? (
            <button type="button" className="primary" disabled={busy} onClick={retry}>Retry</button>
          ) : (
            <button type="submit" className="primary" disabled={busy || !task}>Create task</button>
          )}
        </div>
      </form>
    </dialog>
  );
}
`;
export const problemTest = String.raw`import { test } from "node:test";
import assert from "node:assert/strict";
import { command, fields } from "../dab/ui/src/data/board.ts";
import { fixture } from "../dab/ui/src/data/fixture.ts";
import { problemTask } from "../dab/ui/src/components/problem.ts";

test("a problem is one unassigned task and retrying a create cannot duplicate it", async () => {
  const api = fixture();
  const board = await api.read();
  const { id } = board.projects[1];
  const before = structuredClone(board);
  const task = problemTask(board, id, "Access", "  Missing link  ", true)!;
  assert.equal(task.title, "[Access] Missing link");
  assert.equal(task.projectId, id);
  assert.equal(task.memberId, null);
  assert.equal(task.dueDate, null);
  assert.equal(task.status, "todo");
  assert.equal(task.priority, "high");
  for (const f of fields) assert.equal(task[f.id], null);
  assert.deepEqual(board, before);
  const request = command(task);
  const receipt = await api.write(request);
  assert.equal(receipt.code, "applied");
  assert.deepEqual(await api.write(request), receipt);
  const after = await api.read();
  assert.equal(after.tasks.length, before.tasks.length + 1);
  assert.equal(after.tasks.find((t) => t.id === receipt.id)?.title, task.title);
});

test("include the area in the title limit and require an existing project", async () => {
  const board = await fixture().read();
  const id = board.projects[0].id;
  const limit = "x".repeat(111);
  assert.equal(problemTask(board, id, "Access", limit, false)?.priority, "normal");
  assert.equal(problemTask(board, id, "Access", limit + "x", false), undefined);
  assert.equal(problemTask(board, id, "Navigation", limit, false), undefined);
  assert.equal(problemTask(board, id, "Content", "  ", false), undefined);
  assert.equal(problemTask(board, id, "Other", "Example", false), undefined);
  assert.equal(problemTask(board, -1, "Access", "Example", false), undefined);
});
`;
