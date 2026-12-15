import { config } from "../config.ts";
import { recorder } from "../../packages/checks/events.ts";

let optedIn = false;
export const sharingMetrics = () => optedIn;
export function shareMetrics(value: boolean) {
  optedIn = value && config.diagnostics;
}
export const diagnostics = recorder(config.build, (metric) => {
  if (!optedIn) return;
  void fetch("/api/metrics", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(metric),
    keepalive: true,
  }).catch(() => {});
});
export const note = diagnostics.note;

export function download(file: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export function supportFile() {
  note("support", "pass");
  download(
    new Blob([JSON.stringify({ version: 1, events: diagnostics.records() }, null, 2)], {
      type: "application/json",
    }),
    "workspace-diagnostics.json",
  );
}
