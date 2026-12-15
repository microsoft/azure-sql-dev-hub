import { is, type PreviewMessage } from "../../packages/contracts/index.ts";

export type View = Extract<PreviewMessage, { type: "navigate" }>["route"];
export type Mode = "interact" | "select";
export type Slot = Extract<PreviewMessage, { type: "selection" }>["slotId"];

export function connect(frame: HTMLIFrameElement, mode: Mode, deliver: (message: PreviewMessage) => void) {
  const challenge = crypto.randomUUID();
  const message = { v: 1, type: "init", challenge, mode } as const;
  let port: MessagePort | undefined;
  let open = false;
  let windowStart = 0;
  let count = 0;
  function accept(event: MessageEvent<unknown>) {
    if (port || event.source !== frame.contentWindow || event.origin !== "null") return;
    if (
      !is("PreviewMessage", event.data) ||
      event.data.type !== "ready" ||
      event.data.challenge !== challenge
    )
      return;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (performance.now() - windowStart > 1000) {
        windowStart = performance.now();
        count = 0;
      }
      if (++count > 50 || !is("PreviewMessage", data)) return;
      if (data.type === "ready") {
        if (data.challenge !== challenge || open) return;
        open = true;
      }
      if (
        open &&
        ["ready", "rendered", "error", "selection", "request", "route", "fixture.changed"].includes(data.type)
      )
        deliver(data);
    };
    frame.contentWindow?.postMessage(message, "*", [channel.port2]);
    window.removeEventListener("message", accept);
  }
  window.addEventListener("message", accept);
  // The opaque sandbox has a null origin. Transfer authority only after
  // matching the exact WindowProxy and our fresh, single-use challenge.
  frame.contentWindow?.postMessage(message, "*");
  return {
    send(value: PreviewMessage) {
      if (open && is("PreviewMessage", value)) port?.postMessage(value);
    },
    close() {
      window.removeEventListener("message", accept);
      open = false;
      port?.close();
    },
  };
}
