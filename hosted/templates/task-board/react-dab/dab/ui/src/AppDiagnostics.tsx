import { useRef, useSyncExternalStore } from "react";
import type { diagnostics, Outcome } from "./data/diagnostics.ts";
import { localSql } from "./env.ts";
import "./diagnostics.css";

const label: Record<Outcome, string> = {
  loaded: "Board loaded",
  applied: "Change confirmed",
  version_conflict: "Newer task version",
  request_id_conflict: "Request mismatch",
  invalid_request: "Invalid change",
  access_denied: "Change denied",
  access: "Sign-in or access required",
  allowance: "Free allowance used",
  waking: "Read deadline reached",
  rate: "Request limit reached",
  offline: "Connection failed",
  limit: "Board size limit",
  invalid_response: "Unexpected API response",
  unknown: "Result unknown",
};

export function AppDiagnostics({
  session,
  verify,
}: {
  session: ReturnType<typeof diagnostics>;
  verify: boolean;
}) {
  const summary = useRef<HTMLElement>(null);
  const events = useSyncExternalStore(session.subscribe, session.snapshot);
  return (
    <aside className="app-diagnostics" aria-label="Connection details">
      <details>
        <summary ref={summary}>App diagnostics</summary>
        <p>
          The last 32 completed reads and writes on this page, newest first. Reloading clears the list. The
          report stays on your device unless you share it.
        </p>
        {events.length ? (
          <>
            <ol tabIndex={0} aria-label="Recent SQL activity">
              {[...events].reverse().map((event, i) => (
                <li key={i}>
                  <b>{event.operation === "read" ? "Read" : "Write"}</b>
                  <span>
                    {label[event.result]}
                    {event.waited ? " · Slow read or retry" : ""}
                  </span>
                  <span>{event.duration}</span>
                </li>
              ))}
            </ol>
            <p>
              The file includes the environment, screen, operation, outcome, time range and wait indicator.
              Task details and account identifiers are excluded.
            </p>
            <div className="row">
              <a
                download="task-board-diagnostics.json"
                href={
                  "data:application/json;charset=utf-8," +
                  encodeURIComponent(session.report(localSql, verify))
                }
              >
                Download diagnostics
              </a>
              <button
                onClick={() => {
                  session.clear();
                  summary.current?.focus();
                }}
              >
                Clear diagnostics
              </button>
            </div>
          </>
        ) : (
          <p>No activity recorded.</p>
        )}
      </details>
    </aside>
  );
}
