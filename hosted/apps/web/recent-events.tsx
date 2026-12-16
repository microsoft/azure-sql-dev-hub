import { useState } from "react";
import { createPortal } from "react-dom";
import { areas, attention, guidance, outcomes, steps, type Area } from "../../packages/checks/guidance.ts";
import { diagnostics } from "./diagnostics.ts";
import { Modal } from "./workspace.tsx";
import { config } from "../config.ts";
import "./recent-events.css";

const size = 6;
const since = (ms: number) =>
  ms < 1000
    ? ms + " ms"
    : ms < 60000
      ? (ms / 1000).toFixed(1) + " s"
      : Math.floor(ms / 60000) + " min " + (Math.floor(ms / 1000) % 60) + " s";
const read = () => diagnostics.records().reverse();

export function RecentEvents() {
  const [events, set] = useState(read);
  const [group, select] = useState<"all" | "problems" | Area>("all");
  const [page, go] = useState(0);
  const list = events.filter(
    (m) => group === "all" || (group === "problems" ? attention(m) : steps[m.action][0] === group),
  );
  const issues = events.filter(attention).length;
  const start = page * size;
  const visible = list.slice(start, start + size);
  function refresh() {
    set(read());
    go(0);
  }
  return (
    <section className="recent-events stack small" aria-label="Recent activity">
      <div className="line">
        <h3>Recent activity</h3>
        <button className="link push" onClick={refresh}>
          Refresh events
        </button>
      </div>
      <p className="caption">
        Build <code>{config.build}</code>
        {config.simulation ? " · Simulation" : ""} · Newest first
      </p>
      <div className="line">
        <select
          aria-label="Show events"
          value={group}
          onChange={(e) => {
            go(0);
            select(e.target.value as typeof group);
          }}
        >
          <option value="all">All steps ({events.length})</option>
          <option value="problems">Problems ({issues})</option>
          {Object.entries(areas).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <span className="caption push" role="status">
          {list.length
            ? start + 1 + "–" + (start + visible.length) + " of " + list.length
            : "No matching events"}
        </span>
      </div>
      {group === "problems" && !!visible.length && (
        <p className="caption">
          Past failures, conflicts and blocks can stay here after recovery. Look at later steps for changes.
        </p>
      )}
      {!!visible.length && (
        <ol aria-label="Event history">
          {visible.map((e, i) => {
            const [area, label] = steps[e.action];
            const hint = guidance(e);
            return (
              <li key={events.length - start - i + ":" + e.elapsedMs + ":" + e.action + ":" + e.result}>
                <details>
                  <summary>
                    <span className="event-label">{label}</span>
                    <span className={"event-result" + (attention(e) ? " event-alert" : "")}>
                      {outcomes[e.result]}
                    </span>
                  </summary>
                  <div className="stack small event-explanation">
                    {hint && <p>{hint}</p>}
                    <p className="caption">
                      {areas[area]} · {since(e.elapsedMs)} after opening
                      {e.durationMs > 0 ? " · " + e.durationMs + " ms recorded" : ""}
                    </p>
                    <code>
                      {e.action} · {e.result}
                      {e.cause !== "none" ? " · " + e.cause : ""}
                    </code>
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
      )}
      {list.length > size && (
        <div className="line">
          <button disabled={page === 0} onClick={() => go(page - 1)}>
            Newer events
          </button>
          <button className="push" disabled={start + size >= list.length} onClick={() => go(page + 1)}>
            Older events
          </button>
        </div>
      )}
      <p className="caption">The download includes up to 100 events, even when you filter this view.</p>
    </section>
  );
}

export function BriefEvents() {
  const [open, show] = useState(false);
  return (
    <>
      <button onClick={() => show(true)}>Inspect recent events</button>
      {open &&
        createPortal(
          <Modal title="Brief diagnostics" close={() => show(false)}>
            <RecentEvents />
          </Modal>,
          document.body,
        )}
    </>
  );
}
