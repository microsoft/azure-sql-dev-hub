import seed from "./seed.json" with { type: "json" };
import {
  emptyTask,
  fields,
  validTask,
  type Board,
  type Client,
  type Command,
  type Receipt,
  type Task,
} from "./board.ts";

type Sample = { board: Board; nextId: number; receipts: Map<string, { key: string; receipt: Receipt }> };
export function sample(): Sample {
  const board = structuredClone(seed) as Board;
  board.tasks = board.tasks.map((t) => ({ ...emptyTask(t.projectId), ...t }));
  return { board, nextId: Math.max(...board.tasks.map((t) => t.id)) + 1, receipts: new Map() };
}

export function fixture(state = sample(), notify?: (id: number) => void): Client {
  const { board, receipts } = state;
  for (const row of board.tasks) {
    for (const field of fields) row[field.id] ??= null;
    for (const key of Object.keys(row)) if (!Object.hasOwn(emptyTask(1), key)) delete row[key];
  }
  return {
    async read() {
      return structuredClone(board);
    },
    async write({ action, requestId, payload }: Command): Promise<Receipt> {
      const rejected = (code: Receipt["code"]): Receipt => ({ code, id: null, version: null });
      const key = action + payload;
      const previous = receipts.get(requestId);
      if (previous) return key === previous.key ? previous.receipt : rejected("request_id_conflict");
      if (
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId) ||
        !["create", "update", "delete"].includes(action) ||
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
          : !Number.isInteger(data.id) || data.id < 1 || !Number.isInteger(data.version) || data.version < 1
      )
        return rejected("invalid_request");
      const index = board.tasks.findIndex((t) => t.id === data.id);
      if (action !== "create" && (index === -1 || board.tasks[index].version !== data.version))
        return rejected("version_conflict");
      const id = action === "create" ? state.nextId : data.id;
      const version = (data.version || 0) + 1;
      if (action === "delete") board.tasks.splice(index, 1);
      else {
        const row = { ...emptyTask(0), ...data, id, version };
        if (!validTask(row, board)) return rejected("invalid_request");
        if (action === "create") {
          board.tasks.push(row);
          state.nextId++;
        } else board.tasks[index] = row;
      }
      const receipt: Receipt = { code: "applied", id, version };
      receipts.set(requestId, { key, receipt });
      notify?.(id);
      return receipt;
    },
  };
}
