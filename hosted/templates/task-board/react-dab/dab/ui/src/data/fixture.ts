import seed from "./seed.json" with { type: "json" };
import {
  emptyTask,
  fields,
  validStoredTask,
  type Board,
  type Client,
  type Command,
  type Field,
  type Receipt,
  type Task,
} from "./board.ts";

type Sample = { board: Board; nextId: number; receipts: Map<string, { key: string; receipt: Receipt }> };
export function sample(): Sample {
  const board = structuredClone(seed) as Board;
  board.tasks = board.tasks.map((t) => ({ ...emptyTask(t.projectId), ...t }));
  return { board, nextId: Math.max(...board.tasks.map((t) => t.id)) + 1, receipts: new Map() };
}

const positive = (value: number) => Number.isInteger(value) && value > 0 && value <= 2147483647;

// The browser inspector can supply the current validated model. An exported
// app uses its own generated field list. Both accept commands from board.ts.
export function fixture(
  state = sample(),
  notify?: (id: number) => void,
  schema: readonly Field[] = fields,
): Client {
  const { board, receipts } = state;
  const blank = emptyTask(0, schema);
  for (const row of board.tasks) {
    for (const field of schema) row[field.id] ??= null;
    for (const key of Object.keys(row)) if (!Object.hasOwn(blank, key)) delete row[key];
  }
  return {
    async read() {
      return structuredClone(board);
    },
    async write({ action, requestId, payload }: Command): Promise<Receipt> {
      const rejected = (code: Receipt["code"]): Receipt => ({ code, id: null, version: null });
      if (
        typeof requestId !== "string" ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId) ||
        !["create", "update", "delete"].includes(action) ||
        typeof payload !== "string" ||
        payload.length > 8192
      )
        return rejected("invalid_request");
      let data: Task;
      try {
        data = JSON.parse(payload);
      } catch {
        return rejected("invalid_request");
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) return rejected("invalid_request");
      if (
        action === "create"
          ? "id" in data || "version" in data
          : !positive(data.id) || !positive(data.version)
      )
        return rejected("invalid_request");
      const index = board.tasks.findIndex((t) => t.id === data.id);
      const id = action === "create" ? state.nextId : data.id;
      const version = (data.version || 0) + 1;
      const row: Task = { ...blank, ...data, id, version };
      if (action === "delete") {
        if (Object.keys(data).some((key) => key !== "id" && key !== "version"))
          return rejected("invalid_request");
      } else {
        // SQL keeps a newer column on an older app's update. Null clears
        // the column. Omitted base values still follow the base contract.
        if (action === "update" && index !== -1) {
          for (const { id: key } of schema) {
            if (!Object.hasOwn(data, key)) row[key] = board.tasks[index][key];
          }
        }
        if (
          !Object.hasOwn(data, "status") ||
          !Object.hasOwn(data, "priority") ||
          !validStoredTask(row, board, schema)
        )
          return rejected("invalid_request");
      }
      const key = action + payload;
      const rid = requestId.toLowerCase();
      const previous = receipts.get(rid);
      if (previous) return key === previous.key ? { ...previous.receipt } : rejected("request_id_conflict");
      if (action !== "create" && (index === -1 || board.tasks[index].version !== data.version))
        return rejected("version_conflict");
      if (action === "delete") board.tasks.splice(index, 1);
      else if (action === "create") {
        board.tasks.push(row);
        state.nextId++;
      } else board.tasks[index] = row;
      const receipt: Receipt = { code: "applied", id, version };
      receipts.set(rid, { key, receipt: { ...receipt } });
      notify?.(id);
      return receipt;
    },
  };
}
