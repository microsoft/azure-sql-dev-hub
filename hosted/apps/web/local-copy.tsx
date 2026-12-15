import { useState } from "react";
import { config } from "../config.ts";
import { active } from "../../packages/github/actions.ts";
import { useRemote } from "./remote.tsx";
import { useWorkspace } from "./workspace.tsx";

export function LocalCopy() {
  const { busy, ready, outdated, project, resetLocal } = useRemote();
  const { draft } = useWorkspace();
  const [kind, choose] = useState<"links" | "all">();
  const [demo, setDemo] = useState(outdated);
  const [text, setText] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const running =
    project.deployment ||
    project.pending ||
    project.task ||
    project.changing ||
    (project.check && active(project.check));
  const disabled = !!busy || (!ready && !outdated);
  const remove = kind === "all";
  const word = remove ? "REMOVE" : "RESET";
  return (
    <section className="panel stack small">
      <h3>This browser</h3>
      <p>
        {outdated
          ? "The previous project record is incompatible with this workspace build. You can keep your local edits and start with a new connection."
          : "Only this draft and its project history on this device are affected. Download a copy before removing local files."}
      </p>
      {!kind ? (
        <div className="line">
          <button disabled={disabled} onClick={() => choose("links")}>
            Reset project links
          </button>
          <button
            className="link danger-text"
            disabled={disabled || draft.status === "memory"}
            onClick={() => choose("all")}
          >
            Remove local copy
          </button>
        </div>
      ) : (
        <>
          <p>
            {remove
              ? "Permanently remove the edits, saved snapshot and project history for this draft."
              : "Keep the current source edits. Remove the local GitHub snapshot, task tracking, resource records and confirmations for this draft."}{" "}
            Both sessions will close on this device when the page reloads.
          </p>
          {config.simulation &&
            (remove ? (
              <p>The simulated repositories and Azure resources for this draft will also be cleared.</p>
            ) : (
              <label className="check">
                <input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
                Also delete the simulated repositories and Azure resources for this draft
              </label>
            ))}
          <p>
            Real repositories, provider jobs, Azure resources and permissions stay in place. Any existing
            costs can continue.
          </p>
          {(running || outdated) && (
            <label className="check">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I
              checked any pending work and saved the information needed to recover it.
            </label>
          )}
          <label className="stack small">
            Type {word} to confirm
            <input
              value={text}
              autoCapitalize="characters"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className="line">
            <button
              disabled={disabled}
              onClick={() => {
                choose(undefined);
                setText("");
                setConfirmed(false);
              }}
            >
              Keep local data
            </button>
            <button
              className="remove-confirm"
              disabled={disabled || text !== word || (!!(running || outdated) && !confirmed)}
              onClick={() => void resetLocal(remove, remove || demo)}
            >
              {remove ? "Confirm removal" : "Confirm reset"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
