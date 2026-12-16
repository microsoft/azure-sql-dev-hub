import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { config } from "../config.ts";
import { download, milestone } from "./diagnostics.ts";
import { calendarDate, calendarEvent, overdue } from "./review-date.ts";

export function ReviewEvent({ date }: { date?: string }) {
  const [saved, setSaved] = useState<string>();
  if (!calendarDate(date))
    return <p>Refresh the inventory in Manage resources to check the group’s review date.</p>;
  const past = overdue(date);
  function save() {
    if (!date || overdue(date)) return;
    const file = calendarEvent(date, config.simulation);
    download(new Blob([file], { type: "text/calendar;charset=utf-8" }), "sql-test-review.ics");
    milestone("reviewEvent");
    setSaved(date);
  }
  return (
    <div className="stack small">
      <strong className={past ? "warning" : undefined}>
        {past ? "Review overdue since" : "Review by"} <time dateTime={date}>{date}</time>
      </strong>
      {past ? (
        <p>Review access and costs now. Remove resources you no longer need.</p>
      ) : (
        <>
          <div className="line">
            <button type="button" onClick={save}>
              <CalendarDays /> Download calendar event
            </button>
          </div>
          <p className="caption" role="status">
            {saved === date
              ? "Import the .ics file once and choose an alert in your calendar."
              : "Optional all-day event. The file omits project and account details."}
          </p>
        </>
      )}
    </div>
  );
}
