import { config } from "../config.ts";
import { is, type PreviewMessage } from "../../packages/contracts/index.ts";

type Mode = "select" | "interact";
let mode: Mode = "interact";
let challenge: string | undefined;
let port: MessagePort | undefined;
let lastBuild = 0;
let attempt = 0;
let failed = false;
let observer: MutationObserver | undefined;
let saved: Extract<PreviewMessage, { type: "load" }> | undefined;

function send(message: PreviewMessage) {
  if (is("PreviewMessage", message)) port?.postMessage(message);
}

function storage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.get(String(key)) ?? null;
    },
    removeItem(key) {
      map.delete(String(key));
    },
    setItem(key, value) {
      if (map.size < 100 && String(value).length < 4096) map.set(String(key), String(value));
    },
  };
}

// Opaque origins throw on storage access. This shim is deliberately short lived.
for (const name of ["localStorage", "sessionStorage"]) {
  try {
    Object.defineProperty(window, name, { value: storage() });
  } catch {
    /* Storage is optional. */
  }
}
const appStyle = document.createElement("style");
const selectStyle = document.createElement("style");
document.head.append(appStyle, selectStyle);
function setMode(next: Mode) {
  mode = next;
  selectStyle.textContent =
    mode === "select"
      ? "[data-slot]:hover{outline:2px solid #0f6cbd!important;cursor:crosshair!important;outline-offset:-2px}"
      : "";
}

function problem(reason: unknown) {
  if (failed) return;
  failed = true;
  observer?.disconnect();
  const text = reason instanceof Error ? reason.message : "The preview stopped.";
  send({ v: 1, type: "error", message: text.slice(0, 400), file: "", line: 0, column: 0 });
}
window.addEventListener("error", (event) => problem(event.error));
window.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  problem(event.reason);
});

async function load(input: Extract<PreviewMessage, { type: "load" }>, reset = false) {
  const start = performance.now();
  const { buildId, js, css } = input;
  if (buildId < lastBuild) return;
  lastBuild = buildId;
  const run = ++attempt;
  failed = false;
  observer?.disconnect();
  const url = URL.createObjectURL(new Blob([js], { type: "text/javascript" }));
  try {
    const app = window as Window & { unmountBoard?: () => void; boardSample?: unknown };
    app.unmountBoard?.();
    if (reset) delete app.boardSample;
    const root = document.createElement("div");
    root.id = "root";
    document.body.replaceChildren(root);
    appStyle.textContent = css;
    await import(url);
    if (run !== attempt || failed) return;
    // Animation frames are suspended for hidden iframes, for example while
    // editing the data model. Observe the mount itself instead.
    const complete = () => {
      if (run !== attempt || failed) return;
      if (!root.childElementCount) {
        problem(new Error("The app rendered an empty screen."));
        return;
      }
      saved = input;
      send({ v: 1, type: "rendered", buildId, ms: Math.round(performance.now() - start) });
    };
    if (root.childElementCount) complete();
    else {
      const pending = new MutationObserver(() => {
        pending.disconnect();
        complete();
      });
      observer = pending;
      pending.observe(root, { childList: true });
    }
  } catch (error) {
    if (run === attempt) problem(error);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function receive(event: MessageEvent<unknown>) {
  const message = event.data;
  if (!is("PreviewMessage", message)) return;
  switch (message.type) {
    case "load":
      void load(message);
      break;
    case "fixtures.reset":
      if (saved) void load(saved, true);
      break;
    case "navigate":
      window.dispatchEvent(new CustomEvent("board:navigate", { detail: message.route }));
      break;
    case "setMode":
      setMode(message.mode);
      break;
    case "highlight":
      document.querySelector<HTMLElement>('[data-slot="' + message.slotId + '"]')?.focus();
      break;
  }
}
window.addEventListener("message", (event) => {
  if (port || event.source !== parent || event.origin !== config.workspace || parent === window) return;
  const msg: unknown = event.data;
  if (!is("PreviewMessage", msg) || msg.type !== "init") return;
  if (!challenge && event.ports.length === 0) {
    challenge = msg.challenge;
    parent.postMessage({ v: 1, type: "ready", challenge }, config.workspace);
  } else if (challenge === msg.challenge && event.ports.length === 1) {
    port = event.ports[0];
    port.onmessage = receive;
    setMode(msg.mode);
    send({ v: 1, type: "ready", challenge });
  }
});
document.addEventListener(
  "click",
  (event) => {
    if (mode !== "select") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const slot = (event.target as Element).closest<HTMLElement>("[data-slot]")?.dataset.slot;
    if (slot === "header" || slot === "card" || slot === "editor") {
      send({ v: 1, type: "selection", slotId: slot, modelId: slot === "header" ? "businessName" : "tasks" });
    }
  },
  true,
);
document.addEventListener("submit", (event) => event.preventDefault());
window.addEventListener("board:changed", (event) => {
  send({ v: 1, type: "fixture.changed", entity: "tasks", id: (event as CustomEvent).detail });
});
window.addEventListener("board:request", (event) => {
  const message: unknown = (event as CustomEvent).detail;
  if (is("PreviewMessage", message) && message.type === "request") send(message);
});
window.addEventListener("board:route", (event) => {
  send({ v: 1, type: "route", route: (event as CustomEvent).detail });
});
