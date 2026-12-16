import type { Files } from "../../packages/contracts/index.ts";

export interface Problem {
  message: string;
  file: string;
  line: number;
  column: number;
}
export interface Bundle {
  id: number;
  js: string;
  css: string;
}
export type Result = Bundle | { id: number; problem: Problem };

export function createCompiler(onResult: (result: Result) => void) {
  let worker: Worker | undefined;
  let timer = 0;
  let latest = 0;
  function stop() {
    window.clearTimeout(timer);
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    }
    worker = undefined;
  }
  function fail(message: string) {
    stop();
    onResult({ id: latest, problem: { file: "", line: 1, column: 1, message } });
  }
  function compile(files: Files) {
    if (!worker) {
      worker = new Worker("/workers/compile.js");
      worker.onmessage = (event: MessageEvent<Result>) => {
        if (event.data.id !== latest) return;
        window.clearTimeout(timer);
        onResult(event.data);
      };
      worker.onerror = () => fail("The compiler stopped. Try building again.");
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(
      () => fail("The build took too long. Try again or undo your last change."),
      30000,
    );
    worker.postMessage({ files, id: ++latest });
    return latest;
  }
  return { compile, stop };
}
