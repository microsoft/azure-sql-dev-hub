import { Code2, MousePointer2, Plus, Hand, Sparkles } from "lucide-react";
import { useWorkspace, Trace } from "./workspace.tsx";
import { cardPath, uiRoot } from "../../packages/compiler/model.ts";
import type { AppModel } from "../../packages/contracts/index.ts";
import type { View } from "./bridge.ts";

const screens: Record<View, string> = {
  board: "Board",
  list: "Task list",
  members: "People",
  details: "Under the hood",
};
const colors: Record<AppModel["theme"], string> = {
  ocean: "#0f6cbd",
  forest: "#0a7262",
  grape: "#6240a6",
  clay: "#a04428",
  slate: "#33485f",
};
export function Screens() {
  const { preview: p } = useWorkspace();
  return (
    <aside className="rail screens">
      <div>
        <h2 className="overline">Screens</h2>
        <div className="vertical">
          {Object.entries(screens).map(([key, label]) => (
            <button
              key={key}
              className="nav-option"
              aria-pressed={p.view === key}
              onClick={() => p.navigate(key as View)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <h2 className="overline">Canvas mode</h2>
        <div className="segmented">
          <button aria-pressed={p.mode === "interact"} onClick={() => p.setMode("interact")}>
            <Hand /> Interact
          </button>
          <button aria-pressed={p.mode === "select"} onClick={() => p.setMode("select")}>
            <MousePointer2 /> Select
          </button>
        </div>
        <p className="caption">
          {p.mode === "interact"
            ? "Try the app with sample rows. Select lets you pick a part to edit."
            : "Pick a card or the header to edit its properties. Switch to Interact to try it."}
        </p>
      </div>
    </aside>
  );
}

export function Inspector() {
  const { model: m, modelError, operation, preview: p, navigate, code, show } = useWorkspace();
  const header = p.slot === "header";
  return (
    <aside className="rail inspector">
      <div>
        <label className="overline" htmlFor="component">
          Selected
        </label>
        <select
          className="heading-select"
          id="component"
          value={p.slot}
          onChange={(e) => p.setSlot(e.target.value as typeof p.slot)}
        >
          <option value="card">Task card</option>
          <option value="header">App header</option>
          <option value="editor">Task form</option>
        </select>
        <button
          className="link file-link"
          onClick={() =>
            code(
              header
                ? uiRoot + "screens/Board.tsx"
                : p.slot === "editor"
                  ? uiRoot + "components/TaskEditor.tsx"
                  : cardPath,
            )
          }
        >
          <Code2 /> {header ? "Board.tsx" : p.slot === "editor" ? "TaskEditor.tsx" : "TaskCard.tsx"}
        </button>
      </div>
      {modelError && (
        <div role="alert" className="warning">
          Repair the model in Code to resume visual editing.
        </div>
      )}
      <fieldset disabled={modelError} className="stack">
        {!header && (
          <>
            <div className="stack small">
              <h3>{p.slot === "card" ? "Fields on this card" : "Fields on this form"}</h3>
              <label className="check">
                <input type="checkbox" checked readOnly disabled />
                Title
              </label>
              {[
                { id: "member", label: "Assigned to", card: m.showMember },
                { id: "due", label: "Due date", card: m.showDue },
                ...m.fields,
              ].map((f) => (
                <label key={f.id} className="check">
                  <input
                    type="checkbox"
                    disabled={p.slot === "editor"}
                    checked={p.slot === "editor" || f.card}
                    onChange={(e) => operation({ op: "showField", id: f.id, visible: e.target.checked })}
                  />
                  {f.label}
                </label>
              ))}
              <button onClick={() => navigate("data")}>
                <Plus />
                Add field
              </button>
            </div>
            <label>
              Due date label
              <input
                defaultValue={m.cardLabel}
                key={m.cardLabel}
                maxLength={60}
                onBlur={(e) => {
                  if (!e.target.value.trim()) e.target.value = m.cardLabel;
                  else if (e.target.value !== m.cardLabel) operation({ op: "label", value: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </label>
          </>
        )}
        <div className="stack small">
          <h3>App color</h3>
          <div className="colors">
            {(Object.keys(colors) as Array<keyof typeof colors>).map((theme) => (
              <button
                key={theme}
                style={{ background: colors[theme] }}
                title={theme}
                aria-label={"Use " + theme}
                aria-pressed={m.theme === theme}
                onClick={() => operation({ op: "theme", value: theme })}
              />
            ))}
          </div>
        </div>
        {header && (
          <p>
            Change the business name at the top of the workspace. The board uses it in the header and page
            title.
          </p>
        )}
      </fieldset>
      {!header && <Trace field={m.fields.at(-1)?.id || "dueDate"} />}
      <button className="ghost" onClick={() => show("agent")}>
        <Sparkles />
        Ask an agent about this
      </button>
    </aside>
  );
}
