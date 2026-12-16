import type { Revision } from "../../packages/github/repository.ts";

// Always render as plain text in the local workspace. This may contain the
// owner's private request, so don't use it in links, event labels or logs.
export function taskTitle(saved: Revision) {
  const goal = saved.files["BRIEF.md"]?.match(/^## Goal\n\n([^\n]+)/mu)?.[1].trim();
  if (!goal) return "";
  const chars = Array.from(goal);
  return chars.length <= 150 ? goal : chars.slice(0, 149).join("").trimEnd() + "…";
}
