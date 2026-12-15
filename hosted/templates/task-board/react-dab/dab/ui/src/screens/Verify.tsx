import { useState } from "react";
import { command, emptyTask, type Client } from "../data/board.ts";
import { describe } from "../data/runtime.ts";
import { useSample, releaseId } from "../env.ts";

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
  async function verify() {
    setBusy(true);
    setCompleted(0);
    setMessage("Reading the board…");
    const title = "Verification " + crypto.randomUUID().slice(0, 8);
    let created = false;
    try {
      const board = await client.read(() => setMessage("Waking the database…"));
      setCompleted(1);
      setMessage("Saving a temporary task…");
      const task = emptyTask(board.projects[0].id);
      task.title = title;
      created = true;
      const receipt = await client.write(command(task));
      if (receipt.code !== "applied") throw new Error("Write failed");
      setCompleted(2);
      const row = (await client.read()).tasks.find((t) => t.id === receipt.id && t.title === title);
      if (!row) throw new Error("Read failed");
      setCompleted(3);
      const removed = await client.write(command(row, true));
      if (removed.code !== "applied" || (await client.read()).tasks.some((t) => t.id === receipt.id))
        throw new Error("Cleanup failed");
      setCompleted(4);
      setMessage(
        useSample
          ? "Sample checks passed. No SQL database was contacted."
          : "Confirmed in the app. Return to your workspace to record this result.",
      );
    } catch (error) {
      setMessage(
        describe(error) + (created ? " Look for " + title + " on the board and remove it if present." : ""),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="verify">
      <div className="eyebrow">
        {useSample ? "Sample data" : "Signed-in app"} · {releaseId}
      </div>
      <h1>Check that your app can save a task</h1>
      <p>This check creates and removes one temporary task. Your existing tasks stay in place.</p>
      <ol>
        {steps.map((label, i) => (
          <li key={label}>
            {label} <b>{completed > i ? "Passed" : busy && completed === i ? "Checking…" : "Pending"}</b>
          </li>
        ))}
      </ol>
      <p role="status">{message}</p>
      <div className="row">
        <a href="/">Open the board</a>
        <button disabled={busy} className="primary" onClick={verify}>
          Run the check
        </button>
      </div>
    </main>
  );
}
