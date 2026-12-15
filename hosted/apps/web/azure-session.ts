import { useEffect, useRef, useState } from "react";
import { AzureError, ensure, type AzureIssue } from "../../packages/azure/arm.ts";
import { prepare, type AzureSession } from "../../packages/azure/signin.ts";
import type { Cause } from "../../packages/checks/events.ts";
import { config } from "../config.ts";
import { read, write } from "./journal.ts";
import { note } from "./diagnostics.ts";

const help: Record<AzureIssue, string> = {
  account:
    "Use a member account in this workspace’s Microsoft Entra directory. Guest and personal accounts aren’t supported. Ask the site owner to check the account type claim if this persists.",
  popup: "Allow a popup for this site and connect Azure again.",
  missing:
    "Azure couldn’t find an expected resource. Check the resource group and subscription before retrying.",
  denied: "Azure denied the request. Check consent, access to this subscription and organization policies.",
  expired: "Your Azure session expired. Connect Azure again to continue.",
  conflict:
    "The Azure resource changed or another operation is still running. Check its current state before continuing.",
  network: "The connection to Azure was interrupted. Check the recorded progress before continuing.",
  rate: "Azure asked us to slow down. Wait before trying again.",
  provider: "Azure returned an unexpected response. Check the operation in the Azure portal.",
  invalid: "The Azure response could not be verified. Review the target and the provider version.",
  cancel: "Stopped waiting for Azure. Already submitted requests may still complete.",
  timeout: "Azure is taking longer than expected. Check the existing operation before starting another.",
  pending: "Finish or close the previous deployment before starting another one.",
  subscription: "No matching enabled Azure subscription was found. Check the directory and your membership.",
  registration:
    "A required provider or API version is unavailable. Check Microsoft.Web, Microsoft.Sql and Microsoft.ManagedIdentity with your administrator.",
  location:
    "The required regions don’t match the available services or existing SQL offer. Try a different test subscription.",
  permissions:
    "This account can’t prepare the dedicated group and identities. Ask an administrator to check access.",
  roles:
    "This account cannot manage role assignments in this subscription. Ask an administrator or choose a different subscription.",
  appQuota:
    "This subscription has reached the Builder app limit. Review existing test apps or use another subscription.",
  databaseQuota:
    "This subscription has reached the free database limit. Choose another subscription or review existing databases.",
  sku: "The required serverless SQL configuration is unavailable here. No paid alternative was selected.",
  inventory:
    "The subscription could not be inventoried safely. Use a small test subscription and check your access.",
  name: "The proposed resource group or SQL server name is already in use. Check for an earlier deployment.",
  approval:
    "An approval or a required check is missing or out of date. Check the exact revision and reviewer in GitHub.",
  consent: "Review all required choices for this environment before publishing.",
  binding:
    "Deployment is unavailable for this repository, account or workflow. Check the approved host configuration.",
  changed: "The reviewed files or environment changed. Refresh the plan and review it again.",
  stale:
    "The review expired or is out of date. Recheck the saved revision and environment before continuing.",
  ownership:
    "Resource ownership could not be proved. Inspect the project and resource IDs in Azure before making changes.",
  activation:
    "Builder did not confirm that the expected app version is active. Check the deployment history.",
  authentication:
    "The app’s sign-in policy could not be confirmed. Keep it stopped until the owner-only policy is restored.",
  identity: "The managed identity does not match the approved project. Review the identity and its access.",
  configuration:
    "An Azure setting does not match this plan. Check the project configuration before retrying.",
  sql: "The database or its access could not be confirmed. Inspect the SQL setup step and administrator assignment.",
  upload: "Source transfer could not be confirmed. Check the Builder deployment before trying again.",
  admission: "Builder hasn’t confirmed this operation. Check its status before sending another request.",
  anonymous:
    "The app did not prove that anonymous access is blocked. Keep it stopped and check sign-in settings.",
  retention: "The previous app version could not be confirmed. Review the retained versions in Builder.",
  probe: "The app’s access check was inconclusive. Check the deployed app and authentication.",
  history:
    "The release record doesn’t match this project. Review the sql-app-releases branch before continuing.",
  operation: "Azure didn’t confirm this operation. Check its status in the portal.",
  cleanup:
    "Some resources or access may remain. Review the current inventory and remove only items you recognize.",
};
export function azureFailure(error: AzureError) {
  return {
    provider: "Azure" as const,
    issue: error.issue,
    message: help[error.issue],
    requestId: error.requestId,
    retrySeconds: error.retrySeconds,
  };
}
export function azureCause(issue: AzureIssue): Cause {
  switch (issue) {
    case "account":
    case "rate":
    case "expired":
    case "approval":
    case "invalid":
    case "denied":
    case "timeout":
    case "network":
    case "stale":
      return issue;
    case "cancel":
      return "none";
    case "permissions":
    case "roles":
    case "identity":
      return "grants";
    case "appQuota":
    case "databaseQuota":
      return "quota";
    case "subscription":
    case "registration":
    case "sku":
    case "location":
      return "capacity";
    case "consent":
    case "binding":
    case "authentication":
    case "anonymous":
      return "policy";
    case "ownership":
    case "history":
      return "integrity";
    case "changed":
    case "conflict":
    case "configuration":
      return "drift";
    case "admission":
    case "pending":
    case "cleanup":
    case "activation":
    case "operation":
      return "partial";
    default:
      return "unavailable";
  }
}
export type Acquire = (signal: AbortSignal) => Promise<AzureSession>;
export const azureEnabled = config.simulation || !!(config.azureClientId && config.azureTenant);
export async function prepareAzure(id: string): Promise<Acquire> {
  if (!config.simulation) return prepare(config.azureClientId, config.azureTenant, config.workspace);
  ensure(/^http:\/\/127\.0\.0\.1:\d+$/.test(location.origin), "binding");
  const { azureSimulation, newCloud, demoAccount } = await import("../../packages/rehearsal/azure.ts");
  return async (signal) => {
    const key = "demo-azure:" + id;
    let { data, counter } = await read(key, newCloud());
    ensure(!signal.aborted, "cancel");
    const { arm } = azureSimulation({
      cloud: data,
      persist: async (cloud) => {
        counter = await write(key, counter, cloud);
      },
    });
    return {
      arm,
      member: { tenant: demoAccount.tenant, owner: demoAccount.owner },
      expiresAt: Date.now() + 30 * 60 * 1000,
      simulation: true,
    };
  };
}
export function useAzure(id: string, report: (reason?: AzureError) => void) {
  const [azure, setAzure] = useState<AzureSession>();
  const ref = useRef<AzureSession>();
  const disconnectAzure = (reason?: AzureError) => {
    ref.current?.arm.close();
    ref.current = undefined;
    setAzure(undefined);
    report(reason);
    note("azureDisconnect", "pass");
  };
  const connectAzure = async (acquire: Acquire, signal: AbortSignal) => {
    const next = await acquire(signal);
    if (signal.aborted) {
      next.arm.close();
      throw new AzureError("cancel");
    }
    ref.current?.arm.close();
    ref.current = next;
    setAzure(next);
  };
  useEffect(
    () => () => {
      ref.current?.arm.close();
      ref.current = undefined;
      setAzure(undefined);
    },
    [id],
  );
  useEffect(() => {
    if (!azure) return;
    const handle = setTimeout(
      () => disconnectAzure(new AzureError("expired")),
      Math.max(0, azure.expiresAt - Date.now()),
    );
    return () => clearTimeout(handle);
  }, [azure]);
  return { azure, connectAzure, disconnectAzure };
}
