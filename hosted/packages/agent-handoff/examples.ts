import type { AgentRequest, Files } from "../contracts/index.ts";
import { document, dueSoon, type Brief } from "./request.ts";

export const examples = {
  soon: {
    title: "Due soon",
    brief: dueSoon,
    impact: "Add a seven-day list to the task board. The data model stays the same.",
    tryIt: "Open Due soon. The first project has three unfinished tasks in the sample week.",
  },
  problem: {
    title: "Problem report form",
    brief: {
      ...dueSoon,
      goal: "Add a Report a problem form to the task board. Create an unassigned To do task in the selected project. Use the existing task command and keep current filters.",
      acceptance:
        "Ask for a short description, project, area and impact. Prefix the title with [Access], [Content] or [Navigation]. Preview the task. Require nonblank text and limit the full title to 120 characters. Use High priority for blocked work and Normal otherwise. Keep other fields empty. Support keyboard and phone use. Cancel without saving. Retry an uncertain write with the same request ID. Test both title boundaries and duplicate prevention.",
    },
    impact:
      "Turn a problem report into one unassigned task. Blocked work gets High priority. The form uses the existing task fields and permissions.",
    tryIt:
      "Choose Report a problem, describe a missing link and set Impact to Work is blocked. Create the task and find it under To do.",
  },
  reference: {
    title: "Reference field",
    brief: {
      ...dueSoon,
      scope: "add-field",
      goal: "Add a nullable Reference field to tasks. Show it on the task card.",
      acceptance:
        "Keep existing tasks and allow an empty reference. Add one short text field in model/app.json with ID reference. Check the editor and card.",
    },
    impact: "Add an optional Reference column to tasks, the form and the card. Existing values stay empty.",
    tryIt: "Edit a task, add a reference and save. Check the value on the card.",
  },
  loans: {
    title: "Equipment loans",
    brief: {
      ...dueSoon,
      scope: "add-field",
      goal: "Track equipment loans on the team task board. Add a Loans view. Show the item, borrower and due date. Highlight overdue loans and let me check out and return an item.",
      acceptance:
        "Add one nullable short text field named equipment. Only tasks with equipment are loans. A member is the borrower. Require a borrower and due date at checkout. Show overdue loans separately. Confirm a return before marking the task Done. Preserve the original tasks, project and filters. Test missing data and retries. Explain that the board cannot prevent double booking.",
    },
    impact:
      "Add an optional Equipment column. A task with equipment is a loan, the member is the borrower and Done means returned. This board cannot reserve items or prevent double booking.",
    tryIt:
      "Open Loans, choose Check out and fill in the sample. Save the loan, check that it’s overdue, then return it.",
  },
} satisfies Record<string, { title: string; brief: Brief; impact: string; tryIt: string }>;

export type Example = keyof typeof examples;
export function selectedExample(brief: Brief): Example | undefined {
  return (Object.keys(examples) as Example[]).find((id) => {
    const preset = examples[id].brief;
    return (
      preset.goal === brief.goal && preset.acceptance === brief.acceptance && preset.scope === brief.scope
    );
  });
}

// A rehearsal never runs a user instruction. Select one fixed patch from the
// exact reviewed document and use the disclosed scope fallback for other tasks.
export function simulatedExample(files: Files, request: AgentRequest): Example {
  if (request.scope === "ui")
    return files["BRIEF.md"] === document(examples.problem.brief, request.requestId) ? "problem" : "soon";
  return files["BRIEF.md"] === document(examples.loans.brief, request.requestId) ? "loans" : "reference";
}
