import type { Files } from "../../packages/contracts/index.ts";
import { changedPaths } from "../../packages/contracts/integrity.ts";

export interface History {
  past: Files[];
  present: Files;
  future: Files[];
  key?: string;
  at?: number;
}
export type Change = { type: "undo" | "redo" } | { type: "apply"; next: Files; key?: string; at: number };

export function update(history: History, action: Change): History {
  const { past, present, future } = history;
  if (action.type === "apply") {
    if (!changedPaths(present, action.next).length) return history;
    const group = action.key && action.key === history.key && action.at - (history.at ?? 0) < 650;
    return {
      past: group ? past : [...past.slice(-39), present],
      present: action.next,
      future: [],
      key: action.key,
      at: action.at,
    };
  }
  if (action.type === "undo" && past.length)
    return { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] };
  if (action.type === "redo" && future.length)
    return { past: [...past, present], present: future[0], future: future.slice(1) };
  return history;
}
