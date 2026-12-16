import { rebuildDraft } from "../compiler/draft.ts";
import { getModel } from "../compiler/model.ts";
import { parse, release, type Files } from "../contracts/index.ts";
import { readArchive } from "../contracts/read-archive.ts";
import { GitHubError } from "./api.ts";
import { requestPath, validateSource } from "./source.ts";
import { starterChanges, validateSaved } from "./upgrade.ts";

export interface ImportReview {
  files: Files;
  updated: string[];
  hasRequest: boolean;
  hasReceipt: boolean;
}
export type ImportProblem = "invalid" | "validation" | "integrity" | "policy" | "unsupported" | "unavailable";
export type ImportResult = { review: ImportReview } | { problem: ImportProblem };

// A ZIP is user input. Validate its original protected bytes independently
// before proposing an editable draft. Never turn local history into authority.
export async function inspectProject(base: Files, bytes: Uint8Array): Promise<ImportResult> {
  let contents: Files;
  try {
    contents = await readArchive(bytes);
  } catch {
    return { problem: "invalid" };
  }
  const { [".azuresql/receipt.json"]: receipt, ...source } = contents;
  try {
    getModel(source);
  } catch {
    return { problem: "validation" };
  }
  try {
    const digest = await validateSaved(base, source);
    if (receipt !== undefined) {
      const record = parse("Receipt", JSON.parse(receipt));
      if (
        record.release !== release ||
        record.digest !== digest ||
        receipt !== JSON.stringify(record, null, 2) + "\n"
      )
        return { problem: "integrity" };
    }
    const files = rebuildDraft(base, source);
    await validateSource(base, files);
    return {
      review: {
        files,
        updated: starterChanges(base, source),
        hasRequest: Object.keys(source).some((path) => requestPath.test(path)),
        hasReceipt: receipt !== undefined,
      },
    };
  } catch (error) {
    return { problem: error instanceof GitHubError && error.issue === "policy" ? "policy" : "integrity" };
  }
}
