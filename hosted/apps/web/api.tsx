import { useRef, useState } from "react";
import { useWorkspace, Trace } from "./workspace.tsx";
import {
  endpoints,
  examples,
  request,
  type Endpoint,
  type Example,
} from "../../packages/preview-data/index.ts";

import { columnQuery } from "./field-source.ts";
import { activityLimit } from "../../packages/preview-data/activity.ts";
import { CommandDemo } from "./command-demo.tsx";
import "./api.css";

function example(key: Endpoint) {
  if (key === "tasks") return "/api/tasks?$filter=status eq 'doing'&$first=2";
  return "/api/" + key;
}

function ActivityPanel({ inspect }: { inspect: (entity: Endpoint, state: Example) => void }) {
  const { preview, navigate } = useWorkspace();
  const { activity, clearActivity } = preview;
  return (
    <section aria-label="Preview activity" className="panel stack small api-activity">
      <div className="line">
        <h2>Preview activity</h2>
        <span className="badge">Simulated</span>
        <button className="link push" disabled={!activity.length} onClick={clearActivity}>
          Clear activity
        </button>
      </div>
      <p className="caption">
        Each sample refresh represents three reads. Write outcomes come from the sample client. This list does
        not contact a server.
      </p>
      {preview.paused ? (
        <p>Resume the preview to see new activity.</p>
      ) : preview.problem ? (
        <p className="warning">The preview has an error. Activity may be from the last working version.</p>
      ) : !preview.healthy ? (
        <p role="status">Waiting for the preview…</p>
      ) : null}
      {activity.length ? (
        <>
          <ol className="activity-list" aria-label="Simulated API requests">
            {activity.map(({ index, entity, method, status, example }) => (
              <li key={index}>
                <span className="caption">#{index}</span>
                <code>
                  {method} /api/{entity}
                </code>
                <strong className={status === 200 ? "applied" : "declined"}>
                  {method === "POST" ? "Receipt" : status} · {example}
                </strong>
                <button
                  className="link"
                  onClick={() => inspect(entity, example)}
                  aria-label={"Show example for " + method + " /api/" + entity + " · " + index}
                >
                  Show example
                </button>
              </li>
            ))}
          </ol>
          <p className="caption">Up to {activityLimit} calls, newest first. Examples use starter rows.</p>
        </>
      ) : (
        preview.healthy && <p>Refresh the board or save a sample task to see activity here.</p>
      )}
      <div className="line">
        <button className="link" onClick={() => navigate("design")}>
          Go to preview
        </button>
      </div>
    </section>
  );
}

