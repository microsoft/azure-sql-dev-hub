import { useState } from "react";
import { command, emptyTask, type Client } from "../data/board.ts";
import { describe } from "../data/runtime.ts";
import { model } from "../generated/model.ts";
import { useSample, releaseId, localSql } from "../env.ts";

const steps = [
  "Read the board",
  "Save a temporary task",
  "Read it back from a fresh request",
  "Remove it and confirm removal",
];

export function Verify({ client }: { client: Client }) {
  const [completed, setCompleted] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function verify() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setCompleted(0);
    setMessage("Reading the board…");
    const title = "Verification " + crypto.randomUUID().slice(0, 8);
    let created = false;
    const read = () => client.read(() => setMessage("Waking the database… This can take up to 90 seconds."));
    try {
      const board = await read();
      setCompleted(1);
      setMessage("Saving a temporary task…");
      const task = emptyTask(board.projects[0].id);
      task.title = title;
      created = true;
      const receipt = await client.write(command(task));
      if (receipt.code !== "applied") {
        created = false;
        throw new Error("Write failed");
      }
      setCompleted(2);
      setMessage("Reading the saved task…");
      const row = (await read()).tasks.find(
        (t) => t.id === receipt.id && t.title === title && t.version === receipt.version,
      );
      if (!row) throw new Error("Read failed");
      setCompleted(3);
      setMessage("Removing the temporary task…");
      const removed = await client.write(command(row, true));
      if (
        removed.code !== "applied" ||
        removed.id !== receipt.id ||
        (await read()).tasks.some((t) => t.id === receipt.id)
      )
        throw new Error("Cleanup failed");
      setCompleted(4);
      setMessage(
        useSample
          ? "Sample checks passed. No SQL database was contacted."
          : localSql
            ? "Local SQL Server check passed. This is a development database."
            : "Confirmed in the app. Return to your workspace to record this result.",
      );
    } catch (error) {
      setFailed(true);
      setMessage(
        describe(error) + (created ? " Look for " + title + " on the board and remove it if present." : ""),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="verify">
      <div className="verify-head">
        <strong>{model.businessName}</strong>
        <span>{useSample ? "Sample data" : "App check"}</span>
      </div>
      <div className="verify-body">
        <h1>Check that your app can save a task</h1>
        <div className="eyebrow">
          Revision <code>{releaseId}</code>
        </div>
        <p>This check creates and removes one temporary task. Your existing tasks stay in place.</p>
        <ol>
          {steps.map((label, i) => (
            <li
              key={label}
              aria-current={completed === i && busy ? "step" : undefined}
              data-state={
                completed > i
                  ? "passed"
                  : completed === i && failed
                    ? "failed"
                    : completed === i && busy
                      ? "active"
                      : "pending"
              }
            >
              <div>
                <span>{label}</span>
                <b>
                  {completed > i
                    ? "Passed"
                    : busy && completed === i
                      ? "Checking…"
                      : failed && completed === i
                        ? "Couldn’t confirm"
                        : "Pending"}
                </b>
              </div>
            </li>
          ))}
        </ol>
        <p role="status" className={failed ? "issue" : busy ? "working" : "complete"}>
          {message}
        </p>
        <div className="row">
          {busy ? <span>Keep this tab open</span> : <a href="/">Open the board</a>}
          <button disabled={busy} className="primary" onClick={verify}>
            {busy ? "Checking…" : "Run the check"}
          </button>
        </div>
      </div>
    </main>
  );
}
