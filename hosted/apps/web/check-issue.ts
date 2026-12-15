import type { Cause } from "../../packages/checks/events.ts";
export const checkIssues = {
  consent: {
    label: "Administrator approval required",
    advice:
      "If Microsoft Entra asks for admin approval, use your organization’s consent request process. After approval, reopen the check and sign in with the owner account.",
    cause: "approval",
  },
  access: {
    label: "Sign-in or access denied",
    advice:
      "Check the owner account and directory. If the owner is signed in, check authentication and database grants in Azure. Keep anonymous access disabled.",
    cause: "denied",
  },
  waking: {
    label: "The database is still waking",
    advice:
      "Allow up to 90 seconds for a read. If it still fails, check the database and app status before retrying. The app does not poll while idle.",
    cause: "waking",
  },
  allowance: {
    label: "Free allowance exhausted",
    advice:
      "Check the free offer and current usage on the database in Azure. Leave pause at limit enabled. Retrying will not restore exhausted capacity.",
    cause: "allowance",
  },
  version: {
    label: "The displayed revision differs",
    advice:
      "Close the app tab. In Manage resources, refresh and verify the active release. Use the new check link only if the displayed commit matches.",
    cause: "drift",
  },
  data: {
    label: "Read, write or cleanup failed",
    advice:
      "If the check displayed a temporary task name, look it up on the board and remove it if present. Check the app and database before running another test.",
    cause: "partial",
  },
} as const satisfies Record<string, { label: string; advice: string; cause: Cause }>;
export type CheckIssue = keyof typeof checkIssues;
export interface VisitorReport {
  issue: CheckIssue;
  reportedAt: string;
}
export function validReport(value: VisitorReport) {
  return (
    typeof value?.issue === "string" &&
    Object.hasOwn(checkIssues, value.issue) &&
    typeof value.reportedAt === "string" &&
    Number.isFinite(Date.parse(value.reportedAt))
  );
}
