import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDate, calendarEvent, reviewDate, overdue } from "../apps/web/review-date.ts";
import { prepare } from "./azure-fixture.ts";

test("one private all-day resource review with an exclusive end and bounded fields", () => {
  const now = new Date("2028-02-29T23:59:59.817Z");
  const live = calendarEvent("2028-02-29", false, now);
  const simulation = calendarEvent("2028-12-31", true, now);
  assert.ok(live.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n"));
  for (const text of [live, simulation]) {
    const lines = text.split("\r\n");
    assert.ok(lines.every((l) => Buffer.byteLength(l) <= 75 && !/[\n\r]/.test(l)));
    assert.ok(lines.includes("DTSTAMP:20280229T235959Z"));
    assert.ok(lines.includes("CLASS:PRIVATE") && lines.includes("TRANSP:TRANSPARENT"));
    assert.equal(lines.filter((l) => l === "BEGIN:VEVENT").length, 1);
    assert.match(text, /^UID:[0-9a-f-]{36}\r$/m);
    assert.doesNotMatch(text, /@|https?:|URL:|ORGANIZER|ATTENDEE|VALARM|RRULE|ACTION|ATTACH|METHOD|LOCATION/);
  }
  assert.ok(live.includes("DTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301"));
  assert.ok(simulation.includes("DTSTART;VALUE=DATE:20281231\r\nDTEND;VALUE=DATE:20290101"));
  assert.doesNotMatch(live, /simulation/i);
  assert.match(simulation, /SUMMARY:Simulation/);
  for (const attack of ["", "2027-02-29", "2026-99-20", "2027-02-28\r\nATTENDEE:test", "2027-03-01Z"]) {
    assert.equal(calendarDate(attack), false);
    assert.throws(() => calendarEvent(attack, false));
  }
  const local = new Date(2027, 0, 1, 0, 1);
  assert.equal(overdue("2026-12-31", local), true);
  assert.equal(overdue("2027-01-01", local), false);
});

test("only creation sets an initial review date and a new device can wait for a resource scan", async () => {
  const { plan } = await prepare();
  const first = { ...plan, createdAt: "2027-12-29T23:10:00.000Z" };
  assert.equal(reviewDate({}, first), "2028-01-05");
  for (const mode of ["update", "rollback", "migrate"] as const)
    assert.equal(reviewDate({}, { ...plan, mode }), undefined);
});
