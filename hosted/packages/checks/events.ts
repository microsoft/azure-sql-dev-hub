// The same allowlist is enforced before collection and on ingestion. No
// arbitrary dimensions, stack traces, source, account or project identifiers.
const actions = [
  "open",
  "package",
  "previewHost",
  "editPreview",
  "compile",
  "render",
  "previewReady",
  "firstEdit",
  "exampleReview",
  "exampleApplied",
  "firstEditReady",
  "workspaceError",
  "ideaOpen",
  "ideaReview",
  "ideaSave",
  "ideaExport",
  "ideaHandoff",
  "saveReview",
  "starterReviewed",
  "starterUpdated",
  "desktopExport",
  "releaseSource",
  "releaseExport",
  "zipReview",
  "draftRestored",
  "draftList",
  "draftCopy",
  "draftNew",
  "draftOpen",
  "previewBackup",
  "previewRepair",
  "bindingCheck",
  "bindingRestore",
  "typeCheck",
  "saveTypeCheck",
  "typeSuggestion",
  "proposalTypeCheck",
  "baseTypeCheck",
  "bindingCustom",
  "codespaces",
  "saved",
  "checksPassed",
  "verificationJob",
  "workflowSteps",
  "taskCommitted",
  "taskSubmitted",
  "taskJob",
  "taskHandoff",
  "prSearch",
  "prActivity",
  "prReviewed",
  "prMerged",
  "azureReview",
  "deployApproved",
  "deploymentJob",
  "activeRelease",
  "visitorCheck",
  "reviewEvent",
  "resourceRemoved",
  "environmentClosed",
  "consent",
  "edit",
  "field",
  "fieldTrace",
  "fieldSource",
  "fieldQuery",
  "sampleCommand",
  "sampleQuery",
  "samplePage",
  "sampleCheck",
  "fieldImpact",
  "fieldDisplay",
  "undo",
  "redo",
  "draft",
  "export",
  "reset",
  "design",
  "data",
  "api",
  "code",
  "editorLoad",
  "editorWorker",
  "quickOpen",
  "findText",
  "copyPath",
  "definition",
  "format",
  "formatApplied",
  "changes",
  "project",
  "save",
  "auth",
  "verify",
  "proposal",
  "agent",
  "azureAuth",
  "azureDisconnect",
  "subscriptions",
  "preflight",
  "review",
  "identity",
  "trust",
  "dispatch",
  "access",
  "releaseStatus",
  "admission",
  "activate",
  "probe",
  "receipt",
  "resources",
  "revoke",
  "stop",
  "start",
  "remove",
  "cancelRun",
  "deploy",
  "rollback",
  "cleanup",
  "sql",
  "disconnect",
  "support",
  "recover",
  "worker",
] as const;
const results = [
  "start",
  "pass",
  "fail",
  "cancel",
  "blocked",
  "retry",
  "conflict",
  "manual",
  "simulated",
] as const;
const causes = [
  "none",
  "integrity",
  "unsupported",
  "quota",
  "unavailable",
  "denied",
  "expired",
  "invalid",
  "stale",
  "timeout",
  "syntax",
  "runtime",
  "validation",
  "offline",
  "drift",
  "policy",
  "rate",
  "grants",
  "capacity",
  "network",
  "waking",
  "allowance",
  "account",
  "approval",
  "partial",
  "unknown",
] as const;
export type Action = (typeof actions)[number];
export type Result = (typeof results)[number];
export type Cause = (typeof causes)[number];
export interface Metric {
  v: 1;
  action: Action;
  result: Result;
  cause: Cause;
  durationMs: number;
  build: string;
}

// Keep exact local timing available for troubleshooting. The opt-in stream
// only receives the rounded upper limit and cannot carry a local clock.
const bounds = [
  0, 10, 25, 50, 100, 200, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000, 15000, 30000, 60000, 90000,
  120000, 180000, 300000, 600000, 900000, 1800000, 3600000,
];
export function durationBucket(milliseconds: number) {
  return bounds.find((bound) => milliseconds <= bound) ?? 3600000;
}
export function productMetric(m: Metric): Metric {
  return {
    v: 1,
    action: m.action,
    result: m.result,
    cause: m.cause,
    durationMs: durationBucket(m.durationMs),
    build: m.build,
  };
}

export function isMetric(input: unknown): input is Metric {
  if (!input || typeof input !== "object") return false;
  const m = input as Metric;
  return (
    Object.keys(m).sort().join(",") === "action,build,cause,durationMs,result,v" &&
    m.v === 1 &&
    actions.includes(m.action) &&
    results.includes(m.result) &&
    causes.includes(m.cause) &&
    typeof m.build === "string" &&
    /^[A-Za-z0-9._-]{1,48}$/.test(m.build) &&
    Number.isInteger(m.durationMs) &&
    m.durationMs >= 0 &&
    m.durationMs <= 3600000
  );
}

export function recorder(
  build: string,
  sink?: (m: Metric) => void,
  now: () => number = () => performance.now(),
) {
  const start = now();
  const buffer: Array<Metric & { elapsedMs: number }> = [];
  function note(action: Action, result: Result, cause: Cause = "none", durationMs = 0) {
    const data: Metric = {
      v: 1,
      action,
      result,
      cause,
      durationMs: Math.min(3600000, Math.max(0, Math.round(durationMs))),
      build,
    };
    if (!isMetric(data)) return;
    buffer.push({ ...data, elapsedMs: Math.round(now() - start) });
    if (buffer.length > 100) buffer.shift();
    try {
      sink?.(productMetric(data));
    } catch {
      /* Metrics must not interrupt an edit. */
    }
  }
  return { note, records: () => buffer.map((d) => ({ ...d })) };
}
