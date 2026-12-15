import { displayDate, fields, overdue, priorities, type Task } from "../data/board.ts";
import { model } from "../generated/model.ts";

type Props = { task: Task; member?: string; today: string; open: () => void };

export function TaskCard({ task, member, today, open }: Props) {
  return (
    <button className="task" data-slot="card" onClick={open}>
      <span className="card-top">
        <span className={"priority " + task.priority}>{priorities[task.priority]} priority</span>
        <span className="number">#{task.id}</span>
      </span>
      <strong>{task.title}</strong>
      <span className="extra-fields">
        {fields
          .filter((field) => field.card)
          .map((field) => {
            const value = task[field.id];
            return (
              <span key={field.id}>
                {field.label} ·{" "}
                {value == null ? "Empty" : typeof value === "boolean" ? (value ? "Yes" : "No") : value}
              </span>
            );
          })}
      </span>
      <span className="metadata">
        {model.showMember &&
          (member ? (
            <span className="avatar" title={member} aria-label={member} data-member={task.memberId}>
              {member
                .split(" ")
                .map((word) => word[0])
                .join("")}
            </span>
          ) : (
            <span>Unassigned</span>
          ))}
        {model.showDue && task.dueDate && (
          <span className={overdue(task, today) ? "late" : ""}>
            {overdue(task, today) ? "Overdue" : model.cardLabel} {displayDate(task.dueDate)}
          </span>
        )}
      </span>
    </button>
  );
}
