import type { PreviewMessage } from "../contracts/index.ts";
import type { Client, Receipt } from "../../templates/task-board/react-dab/dab/ui/src/data/board.ts";
import type { Endpoint, Example } from "./index.ts";

export type Exchange = Extract<PreviewMessage, { type: "request" }>;
const statusFor: Record<Receipt["code"], number> = {
  applied: 200,
  invalid_request: 400,
  access_denied: 403,
  version_conflict: 409,
  request_id_conflict: 409,
};

// The fixture reads a single snapshot. Show the three equivalent client
// calls in deployed order. Map a receipt to the API panel's illustrative
// client status, never to a claim about a DAB response on the wire.
export function observe(client: Client, report: (event: Exchange) => void): Client {
  function record(method: Exchange["method"], path: Exchange["path"], status: number) {
    try {
      report({ v: 1, type: "request", method, path, status });
    } catch {
      // A broken activity display cannot turn a completed write into a retry.
    }
  }
  return {
    async read(onWake) {
      const result = await client.read(onWake);
      for (const endpoint of ["/api/projects", "/api/members", "/api/tasks"] as const)
        record("GET", endpoint, 200);
      return result;
    },
    async write(command) {
      const receipt = await client.write(command);
      record("POST", "/api/task-commands", statusFor[receipt.code]);
      return receipt;
    },
  };
}

export interface Activity {
  index: number;
  entity: Endpoint;
  method: Exchange["method"];
  status: number;
  example: Example;
}

const examples = new Map<number, Example>([
  [200, "Success"],
  [400, "Validation"],
  [403, "Forbidden"],
  [409, "Conflict"],
]);
export const activityLimit = 24;
export function appendActivity(previous: Activity[], message: Exchange): Activity[] {
  // The port has validated the protocol. Accept only the combinations the
  // sample client can produce. Rows are display hints from an untrusted frame.
  const entity = message.path.slice(5) as Endpoint;
  const example = examples.get(message.status);
  if (
    !example ||
    (message.method === "POST") !== (entity === "task-commands") ||
    (message.method === "GET" && message.status !== 200)
  )
    return previous;
  const row = {
    index: (previous[0]?.index ?? 0) + 1,
    entity,
    method: message.method,
    status: message.status,
    example,
  };
  return [row, ...previous.slice(0, activityLimit - 1)];
}
