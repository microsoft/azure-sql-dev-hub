export interface Deployment {
  workspace: string;
  preview: string;
  hub: string;
  starterHash: string;
  build: string;
  simulation: boolean;
  githubClientId: string;
  githubInstall: string;
  copilotTasks: boolean;
  azureClientId: string;
  azureTenant: string;
  diagnostics: boolean;
}
declare const __SQL_BUILD__: Deployment;
export const config = __SQL_BUILD__;

// The same build can offer just the browser tools and local downloads.
export const githubEnabled = config.simulation || !!(config.githubClientId && config.githubInstall);
