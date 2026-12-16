import { useEffect, useMemo, useRef, useState } from "react";
import type { Files } from "../../packages/contracts/index.ts";
import type { Binding } from "../../packages/compiler/bindings.ts";
import type { Inspect } from "./typescript.worker.ts";
import type { Slot } from "./bridge.ts";
import { components } from "./agent-context.ts";
import { note } from "./diagnostics.ts";

const slots: Slot[] = ["card", "editor", "header"];
interface Report {
  source: Inspect["entries"];
  bindings?: Binding[];
}

export function useBindings(base: Files, files: Files) {
  const card = files[components.card.path],
    editor = files[components.editor.path],
    header = files[components.header.path];
  const [attempt, refresh] = useState(0);
  const source = useMemo(() => {
    const text = { card, editor, header };
    return slots
      .filter((slot) => text[slot] !== base[components[slot].path])
      .map((slot) => ({ slot, text: text[slot] }));
  }, [base, card, editor, header, attempt]);
  const [report, complete] = useState<Report>();
  const [custom, keep] = useState<Partial<Record<Slot, string>>>({});
  const worker = useRef<Worker>();
  const seq = useRef(0);
  useEffect(() => {
    const id = ++seq.current;
    let timer = 0;
    let active = true;
    function stop() {
      worker.current?.terminate();
      worker.current = undefined;
    }
    function done(bindings?: Binding[]) {
      if (!active) return;
      active = false;
      window.clearTimeout(timer);
      complete({ source, bindings });
      if (!bindings) {
        stop();
        note("bindingCheck", "fail", "unavailable");
      } else {
        timer = window.setTimeout(stop, 30000);
      }
    }
    if (!source.length) {
      stop();
      complete(undefined);
      return;
    }
    // A name selects a separate instance of Monaco's bundled parser. An old
    // message is never interpreted as instructions for a later edit.
    timer = window.setTimeout(() => {
      try {
        const current = (worker.current ??= new Worker("/workers/typescript.js", { name: "board-bindings" }));
        current.onmessage = ({ data }: MessageEvent<Pick<Report, "bindings"> & { id: number }>) => {
          if (data.id === id) done(data.bindings);
        };
        current.onerror = (event) => {
          event.preventDefault();
          done();
        };
        current.onmessageerror = () => done();
        current.postMessage({ id, entries: source } satisfies Inspect);
        timer = window.setTimeout(() => done(), 10000);
      } catch {
        done();
      }
    }, 280);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (worker.current) {
        worker.current.onmessage = null;
        worker.current.onerror = null;
        worker.current.onmessageerror = null;
      }
    };
  }, [source]);
  useEffect(() => () => worker.current?.terminate(), []);
  const checked = report?.source === source;
  const issues = checked
    ? (report.bindings || []).filter((b) => b.state === "missing" || b.state === "custom")
    : [];
  const kept = (slot: Slot) => custom[slot] === files[components[slot].path];
  return {
    pending: source.length > 0 && !checked,
    unavailable: checked && !report.bindings,
    issues,
    kept,
    accept(slot: Slot) {
      keep((previous) => ({ ...previous, [slot]: files[components[slot].path] }));
    },
    retry: () => refresh((i) => i + 1),
  };
}
