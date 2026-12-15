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
