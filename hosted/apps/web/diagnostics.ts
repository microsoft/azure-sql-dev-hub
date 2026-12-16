import { config } from "../config.ts";
import { productMetric, recorder, type Action, type Metric } from "../../packages/checks/events.ts";
import { release } from "../../packages/contracts/index.ts";

import { active, type Run } from "../../packages/github/actions.ts";

let optedIn = false;
let sentStartup = false;
export const sharingMetrics = () => optedIn;
export function shareMetrics(value: boolean) {
  optedIn = value && config.diagnostics;
  if (optedIn && !sentStartup) {
    sentStartup = true;
    for (const event of diagnostics.records())
      if (["previewReady", "firstEdit", "firstEditReady"].includes(event.action)) send(productMetric(event));
  }
  note("consent", optedIn ? "pass" : "cancel");
}
function send(metric: Metric) {
  if (!optedIn) return;
  void fetch("/api/metrics", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(metric),
    keepalive: true,
  }).catch(() => {});
}
export const diagnostics = recorder(config.build, send);
export const note = diagnostics.note;
export function milestone(action: Action, duration = 0) {
  note(action, config.simulation ? "simulated" : "pass", "none", duration);
}
// Record the first terminal observation of each job attempt. A successful
// status refresh may still be a failed job. No ID leaves the local journal.
export function jobResult(previous: Run | undefined, next: Run | undefined) {
  if (!next?.id || active(next)) return;
  if (previous?.id === next.id && previous.attempt === next.attempt && !active(previous)) return;
  const action = next.kind === "verify" ? "verificationJob" : "deploymentJob";
  const elapsed = next.requestedAt ? Date.parse(next.observedAt) - Date.parse(next.requestedAt) : 0;
  if (next.result === "passed") {
    milestone(action, elapsed);
    if (next.kind === "verify") milestone("checksPassed");
  } else note(action, next.result === "cancelled" ? "cancel" : "fail", "none", elapsed);
}
// Restrict unattended error capture to a category. Neither the Error object
// nor its message, filename, stack, rejected promise or URL is inspected.
export function monitorFailures() {
  let budget = 5;
  const report = () => {
    if (budget > 0) {
      budget--;
      note("workspaceError", "fail", "runtime");
    }
  };
  window.addEventListener("error", report);
  window.addEventListener("unhandledrejection", report);
}

export function download(file: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export function supportFile(profile: "board" | "brief" = "board") {
  note("support", "pass");
  download(
    new Blob(
      [
        JSON.stringify(
          {
            version: 1,
            ...(profile === "board" ? { release } : { profile: "project-brief" }),
            build: config.build,
            simulation: config.simulation,
            events: diagnostics.records(),
          },
          null,
          2,
        ),
      ],
      {
        type: "application/json",
      },
    ),
    "workspace-diagnostics.json",
  );
}
