import { useEffect, useState } from "react";
import { TaskCard } from "../components/TaskCard.tsx";
import { TaskEditor } from "../components/TaskEditor.tsx";
import { model } from "../generated/model.ts";
import {
  command,
  dateOnly,
  emptyTask,
  filterTasks,
  priorities,
  stages,
  type Board,
  type Client,
  type Command,
  type Filters,
  type Stage,
  type Task,
} from "../data/board.ts";
import { describe } from "../data/runtime.ts";
import { useSample } from "../env.ts";

const views = { board: "Board", list: "List", members: "People", details: "Under the hood" };
type View = keyof typeof views;
type Confirmation = { message: string };

export function TeamBoard({ client }: { client: Client }) {
  const [view, setView] = useState<View>("board");
  const [active, setActive] = useState<Stage>("todo");
  const [board, setBoard] = useState<Board>();
  const [filters, setFilters] = useState<Filters>({ projectId: 1 });
  const [editing, setEditing] = useState<Task>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  // A receipt is final even if the read that follows it fails. Retain only
  // the confirmation and never hold a replacement write for this state.
  const [confirmed, setConfirmed] = useState<Confirmation>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Command>();
  const today = useSample ? "2027-03-15" : dateOnly();

  async function refresh(applied?: Confirmation) {
    setBusy(true);
    setStatus("");
    try {
      const next = await client.read(() => setStatus("Waking the database…"));
      setBoard(next);
      setConfirmed(undefined);
      setStatus(applied?.message ?? (board ? "Board refreshed." : ""));
    } catch (e) {
      setBoard(undefined);
      setConfirmed(applied);
      setStatus(describe(e));
    } finally {
      setBusy(false);
    }
  }

  function changeView(next: View) {
    setView(next);
    window.dispatchEvent(new CustomEvent("board:route", { detail: next }));
  }
  useEffect(() => {
    void refresh();
    function navigate(event: Event) {
      const route = (event as CustomEvent).detail;
      if (Object.hasOwn(views, route)) changeView(route);
    }
    window.addEventListener("board:navigate", navigate);
    return () => window.removeEventListener("board:navigate", navigate);
  }, [client]);

  function close() {
    setEditing(undefined);
    setPending(undefined);
    setError("");
  }
  async function submit(input: Command) {
    setBusy(true);
    setError("");
    try {
      const receipt = await client.write(input);
      setPending(undefined);
      if (receipt.code !== "applied") {
        setError(
          receipt.code === "version_conflict"
            ? "This task changed. Close the editor and refresh before trying again."
            : receipt.code === "access_denied"
              ? "You no longer have permission to change this board. Sign in with the owner account."
              : "The change was declined. Check your fields and access.",
        );
        return;
      }
      close();
      if (input.action !== "delete") {
        const next = JSON.parse(input.payload);
        setActive(next.status);
        if (filters.projectId && filters.projectId !== next.projectId)
          setFilters({ projectId: next.projectId });
      }
      await refresh({ message: input.action === "delete" ? "Task deleted." : "Task saved." });
    } catch (e) {
      setPending(input);
      setError(describe(e) + " Retry with the same request, or close and refresh the board.");
    } finally {
      setBusy(false);
    }
  }

  if (confirmed && !board)
    return (
      <main className="loading">
        {busy ? (
          <p role="status">
            {confirmed.message} {status || "Refreshing the board…"}
          </p>
        ) : (
          <>
            <div className="warning" role="alert">
              <h2>{confirmed.message}</h2>
              <p>The board could not refresh. {status}</p>
              <p>Retrying reloads the data without sending your change again.</p>
            </div>
            <button className="primary" autoFocus onClick={() => refresh(confirmed)}>
              Retry refresh
            </button>
          </>
        )}
      </main>
    );

  if (!board)
    return (
      <main className="loading" role="status">
        {status || "Opening your board…"}
        {!busy && <button onClick={() => refresh()}>Try again</button>}
      </main>
    );
  const tasks = filterTasks(board.tasks, filters, today);
  const update = (patch: Partial<Filters>) => setFilters((prev) => ({ ...prev, ...patch }));
  const member = (task: Task) => board.members.find((m) => m.id === task.memberId)?.name;
  const groups = Object.entries(stages).map(([id, label]) => ({
    id: id as Stage,
    label,
    tasks: tasks.filter((t) => t.status === id),
  }));
  const inBoard = view === "board" || view === "list";
  return (
    <>
      <header data-slot="header">
        <h1>
          <svg viewBox="0 0 24 24" aria-hidden="true" width="23" height="23" fill="currentColor">
            <rect x="1" y="3" width="6" height="18" rx="2" />
            <rect x="9" y="3" width="6" height="12" rx="2" />
            <rect x="17" y="3" width="6" height="15" rx="2" />
          </svg>
          {model.businessName}
        </h1>
        <nav aria-label="Views">
          {Object.entries(views).map(([id, label]) => (
            <button
              aria-current={view === id ? "page" : undefined}
              key={id}
              onClick={() => changeView(id as View)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>
      <main>
        <div className="row heading">
          {inBoard ? (
            <select
              aria-label="Project"
              className="project"
              value={filters.projectId || ""}
              onChange={(e) => update({ projectId: Number(e.target.value) || undefined })}
            >
              <option value="">All projects</option>
              {board.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : (
            <h2>{views[view]}</h2>
          )}
          <span className="right">
            <button
              className="plain"
              aria-label="Refresh board"
              title="Refresh board"
              onClick={() => refresh()}
              disabled={busy}
            >
              ↻
            </button>
            {inBoard && (
              <button
                className="primary"
                onClick={() => setEditing(emptyTask(filters.projectId || 1))}
                disabled={busy}
              >
                + New task
              </button>
            )}
          </span>
        </div>
        {status && (
          <p role="status" className="notice">
            {status}
          </p>
        )}
        {inBoard && (
          <div className="filters">
            <input
              aria-label="Search tasks"
              type="search"
              placeholder="Search tasks"
              value={filters.search || ""}
              onChange={(e) => update({ search: e.target.value })}
            />
            <select
              aria-label="Filter by member"
              value={filters.memberId || ""}
              onChange={(e) => update({ memberId: Number(e.target.value) || undefined })}
            >
              <option value="">All members</option>
              {board.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by priority"
              value={filters.priority || ""}
              onChange={(e) => update({ priority: e.target.value })}
            >
              <option value="">All priorities</option>
              {Object.entries(priorities).map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </select>
            <label>
              <input
                type="checkbox"
                checked={!!filters.overdue}
                onChange={(e) => update({ overdue: e.target.checked })}
              />
              Overdue
            </label>
            {(filters.search || filters.memberId || filters.priority || filters.overdue) && (
              <button className="link" onClick={() => setFilters({ projectId: filters.projectId })}>
                Clear filters
              </button>
            )}
          </div>
        )}
        {view === "board" && (
          <>
            <div className="switcher">
              {groups.map((g) => (
                <button key={g.id} aria-pressed={active === g.id} onClick={() => setActive(g.id)}>
                  {g.label} {g.tasks.length}
                </button>
              ))}
            </div>
            <div className="kanban">
              {groups.map((g) => (
                <section key={g.id} className={g.id === active ? "active" : ""}>
                  <h2 className={g.id}>
                    {g.label} <span>{g.tasks.length}</span>
                  </h2>
                  {g.tasks.map((task) => (
                    <TaskCard
                      key={task.id}
                      task={task}
                      member={member(task)}
                      today={today}
                      open={() => !busy && setEditing(task)}
                    />
                  ))}
                  {!g.tasks.length && (
                    <p>
                      {filters.search || filters.memberId || filters.priority || filters.overdue
                        ? "No matching tasks. Try clearing your filters."
                        : "No tasks here."}
                    </p>
                  )}
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => setEditing({ ...emptyTask(filters.projectId || 1), status: g.id })}
                  >
                    + Add task
                  </button>
                </section>
              ))}
            </div>
          </>
        )}
        {view === "list" && (
          <section className="list">
            {tasks.map((t) => (
              <button key={t.id} disabled={busy} onClick={() => setEditing(t)}>
                <b>{t.title}</b>
                <span>{member(t) || "Unassigned"}</span>
                <span>{stages[t.status]}</span>
                <span>{t.dueDate || "No date"}</span>
              </button>
            ))}
            {!tasks.length && <p>No tasks match. Try clearing your filters.</p>}
          </section>
        )}
        {view === "members" && (
          <section className="list">
            {board.members.map((m) => (
              <button
                key={m.id}
                onClick={() => {
                  setFilters({ memberId: m.id });
                  changeView("list");
                }}
              >
                <span className="avatar" data-member={m.id}>
                  {m.name
                    .split(" ")
                    .map((w) => w[0])
                    .join("")}
                </span>
                <b>{m.name}</b>
                <span>{board.tasks.filter((t) => t.memberId === m.id).length} tasks</span>
              </button>
            ))}
          </section>
        )}
        {view === "details" && (
          <section className="info">
            <h3>Read tasks</h3>
            <p>
              In Azure, Data API builder reads the signed-in owner's rows through a view. The board combines
              filters locally. Sample mode uses synthetic rows.
            </p>
            <pre>GET /api/tasks{"\n"}SELECT * FROM app.v_tasks</pre>
            <h3>Save a change</h3>
            <p>
              One command carries a request ID and the task version. A saved request can be replayed. A stale
              edit prompts you to refresh.
            </p>
            <pre>POST /api/task-commands{"\n"}EXEC app.task_command @requestId, @action, @payload</pre>
          </section>
        )}
      </main>
      {editing && (
        <TaskEditor
          initial={editing}
          board={board}
          close={close}
          save={(task, remove) => submit(command(task, remove))}
          busy={busy}
          error={error}
          retry={pending ? () => submit(pending) : null}
        />
      )}
    </>
  );
}
