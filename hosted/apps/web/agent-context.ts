import { examples } from "../../packages/agent-handoff/examples.ts";
import { dueSoon, type Brief } from "../../packages/agent-handoff/request.ts";
import { cardPath, editable, uiRoot } from "../../packages/compiler/model.ts";
import type { AppModel, Files } from "../../packages/contracts/index.ts";
import { endpoints, type Endpoint } from "../../packages/preview-data/index.ts";
import { tables, tableColumns } from "./tables.ts";
import type { Slot } from "./bridge.ts";

type Entity = Exclude<Endpoint, "task-commands">;
export type AgentTarget =
  | { kind: "loans" | "problem" }
  | { kind: "design"; slot: Slot }
  | { kind: "model"; table: Entity; field?: string }
  | { kind: "api"; endpoint: Endpoint }
  | { kind: "file"; path: string }
  | { kind: "type-error"; path: string; line: number; code: number }
  | { kind: "repair"; path: string; line: number };

export const components: Record<Slot, { title: string; path: string; change: string; example: string }> = {
  header: {
    title: "App header",
    path: uiRoot + "screens/Board.tsx",
    change: "Keep the active project and current filters visible in the app header.",
    example:
      "At 320 pixels the project name wraps and all actions stay reachable. Clearing filters updates the summary. Keep focus visible when changing projects.",
  },
  card: {
    title: "Task card",
    path: cardPath,
    change: "Make an overdue unfinished task easier to recognize on the task card.",
    example:
      "Show an accessible overdue label alongside the date. Do not rely on color. Exclude finished tasks, tasks due today and tasks without a date. Keep cards keyboard accessible.",
  },
  editor: {
    title: "Task form",
    path: uiRoot + "components/TaskEditor.tsx",
    change: "Improve keyboard entry and validation on the task form.",
    example:
      "Focus the title when adding a task. Explain a missing title near the field and retain other edits. Check Enter, Escape and keyboard focus after closing the form.",
  },
};
type Selection = { title: string; brief: Brief };
function preset(title: string, goal: string, acceptance: string): Selection {
  return { title, brief: { ...dueSoon, goal, acceptance } };
}

// The editable brief is the only data carried into the request. Never
// interpolate preview messages, file contents, example rows, query values,
// response fields, SQL text or display labels into a suggested task.
export function suggestion(
  target: AgentTarget | undefined,
  model: AppModel,
  files: Files,
): Selection | undefined {
  if (!target) return;
  switch (target.kind) {
    case "loans":
    case "problem":
      return { title: examples[target.kind].title, brief: examples[target.kind].brief };
    case "design": {
      if (!Object.hasOwn(components, target.slot)) return;
      const c = components[target.slot];
      return preset(c.title, c.change + " Work in " + c.path + ".", c.example);
    }
    case "api": {
      if (!Object.hasOwn(endpoints, target.endpoint)) return;
      const command = target.endpoint === "task-commands";
      const name = (command ? "POST" : "GET") + " /api/" + target.endpoint;
      return preset(
        name,
        "Improve the task board’s recovery message for a failed " +
          name +
          " request. Use the existing typed client.",
        (command
          ? "Preserve unsaved edits on a conflict and explain how to reload before trying again. Never retry a changed command automatically."
          : "Keep the last usable view on a failed read. Offer an accessible retry action and an empty state after a successful read with no rows.") +
          " Leave the API and SQL contract unchanged. Never display raw provider error text.",
      );
    }
    case "model": {
      const { table, field } = target;
      if (!Object.hasOwn(tables, table)) return;
      if (
        field !== undefined &&
        (!/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(field) ||
          !tableColumns(table, model).some(([id]) => id === field))
      )
        return;
      const name = table + (field ? "." + field : "");
      return preset(
        name,
        "Make " +
          name +
          " easier to understand in the task board. Use its existing typed data in the interface.",
        "Add a concise explanation where this information is used. Test keyboard navigation and a narrow screen. Preserve the original data, filters and empty states. Do not change SQL, stored values or the API.",
      );
    }
    case "type-error":
    case "file":
    case "repair": {
      const { path } = target;
      const safe = Object.hasOwn(files, path) && path.startsWith(uiRoot) && editable(path);
      if (target.kind === "type-error") {
        if (
          !safe ||
          !/\.(?:tsx|ts)$/.test(path) ||
          !Number.isSafeInteger(target.code) ||
          target.code < 1 ||
          target.code > 99999 ||
          !Number.isSafeInteger(target.line) ||
          target.line < 1 ||
          target.line > files[path].split(/\r\n?|[\n\u2028\u2029]/).length
        )
          return;
        return preset(
          "Type error TS" + target.code,
          "Fix TypeScript error TS" +
            target.code +
            " in " +
            path +
            " near line " +
            target.line +
            ". Check the source against the current app model.",
          "Run the UI type check and build. Preserve the behavior of the board and existing fields. Add a focused test. Keep the SQL and API contracts unchanged.",
        );
      }
      if (target.kind === "repair") {
        const line =
          Number.isSafeInteger(target.line) && target.line > 0 && target.line < 524289
            ? " near line " + target.line
            : "";
        return preset(
          "Preview problem",
          "Fix the task board preview" +
            (safe ? " in " + path + line : "") +
            ". Reproduce it using the project's sample mode.",
          "Build the UI and verify the board renders. Keep existing fields and filters working. Report the root cause and add a focused test.",
        );
      }
      if (!safe) return;
      return preset(
        path.slice(uiRoot.length),
        "Improve keyboard navigation in " + path + " without changing the data contract.",
        "Show visible focus, keep all actions accessible with a keyboard and add focused tests. Preserve filters and task editing.",
      );
    }
  }
}
