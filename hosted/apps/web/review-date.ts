import { reviewBy } from "../../packages/azure/inventory.ts";
import type { PublishPlan } from "../../packages/contracts/index.ts";
import type { Published } from "../../packages/azure/plan.ts";
import type { ProjectState } from "./journal.ts";

export function calendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

// The resource group is tagged on its first creation. An update or
// rollback never buys another week. On a new device wait for a scan.
export function reviewDate(project: ProjectState, plan: PublishPlan) {
  const { inventory, environment } = project;
  if (inventory?.operation === plan.operationId) {
    if (!inventory.state.group) return;
    if (calendarDate(inventory.state.review)) return inventory.state.review;
  }
  if (plan.mode === "create") return reviewBy(plan);
  if (environment?.release.plan.operationId === plan.operationId && calendarDate(environment.review))
    return environment.review;
}

export function carryReview(project: ProjectState, release: Published) {
  if (release.plan.mode === "create") return reviewBy(release.plan);
  const prior = project.environment?.release;
  if (prior && prior.evidence.setup === release.evidence.setup) return reviewDate(project, prior.plan);
  const existing = project.deployment?.history.current;
  if (existing?.plan.mode === "create" && existing.evidence.setup === release.evidence.setup)
    return reviewBy(existing.plan);
}

export function overdue(date: string, now = new Date()) {
  // An all-day event uses the calendar date where it is opened.
  const local = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  return date < local.toISOString().slice(0, 10);
}

// RFC 5545. A single all-day, free-time event. Fixed ASCII content lines
// shorter than 75 octets. Never put project or account details in a calendar.
export function calendarEvent(date: string, simulation: boolean, now = new Date()) {
  if (!calendarDate(date)) throw Error("Check the resource review date.");
  const start = date.replaceAll("-", "");
  const end = new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10).replaceAll("-", "");
  const timestamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Microsoft//SQL app workspace//EN",
    "BEGIN:VEVENT",
    "UID:" + crypto.randomUUID(),
    "DTSTAMP:" + timestamp,
    "DTSTART;VALUE=DATE:" + start,
    "DTEND;VALUE=DATE:" + end,
    "TRANSP:TRANSPARENT",
    "CLASS:PRIVATE",
    "SUMMARY:" + (simulation ? "Simulation - " : "") + "Review SQL test resources",
    simulation
      ? "DESCRIPTION:Rehearsal only. No Azure resources were created."
      : "DESCRIPTION:Check costs and access in Manage resources.",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
