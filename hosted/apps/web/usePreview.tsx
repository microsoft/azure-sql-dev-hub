import { useEffect, useRef, useState } from "react";
import { config } from "../config.ts";
import type { Files, PreviewMessage } from "../../packages/contracts/index.ts";
import { getModel, modelPath } from "../../packages/compiler/model.ts";
import { connect, type Mode, type Slot, type View } from "./bridge.ts";
import { createCompiler, type Bundle, type Problem, type Result } from "./compiler.ts";
import { appendActivity, type Activity } from "../../packages/preview-data/activity.ts";
import { note } from "./diagnostics.ts";

export function usePreview(files: Files, title = "Sample app") {
  const [mode, setMode] = useState<Mode>("interact");
  const [slot, setSlot] = useState<Slot>("card");
  const [view, setView] = useState<View>("board");
  const [activity, setActivity] = useState<Activity[]>([]);
  const clearActivity = () => setActivity([]);
  const [sampleEdits, setSampleEdits] = useState(0);
  const [frameKey, setFrameKey] = useState(0);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [bundle, setBundle] = useState<Bundle>();
  const [rendered, setRendered] = useState<Files>();
  const [shown, setShown] = useState<Bundle>();
  const [retry, setRetry] = useState(0);
  const bridge = useRef<ReturnType<typeof connect> | null>(null);
  const lastGood = useRef<Bundle | undefined>(undefined);
  const sent = useRef<Bundle | undefined>(undefined);
  const sequence = useRef(0);
  const job = useRef({ id: 0, files, when: performance.now() });
  const current = useRef(files);
  current.current = files;
  const compiler = useRef<ReturnType<typeof createCompiler> | null>(null);
  const watchdog = useRef(0);
  const detach = () => {
    clearActivity();
    setSampleEdits(0);
    compiler.current?.stop();
    bridge.current?.close();
    window.clearTimeout(watchdog.current);
    sent.current = undefined;
    // Retain the source for recovery, but a fresh frame must confirm its
    // own render. It must not start by executing a stale pending bundle.
    setBundle(undefined);
    setShown(undefined);
    setReady(false);
    setProblem(null);
  };
  const restart = () => {
    detach();
    setFrameKey((i) => i + 1);
    setRetry((i) => i + 1);
    note("recover", "retry");
  };
  const onResult = (result: Result) => {
    if (result.id !== job.current.id || current.current !== job.current.files) return;
    if ("problem" in result) {
      setProblem(result.problem);
      note("compile", "fail", result.problem.file ? "syntax" : "runtime");
    } else {
      setBundle(result);
      note("compile", "pass", "none", performance.now() - job.current.when);
    }
  };
  useEffect(() => {
    compiler.current = createCompiler(onResult);
    return () => {
      compiler.current?.stop();
      bridge.current?.close();
      window.clearTimeout(watchdog.current);
    };
  }, []);
  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(
      () => {
        const when = performance.now();
        try {
          getModel(files);
          const id = compiler.current!.compile(files);
          job.current = { id, files, when };
        } catch (e) {
          setProblem({
            message: e instanceof Error ? e.message : "Check the model.",
            file: modelPath,
            line: 1,
            column: 1,
          });
          note("compile", "fail", "validation");
        }
      },
      job.current.id === 0 ? 0 : 180,
    );
    return () => window.clearTimeout(timer);
  }, [files, paused, retry]);

  const load = (next: Bundle) => {
    clearActivity();
    sent.current = next;
    setShown(undefined);
    bridge.current?.send({ v: 1, type: "load", buildId: ++sequence.current, css: next.css, js: next.js });
    window.clearTimeout(watchdog.current);
    watchdog.current = window.setTimeout(() => {
      setProblem({
        message: "The preview is taking too long. Restart it or undo the latest edit.",
        file: "",
        line: 0,
        column: 0,
      });
      note("render", "fail", "timeout");
    }, 15000);
  };
  useEffect(() => {
    if (ready && bundle && !paused) load(bundle);
  }, [ready, bundle, paused]);
  useEffect(() => {
    if (ready) bridge.current?.send({ v: 1, type: "setMode", mode });
  }, [mode, ready]);
  useEffect(() => {
    if (ready || paused) return;
    const timer = window.setTimeout(
      () =>
        setProblem({
          message: "Preview host unavailable. Check its address and restart.",
          line: 0,
          column: 0,
          file: "",
        }),
      12000,
    );
    return () => window.clearTimeout(timer);
  }, [ready, paused, frameKey]);

  function receive(msg: PreviewMessage) {
    switch (msg.type) {
      case "ready":
        setReady(true);
        break;
      case "selection":
        setSlot(msg.slotId);
        break;
      case "route":
        setView(msg.route);
        break;
      case "request":
        setActivity((rows) => appendActivity(rows, msg));
        break;
      case "fixture.changed":
        setSampleEdits((n) => n + 1);
        break;
      case "rendered":
        if (msg.buildId !== sequence.current || !sent.current) break;
        window.clearTimeout(watchdog.current);
        setShown(sent.current);
        if (sent.current.id === job.current.id && job.current.files === current.current) {
          lastGood.current = sent.current;
          setRendered(job.current.files);
          setProblem(null);
          note("render", "pass", "none", performance.now() - job.current.when);
        }
        break;
      case "error": {
        window.clearTimeout(watchdog.current);
        setShown(undefined);
        setProblem({ file: msg.file, line: msg.line, column: msg.column, message: msg.message });
        note("render", "fail", "runtime");
        const previous = lastGood.current;
        const failed = sent.current;
        sent.current = undefined;
        if (previous && failed && previous !== failed) {
          // Use a new monotonic wire ID for the fallback. This is a stale
          // display and cannot satisfy checks for the failed revision.
          setBundle(previous);
        }
        break;
      }
    }
  }
  function navigate(route: View) {
    setView(route);
    bridge.current?.send({ v: 1, type: "navigate", route });
  }
  function reset() {
    clearActivity();
    setSampleEdits(0);
    bridge.current?.send({ v: 1, type: "fixtures.reset" });
    note("reset", "pass");
  }
  function pause() {
    if (!paused) {
      detach();
      setPaused(true);
    } else {
      setPaused(false);
      restart();
    }
  }
  const frame = paused ? (
    <div className="center">
      <p>Preview paused</p>
      <button onClick={pause}>Resume preview</button>
    </div>
  ) : (
    <iframe
      key={frameKey}
      title={title}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      src={config.preview + "/"}
      onLoad={(event) => {
        bridge.current?.close();
        clearActivity();
        setSampleEdits(0);
        window.clearTimeout(watchdog.current);
        sent.current = undefined;
        setReady(false);
        setShown(undefined);
        bridge.current = connect(event.currentTarget, mode, receive);
      }}
    />
  );
  const healthy = ready && !!shown && shown === lastGood.current && rendered === files && !problem && !paused;
  return {
    frame,
    mode,
    setMode,
    slot,
    setSlot,
    view,
    navigate,
    sampleEdits,
    activity,
    clearActivity,
    reset,
    problem,
    paused,
    pause,
    restart,
    healthy,
    lastRendered: rendered,
    hasPreview: !!shown,
    loading: !paused && !problem && !healthy,
  };
}

export type Preview = ReturnType<typeof usePreview>;
