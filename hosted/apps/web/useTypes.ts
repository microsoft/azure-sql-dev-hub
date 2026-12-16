import { useState, useRef, useEffect } from "react";
import { uiFiles, type Findings } from "../../packages/compiler/typecheck.ts";
import type { Files } from "../../packages/contracts/index.ts";
import type { TypeResult } from "./typescript.worker.ts";
import { note } from "./diagnostics.ts";

type State =
  | { status: "ready" | "model" | "running" | "stopped" }
  | { status: "failed"; reason: "network" | "integrity" | "unavailable" | "timeout" }
  | { status: "done"; findings: Findings };

export function useTypes(files: Files, modelError: boolean) {
  const [result, setResult] = useState<{ files: Files; outcome: State }>();
  const current = useRef(files);
  current.current = files;
  const job = useRef<{ source: Files; stop: () => void }>();
  useEffect(() => {
    setResult((r) => (r?.files === files ? r : undefined));
    return () => {
      if (job.current?.source === files) job.current.stop();
    };
  }, [files]);
  function run() {
    if (modelError || job.current) return;
    const start = performance.now();
    let worker: Worker | undefined;
    let timer = 0;
    let active = true;
    function finish(outcome: State) {
      if (!active) return;
      active = false;
      window.clearTimeout(timer);
      worker?.terminate();
      job.current = undefined;
      const elapsed = performance.now() - start;
      if (outcome.status === "stopped" || current.current !== files)
        note("typeCheck", "cancel", "none", elapsed);
      else if (outcome.status === "failed") note("typeCheck", "fail", outcome.reason, elapsed);
      else if (outcome.status === "done") {
        const errors = outcome.findings.total > 0;
        note("typeCheck", errors ? "fail" : "pass", errors ? "validation" : "none", elapsed);
      }
      if (current.current === files) setResult({ files, outcome });
    }
    const unavailable = () => finish({ status: "failed", reason: "unavailable" });
    job.current = { source: files, stop: () => finish({ status: "stopped" }) };
    setResult({ files, outcome: { status: "running" } });
    try {
      worker = new Worker("/workers/typescript.js", { name: "board-types" });
      worker.onmessage = ({ data }: MessageEvent<TypeResult>) => {
        if ("findings" in data) finish({ status: "done", findings: data.findings });
        else finish({ status: "failed", reason: data.failure });
      };
      worker.onmessageerror = unavailable;
      worker.onerror = (event) => {
        event.preventDefault();
        unavailable();
      };
      timer = window.setTimeout(() => finish({ status: "failed", reason: "timeout" }), 30000);
      worker.postMessage(uiFiles(files));
    } catch {
      unavailable();
    }
  }
  const state: State = modelError
    ? { status: "model" }
    : result?.files === files
      ? result.outcome
      : { status: "ready" };
  return { state, run, stop: () => job.current?.stop() };
}
