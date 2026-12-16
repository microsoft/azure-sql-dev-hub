import type { Action, Metric, Result } from "./events.ts";

export const areas = {
  workspace: "Workspace",
  preview: "Preview and code",
  storage: "Drafts and downloads",
  github: "GitHub and checks",
  agent: "Agent and review",
  azure: "Azure and cleanup",
};
export type Area = keyof typeof areas;

// Labels refer only to the fixed diagnostic codes. Never interpolate an
// exception, a resource identifier or a value supplied by an app.
export const steps = {
  open: ["workspace", "Open workspace"],
  package: ["workspace", "Check starter"],
  previewHost: ["preview", "Connect to preview"],
  editPreview: ["preview", "Update after edit"],
  compile: ["preview", "Compile preview"],
  render: ["preview", "Render preview"],
  previewReady: ["preview", "First preview"],
  firstEdit: ["preview", "First edit"],
  exampleReview: ["preview", "Check example"],
  exampleApplied: ["preview", "Apply example"],
  firstEditReady: ["preview", "First changed preview"],
  workspaceError: ["workspace", "Unexpected browser error"],
  ideaOpen: ["workspace", "Open project brief"],
  ideaReview: ["workspace", "Review project brief"],
  ideaSave: ["github", "Save project brief"],
  ideaExport: ["storage", "Download project brief"],
  ideaHandoff: ["agent", "Prepare brief handoff"],
  saveReview: ["github", "Review save"],
  starterReviewed: ["github", "Review starter update"],
  starterUpdated: ["github", "Update starter"],
  desktopExport: ["storage", "Download saved project"],
  releaseSource: ["github", "Read recorded app source"],
  releaseExport: ["storage", "Download recorded app"],
  zipReview: ["storage", "Inspect project ZIP"],
  draftRestored: ["storage", "Restore draft"],
  draftList: ["storage", "Find drafts"],
  draftCopy: ["storage", "Duplicate draft"],
  draftNew: ["storage", "Create draft"],
  draftOpen: ["storage", "Open draft link"],
  previewBackup: ["storage", "Preview backup"],
  previewRepair: ["storage", "Restore source"],
  bindingCheck: ["preview", "Check selection"],
  bindingRestore: ["preview", "Restore selection"],
  typeCheck: ["preview", "Check app types"],
  saveTypeCheck: ["preview", "Check types before saving"],
  typeSuggestion: ["agent", "Open type repair suggestion"],
  proposalTypeCheck: ["agent", "Check proposal types"],
  baseTypeCheck: ["agent", "Check saved base types"],
  bindingCustom: ["preview", "Keep custom component"],
  codespaces: ["github", "Continue in Codespaces"],
  saved: ["github", "Saved revision"],
  checksPassed: ["github", "Verified revision"],
  verificationJob: ["github", "Verification job"],
  workflowSteps: ["github", "Read workflow steps"],
  taskCommitted: ["agent", "Saved request"],
  taskSubmitted: ["agent", "Task submitted"],
  taskJob: ["agent", "Provider task"],
  taskHandoff: ["agent", "Prepare handoff"],
  prSearch: ["agent", "Find pull requests"],
  prActivity: ["agent", "Read pull request checks"],
  prReviewed: ["agent", "Review proposal"],
  prMerged: ["agent", "Import merge"],
  azureReview: ["azure", "Show deployment plan"],
  deployApproved: ["azure", "Approve deployment"],
  deploymentJob: ["azure", "Deployment job"],
  activeRelease: ["azure", "Active release"],
  visitorCheck: ["azure", "App access check"],
  reviewEvent: ["azure", "Download reminder"],
  resourceRemoved: ["azure", "Removal confirmed"],
  environmentClosed: ["azure", "Close environment"],
  consent: ["workspace", "Sharing preference"],
  edit: ["preview", "Edit app"],
  fieldTrace: ["preview", "Inspect field"],
  fieldSource: ["preview", "Open field source"],
  fieldQuery: ["preview", "Try a sample field query"],
  fieldDisplay: ["preview", "Change field display"],
  sampleCheck: ["preview", "Check the model on sample data"],
  sampleCommand: ["preview", "Run a sample command"],
  sampleQuery: ["preview", "Apply a sample query"],
  samplePage: ["preview", "Change sample page"],
  fieldImpact: ["preview", "Review a field change"],
  field: ["preview", "Add field"],
  undo: ["preview", "Undo change"],
  redo: ["preview", "Redo change"],
  draft: ["storage", "Store draft"],
  export: ["storage", "Download project"],
  reset: ["workspace", "Reset"],
  design: ["workspace", "Open Design"],
  data: ["workspace", "Open Data"],
  api: ["workspace", "Open API"],
  code: ["workspace", "Open Code"],
  editorLoad: ["preview", "Open full editor"],
  editorWorker: ["preview", "Start editor worker"],
  quickOpen: ["preview", "Open a file by name"],
  findText: ["preview", "Open a text match"],
  copyPath: ["preview", "Copy a file path"],
  definition: ["preview", "Find local definition"],
  format: ["preview", "Preview formatting"],
  formatApplied: ["preview", "Apply formatting"],
  changes: ["workspace", "Open Changes"],
  project: ["workspace", "Open Project"],
  save: ["github", "Save to GitHub"],
  auth: ["github", "GitHub sign-in"],
  verify: ["github", "Check verification"],
  proposal: ["agent", "Inspect proposal"],
  agent: ["agent", "Agent work"],
  azureAuth: ["azure", "Azure sign-in"],
  azureDisconnect: ["azure", "Disconnect Azure"],
  subscriptions: ["azure", "Read subscriptions"],
  preflight: ["azure", "Check subscription"],
  review: ["azure", "Review plan"],
  identity: ["azure", "Check identity"],
  trust: ["azure", "Configure trust"],
  dispatch: ["azure", "Request deployment"],
  access: ["azure", "Check access"],
  releaseStatus: ["azure", "Read release status"],
  admission: ["azure", "Check approval"],
  activate: ["azure", "Activate app"],
  probe: ["azure", "Check app protection"],
  receipt: ["azure", "Record receipt"],
  resources: ["azure", "Read resources"],
  revoke: ["azure", "Revoke access"],
  stop: ["azure", "Stop app"],
  start: ["azure", "Start app"],
  remove: ["azure", "Remove resource"],
  cancelRun: ["azure", "Request cancellation"],
  deploy: ["azure", "Deploy app"],
  rollback: ["azure", "Restore previous app"],
  cleanup: ["azure", "Clean up access"],
  sql: ["azure", "Report app check"],
  disconnect: ["github", "Disconnect GitHub"],
  support: ["workspace", "Download diagnostics"],
  recover: ["workspace", "Recovery"],
  worker: ["preview", "Browser worker"],
} as const satisfies Record<Action, readonly [Area, string]>;

