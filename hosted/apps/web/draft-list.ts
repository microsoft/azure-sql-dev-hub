import { pageSize } from "./local-keys.ts";
import { hasProject, projectIds } from "./journal.ts";
import { sourceIds, sourceSummary, validDraftId } from "./storage.ts";

export interface LocalItem {
  id: string;
  name?: string;
  savedAt?: number;
  kind: "edited" | "model" | "project" | "unavailable";
}
export interface LocalPage {
  items: LocalItem[];
  next?: string;
  partial: boolean;
}

const addressable = (id: string) => id === "task-board" || validDraftId(id);
export function draftPath(id: string) {
  if (!addressable(id)) throw Error("Invalid draft");
  return id === "task-board" ? "/" : "/?draft=" + id;
}

// Merge the two ordered key ranges before inspecting values. Some older
// projects were saved to GitHub without ever making a browser edit. Never
// run or restore project files or initiate a provider request to list them.
export async function localDrafts(current: string, after = ""): Promise<LocalPage> {
  // A blocked history store must not hide other readable local edits.
  // Never label a project as having no edits if its source was unreadable.
  let partial = false;
  const [source, projects] = await Promise.all([
    sourceIds(after),
    projectIds(after).catch((): string[] => {
      partial = true;
      return [];
    }),
  ]);
  const keys = Array.from(new Set([...source, ...projects])).sort();
  const items: LocalItem[] = [];
  for (const id of keys.slice(0, pageSize)) {
    if (current === id || !addressable(id)) continue;
    try {
      const summary = source.includes(id) ? await sourceSummary(id) : undefined;
      if (summary) items.push(summary);
      else if (projects.includes(id) && (await hasProject(id))) items.push({ id, kind: "project" });
    } catch {
      partial = true;
    }
  }
  return { items, partial, next: keys.length > pageSize ? keys[pageSize - 1] : undefined };
}