export function Api({ initial, column }: { initial: Endpoint; column?: string }) {
  const { model, files, modelError, code, show } = useWorkspace();
  const [trying, setTrying] = useState(false);
  const [entity, setEntity] = useState<Endpoint>(initial);
  const [query, setQuery] = useState(
    () =>
      (column && initial !== "task-commands" ? columnQuery(model, initial, column) : undefined) ??
      example(initial),
  );
  const [outcome, setOutcome] = useState<Example>("Success");
  const panel = useRef<HTMLHeadingElement>(null);
  function select(key: Endpoint, kind: Example = "Success", field?: string) {
    setEntity(key);
    setQuery((field && key !== "task-commands" ? columnQuery(model, key, field) : undefined) ?? example(key));
    setOutcome(kind);
    panel.current?.focus();
  }
  const sql = entity === "task-commands" ? "db/generated/task-command.sql" : "db/generated/views.sql";
  const sqlObject = endpoints[entity][1];
  const sqlLine = files[sql].split("\n").findIndex((line) => line.includes(sqlObject)) + 1;
  const response = request(files, model, entity, query, outcome);
  return (
    <div className="two api-page">
      <section className="content stack pad">
        <div className="line">
          <h1>API</h1>
          <p>
            Data API builder serves these at <code>/api</code> on the app's origin.
          </p>
        </div>
        <div className="table-wrap endpoint-table">
          <table>
            <thead>
              <tr>
                <th>Endpoint</th>
                <th>Entity</th>
                <th>Database object</th>
                <th>Access</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              {(Object.keys(endpoints) as Endpoint[]).map((key) => (
                <tr key={key} className={key === entity ? "new-field" : ""}>
                  <th scope="row">
                    <button className="link" onClick={() => select(key)}>
                      {key === "task-commands" ? "POST" : "GET"} /api/{key}
                    </button>
                    <div className="compact-info">
                      <code>{endpoints[key][1]}</code>
                      <p className="caption">
                        {endpoints[key][0]} · App owner ·{" "}
                        {key === "task-commands" ? "Create, update, delete" : "Read"}
                      </p>
                    </div>
                  </th>
                  <td>{endpoints[key][0]}</td>
                  <td>
                    <code>{endpoints[key][1]}</code>
                  </td>
                  <td>App owner</td>
                  <td>{key === "task-commands" ? "Create, update, delete" : "Read"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ActivityPanel inspect={select} />
        <div className="cards">
          <div className="panel">
            <div className="line">
              <h3>How a write works</h3>
              <button
                className="link"
                aria-haspopup="dialog"
                onClick={() => setTrying(true)}
                disabled={modelError}
              >
                Try a write
              </button>
            </div>
            <p>
              A request ID makes an identical retry safe. Update and delete also require the expected task
              version. Refresh if it has changed.
            </p>
          </div>
          <div className="panel">
            <h3>Access limits</h3>
            <p>
              The runtime reads three views and executes one procedure. The SQL objects check tenant and
              owner. Direct table writes and GraphQL are disabled.
            </p>
          </div>
          <div className="panel">
            <Trace
              field={(initial === "tasks" && column) || model.fields.at(-1)?.id || "dueDate"}
              inspect={(field) => select("tasks", "Success", field)}
            />
          </div>
        </div>
        <div className="line">
          <button className="link" onClick={() => code("dab/dab-config.json")}>
            Open dab/dab-config.json
          </button>
          <button className="link" onClick={() => show("agent", { kind: "api", endpoint: entity })}>
            Ask an agent about this
          </button>
        </div>
      </section>
      <aside className="rail inspector">
        <div className="line">
          <h2 ref={panel} tabIndex={-1}>
            Try request
          </h2>
          <span className="badge">Sample data</span>
        </div>
        <label>
          Path and query
          <input
            className="mono"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={512}
            readOnly={entity === "task-commands"}
          />
        </label>
        {entity === "task-commands" &&
          (modelError ? (
            <p className="warning">Repair the model before trying a write.</p>
          ) : (
            <button aria-haspopup="dialog" onClick={() => setTrying(true)}>
              Build a sample command
            </button>
          ))}
        <div className="pills">
          {examples.map((name) => (
            <button key={name} aria-pressed={outcome === name} onClick={() => setOutcome(name)}>
              {name}
            </button>
          ))}
        </div>
        <div aria-live="polite">
          <strong>{response.status}</strong> ·{" "}
          {outcome === "Success" && entity !== "task-commands" ? "Sample query" : "Simulated response"}
        </div>
        <pre className="response" tabIndex={0} aria-label="Response">
          {JSON.stringify(response.body, null, 2)}
        </pre>
        {entity === "task-commands" && response.status === 201 && (
          <p className={outcome === "Success" ? "caption" : "warning"}>
            {outcome === "Conflict"
              ? "The task changed. Read the latest version before retrying."
              : outcome === "Validation"
                ? "Check the task fields. No change was applied."
                : "The command was applied or returned its earlier receipt."}
          </p>
        )}
        <p className="caption">
          Examples stay in your browser. Status codes illustrate client states. DAB can return a command error
          inside a successful HTTP response.
        </p>
        <button className="link" onClick={() => code(sql, sqlLine)}>
          View SQL for {sqlObject}
        </button>
        <button onClick={() => show("agent", { kind: "api", endpoint: entity })}>
          Ask an agent about this API
        </button>
      </aside>
      {trying && <CommandDemo close={() => setTrying(false)} />}
    </div>
  );
}
