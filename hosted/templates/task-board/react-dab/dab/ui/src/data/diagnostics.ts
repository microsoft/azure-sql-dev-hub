import type { Client, Receipt } from "./board.ts";
import { BoardError } from "./runtime.ts";

const issues = ["access", "allowance", "waking", "rate", "offline", "limit"] as const;
const receipts = [
  "applied",
  "access_denied",
  "version_conflict",
  "request_id_conflict",
  "invalid_request",
] as const;
const delays = ["<1s", "1-5s", "5-15s", "15-30s", "30-90s", "90s+"] as const;
export type Outcome = (typeof issues)[number] | Receipt["code"] | "loaded" | "invalid_response" | "unknown";
type Activity = Readonly<{
  operation: "read" | "write";
  result: Outcome;
  duration: (typeof delays)[number];
  waited: boolean;
}>;

function failure(error: unknown): Outcome {
  if (!(error instanceof BoardError)) return "unknown";
  if (error.code === "read") return "invalid_response";
  return issues.find((value) => value === error.code) ?? "unknown";
}

// The app owner can inspect or download this page's event list. Never pass the
// command, API result, request identity, exception or URL to the event buffer.
export function diagnostics(client: Client, now = () => performance.now()) {
  let events: readonly Activity[] = Object.freeze([]);
  let generation = 0;
  const listeners = new Set<() => void>();
  function publish(next: Activity[]) {
    events = Object.freeze(next);
    for (const update of listeners) {
      // A broken support panel cannot change the outcome of a write.
      try {
        update();
      } catch {}
    }
  }
  function begin(operation: Activity["operation"]) {
    const token = generation,
      start = now();
    return (result: Outcome, waited = false) => {
      if (token !== generation) return;
      const elapsed = now() - start;
      const duration =
        delays[[1000, 5000, 15000, 30000, 90000].findIndex((limit) => elapsed < limit)] ?? "90s+";
      publish([...events.slice(-31), Object.freeze({ operation, result, duration, waited })]);
    };
  }
  const observed: Client = {
    async read(onWake) {
      const finish = begin("read");
      let waited = false;
      try {
        const board = await client.read(() => {
          waited = true;
          onWake?.();
        });
        finish("loaded", waited);
        return board;
      } catch (e) {
        finish(failure(e), waited);
        throw e;
      }
    },
    async write(command) {
      const finish = begin("write");
      try {
        const receipt = await client.write(command);
        finish(receipts.find((code) => code === receipt.code) ?? "unknown");
        return receipt;
      } catch (e) {
        finish(failure(e));
        throw e;
      }
    },
  };
  return {
    client: observed,
    snapshot: () => events,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear() {
      generation++;
      publish([]);
    },
    report(localSql: boolean, verify: boolean) {
      return (
        JSON.stringify(
          {
            schema: 1,
            environment: localSql ? "local-sql" : "app",
            screen: verify ? "verify" : "board",
            events,
          },
          null,
          2,
        ) + "\n"
      );
    },
  };
}
