import { components } from "./agent-context.ts";
import { useWorkspace } from "./workspace.tsx";

export function BindingNote({ path }: { path?: string }) {
  const { bindings, preview, show, files, base } = useWorkspace();
  if (path && !Object.values(components).some((c) => c.path === path && base[path] !== files[path]))
    return null;
  if (bindings.unavailable)
    return (
      <div className="binding-note">
        Component selection checks are unavailable.{" "}
        <button className="link" onClick={bindings.retry}>
          Try again
        </button>
      </div>
    );
  const issues = path ? bindings.issues.filter((b) => components[b.slot].path === path) : bindings.issues;
  const current = issues.find((b) => b.slot === preview.slot);
  const item = current || issues.find((b) => !bindings.kept(b.slot)) || issues[0];
  if (!item) return null;
  const kept = bindings.kept(item.slot);
  const title = components[item.slot].title;
  return (
    <div role="status" className={"binding-note " + (kept ? "" : "warning")}>
      <b>{kept ? "Custom component" : item.state === "missing" ? "Selection detached" : "Check selection"}</b>
      <p>{kept ? title + " keeps your markup." : title + " may not be selectable on the canvas."}</p>
      <button
        className="link"
        onClick={() => {
          preview.setSlot(item.slot);
          show("binding");
        }}
      >
        Review binding
      </button>
    </div>
  );
}
