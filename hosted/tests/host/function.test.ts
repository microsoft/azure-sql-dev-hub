import { test } from "node:test";
import { resolve } from "node:path";
import { exerciseWorker } from "./worker.ts";

test("Node Functions host enforces state and collects only bounded metrics", { timeout: 90000 }, () =>
  exerciseWorker(resolve("services/auth")),
);
