import { useState } from "react";
import { columns, type Column, type Table } from "../../packages/preview-data/columns.ts";
import {
  formatRead,
  parseRead,
  queryLimit,
  readPage,
  samples,
  type Value,
  type Row,
  type ReadPlan,
} from "../../packages/preview-data/reads.ts";
import { Modal, useWorkspace } from "./workspace.tsx";
import { note } from "./diagnostics.ts";
import "./read-builder.css";

function choices(rows: Row[], column: Column, current?: Value) {
  const options = new Set(rows.map((row) => row[column.id]));
  if (column.kind === "boolean") {
    options.add(true);
    options.add(false);
  }
  if (current !== undefined) options.add(current);
  return Array.from(options);
}
function label(c: Column) {
  return c.label.toLowerCase() === c.id.toLowerCase() ? c.label : c.label + " · " + c.id;
}
function display(value: Value) {
  return value === null ? "Empty (null)" : value === "" ? "Empty string" : String(value);
}

export function ReadBuilder({
  table,
  query,
  close,
  apply,
}: {
  table: Table;
  query: string;
  close: () => void;
  apply: (path: string) => void;
}) {
  const { model, files, modelError } = useWorkspace();
  const [initial] = useState(files);
  const schema = columns(table, model);
  const sortKeys = schema.filter((c) => !c.nullable);
  const ids = schema.map((c) => c.id);
  const rows = samples(files, model, table);
  const parsed = parseRead(model, table, query);
  const prior = "error" in parsed ? undefined : parsed;
  const requestedSort = prior?.sort;
  const canSort = !requestedSort || sortKeys.some((c) => c.id === requestedSort.key);
  const [filter, setFilter] = useState(prior?.filter);
  const [sort, setSort] = useState(canSort ? requestedSort : undefined);
  const [selected, select] = useState(prior?.fields ?? ids);
  const [first, setFirst] = useState(String(prior?.first ?? 5));
  const active = schema.find((c) => c.id === filter?.key);
  const values = active ? choices(rows, active, filter?.value) : [];
  function chooseFilter(key: string) {
    const column = schema.find((c) => c.id === key);
    setFilter(column ? { key, value: choices(rows, column)[0] } : undefined);
  }
  function reset() {
    select(ids);
    setFilter(undefined);
    setSort(undefined);
    setFirst("5");
  }
  const plan: ReadPlan = {
    filter,
    sort,
    first: Number(first),
    fields: selected.length === ids.length ? undefined : selected,
  };
  const path = formatRead(table, plan);
  const problem = !selected.length
    ? "Select at least one field to return."
    : !/^\d+$/.test(first) || Number(first) < 1 || Number(first) > 100
      ? "Use 1 to 100 rows per page."
      : path.length > queryLimit
        ? "The path is too long. Select fewer fields or return all of them."
        : "";
  const result = problem ? undefined : readPage(files, model, table, plan);
  return (
    <Modal title="Build a sample query" wide close={close}>
      {modelError || files !== initial ? (
        <p role="alert" className="warning">
          Check the model and reopen the sample query.
        </p>
      ) : (
        <form
          className="stack query-builder"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (!result) return;
            note("sampleQuery", "pass");
            apply(path);
          }}
        >
          <div className="line">
            <span className="badge">Sample data</span>
            <code>GET /api/{table}</code>
          </div>
          <p>Read the starter rows in this browser. Changes in the preview stay separate.</p>
          {!prior && (
            <p className="warning">
              The path uses unsupported options. Build a new query or cancel to keep the original.
            </p>
          )}
          {!canSort && (
            <p className="warning">
              The original sort field can be empty. This builder starts with ID order to keep all pages
              complete.
            </p>
          )}
          <div className="query-options">
            <div className="stack small">
              <div className="read-pair">
                <label>
                  Filter field
                  <select value={filter?.key ?? ""} onChange={(event) => chooseFilter(event.target.value)}>
                    <option value="">No filter</option>
                    {schema.map((c) => (
                      <option key={c.id} value={c.id}>
                        {label(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Equals
                  <select
                    disabled={!active}
                    value={filter ? String(values.indexOf(filter.value)) : ""}
                    onChange={(event) => {
                      if (active) setFilter({ key: active.id, value: values[Number(event.target.value)] });
                    }}
                  >
                    {!active && <option value="">All values</option>}
                    {values.map((value, i) => (
                      <option key={i} value={i}>
                        {display(value)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {active?.kind === "decimal" && (
                <p className="hint">
                  Filter exact decimal text with two places, such as '12.50'. New fields start empty.
                </p>
              )}
              <div className="read-pair">
                <label>
                  Order by
                  <select
                    value={sort?.key ?? ""}
                    onChange={(event) =>
                      setSort(
                        event.target.value
                          ? { key: event.target.value, desc: sort?.desc ?? false }
                          : undefined,
                      )
                    }
                  >
                    <option value="">Default (ID)</option>
                    {sortKeys.map((c) => (
                      <option key={c.id} value={c.id}>
                        {label(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Direction
                  <select
                    disabled={!sort}
                    value={sort?.desc ? "desc" : "asc"}
                    onChange={(event) => {
                      if (sort) setSort({ ...sort, desc: event.target.value === "desc" });
                    }}
                  >
                    <option value="asc">Ascending</option>
                    <option value="desc">Descending</option>
                  </select>
                </label>
              </div>
              <p className="caption">
                Sort by a required field. Empty sort values can cause skipped rows when paging through DAB.
              </p>
              <label>
                Rows per page
                <input
                  inputMode="numeric"
                  maxLength={3}
                  value={first}
                  onChange={(event) => setFirst(event.target.value)}
                />
              </label>
              <fieldset className="stack small">
                <legend>Fields to return</legend>
                <div className="line">
                  <button className="link" type="button" onClick={() => select(ids)}>
                    Select all
                  </button>
                  <button className="link" type="button" onClick={() => select([])}>
                    Clear selection
                  </button>
                  <span className="caption">
                    {selected.length} of {schema.length}
                  </span>
                </div>
                <div className="read-pair">
                  {schema.map((c) => (
                    <label className="check" key={c.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(c.id)}
                        onChange={(event) =>
                          select(
                            ids.filter((id) => (id === c.id ? event.target.checked : selected.includes(id))),
                          )
                        }
                      />
                      <bdi>{label(c)}</bdi>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
            <div className="panel stack small">
              <h3>Request path</h3>
              {result ? (
                <code className="query-path" tabIndex={0}>
                  {path}
                </code>
              ) : (
                <p role="alert" className="warning">
                  {problem}
                </p>
              )}
              <div role="status">
                {result &&
                  (result.info.total ? (
                    <p>
                      First page · Rows 1–{result.info.to} of {result.info.total}
                    </p>
                  ) : (
                    <p>No matching rows. Try another value or clear the filter.</p>
                  ))}
              </div>
              {result && result.info.total > 0 && (
                <>
                  <h3>First matching row</h3>
                  <pre tabIndex={0} aria-label="First matching row">
                    {JSON.stringify(result.value[0], null, 2)}
                  </pre>
                </>
              )}
              <div className="line">
                <button className="primary" type="submit" disabled={!result}>
                  Use query
                </button>
                <button type="button" onClick={reset}>
                  Reset query
                </button>
                <button type="button" className="link" onClick={close}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
