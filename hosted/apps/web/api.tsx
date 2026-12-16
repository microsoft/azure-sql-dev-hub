import { useState } from "react";
import { useWorkspace, Trace } from "./workspace.tsx";
import {
  endpoints,
  examples,
  request,
  type Endpoint,
  type Example,
} from "../../packages/preview-data/index.ts";

function example(key: Endpoint) {
  if (key === "tasks") return "/api/tasks?$filter=status eq 'doing'&$first=2";
  return "/api/" + key;
}

export function Api() {
  const { model, files, code, show } = useWorkspace();
  const [entity, setEntity] = useState<Endpoint>("tasks");
  const [query, setQuery] = useState(example("tasks"));
  const [outcome, setOutcome] = useState<Example>("Success");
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
        <div className="table-wrap" tabIndex={0}>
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
                    <button
                      className="link"
                      onClick={() => {
                        setEntity(key);
                        setQuery(example(key));
                        setOutcome("Success");
                      }}
                    >
                      {key === "task-commands" ? "POST" : "GET"} /api/{key}
                    </button>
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
        <div className="cards">
          <div className="panel">
            <h3>How a write works</h3>
            <p>
              Each change sends a request ID and the expected task version. Repeat an identical request to get
              the saved result. Refresh if the version changed.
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
            <Trace field={model.fields.at(-1)?.id || "dueDate"} />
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
          <h2>Try request</h2>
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
        <p className="caption">
          Examples stay in your browser. Status codes illustrate client states. DAB can return a command error
          inside a successful HTTP response.
        </p>
        <button onClick={() => show("agent", { kind: "api", endpoint: entity })}>
          Ask an agent about this API
        </button>
      </aside>
    </div>
  );
}
