import { broadcastResponseToMainFrame } from "@azure/msal-browser/redirect-bridge";

// The redirect page never imports the workspace, the editor or analytics.
try {
  await broadcastResponseToMainFrame();
} catch {
  const status = document.querySelector('[role="status"]');
  if (status) status.textContent = "Return to the SQL app workspace and sign in again.";
} finally {
  history.replaceState(null, "", location.pathname);
}