export const outcomes = {
  start: "Started",
  pass: "Passed",
  fail: "Failed",
  cancel: "Cancelled",
  blocked: "Blocked",
  retry: "Retry",
  conflict: "Conflict",
  manual: "Manual",
  simulated: "Simulated",
} as const satisfies Record<Result, string>;

export const attention = (m: Metric) =>
  m.result === "fail" || m.result === "conflict" || m.result === "blocked";

export function guidance(m: Metric) {
  const { action, cause, result } = m;
  if (!attention(m)) {
    if (result === "simulated")
      return "This step used the demo provider. Check the real provider separately.";
    if (action === "prReviewed") return "Time counts the visible review in this tab up to confirmation.";
    if (action === "verificationJob" || action === "deploymentJob" || action === "taskJob")
      return "The time can include time away from this page and waiting for a status check.";
    if (action === "previewReady" || action === "firstEdit" || action === "firstEditReady")
      return "This timing starts at page navigation. It includes time spent before making an edit.";
    if (action === "editPreview")
      return "From the latest edit until the changed app appeared, including the delay while you type.";
    if (action === "sql") return "This records an owner report. Check the app and database separately.";
    if (action === "taskHandoff" || action === "ideaHandoff")
      return "Preparing a handoff does not start a provider task.";
    return;
  }
  if (cause === "partial")
    return "The outcome is uncertain. Check the provider for an existing request or change before trying again.";
  if (cause === "grants" || action === "revoke" || action === "cleanup")
    return "Check remaining access and identity grants in Azure. Confirm cleanup before another release.";
  if (result === "conflict")
    return "Download a copy to keep your edits. Compare the latest version before saving again.";
  if (cause === "expired" || cause === "account")
    return "Reconnect with the original account and check the selected project.";
  if (cause === "rate") return "Wait for the provider limit to reset before checking again.";
  if (cause === "approval") return "Review the pending approval and repository rules with the owner.";
  if (cause === "policy") return "Check the current service and project restrictions with the owner.";
  if (cause === "quota" || action === "draft" || action === "previewBackup")
    return "Preserve a local download. Check browser storage and close older tabs before reloading.";
  if (action === "editorLoad" || action === "editorWorker")
    return "Continue in the text editor. Check script and worker access, then try Full editor again.";
  if (action === "edit" && cause === "capacity")
    return "Keep the file at or below 512 KiB. The draft still contains the previous text.";
  if (action === "definition" && cause === "unsupported")
    return "Select a name declared in the app source. Use Find in project for text or external references.";
  if (action === "format" && cause === "validation")
    return "Check the file syntax before trying to format it again.";
  if (action === "format" && cause === "capacity") return "Keep the formatted result under 512 KiB.";
  if (action === "definition" || action === "format")
    return "Check worker access and retry Source tools. Your source is unchanged.";
  if (action === "zipReview")
    return "Use the original downloaded ZIP. Keep a backup and check the starter version.";
  if (
    action === "typeCheck" ||
    action === "saveTypeCheck" ||
    action === "proposalTypeCheck" ||
    action === "baseTypeCheck"
  ) {
    if (cause === "validation")
      return action === "typeCheck" || action === "saveTypeCheck"
        ? "Open Code and check types to see the file and line."
        : "Inspect the proposal and compare the type results with the saved base.";
    return "Check the connection and rerun the browser type check. You can also check an exported copy.";
  }
  if (action === "previewHost" || (action === "compile" && cause === "unavailable"))
    return "Check the network and browser restrictions. Restart the preview after access returns.";
  if (action === "compile" || action === "render")
    return "Review Problems in Code. Save a backup before undoing an edit or restoring source.";
  if (action === "workspaceError" || action === "worker")
    return "Download a copy before reloading the workspace. Keep this report if the issue repeats.";
  if (action === "verificationJob" || action === "deploymentJob" || action === "workflowSteps")
    return "Inspect this attempt in GitHub Actions. Check each step before rerunning the workflow.";
  if (action === "package" || action === "open" || action === "ideaOpen")
    return "Check your connection and reload the current release. Use the original browser for a local draft.";
  if (cause === "capacity" || cause === "allowance")
    return "Check the subscription limits and likely costs with the owner.";
  if (steps[action][0] === "azure")
    return "Check the deployment and resource inventory in Azure before taking another action.";
  if (steps[action][0] === "agent" || steps[action][0] === "github")
    return "Check the private repository and recent provider activity before repeating an action.";
  return "Check the current state in the workspace before retrying.";
}
