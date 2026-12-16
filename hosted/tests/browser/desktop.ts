import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { type Page, expect } from "@playwright/test";
import { checkFiles } from "../../packages/contracts/integrity.ts";
import { snapshotDigest } from "../../packages/github/source.ts";
import { parse } from "../../packages/contracts/index.ts";

export async function downloadBoard(page: Page, button: string) {
  const ready = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: button, exact: true }).click();
  const zip = unzipSync(readFileSync(await (await ready).path()));
  const files = Object.fromEntries(Object.entries(zip).map(([path, data]) => [path, strFromU8(data)]));
  checkFiles(files);
  return files;
}
export async function verifyDesktopProject(
  files: Record<string, string>,
  directory: string,
  variant: "loans" | "soon" | "restored" | "migration" = "loans",
) {
  checkFiles(files);
  const { [".azuresql/receipt.json"]: raw, ...source } = files;
  const record = parse("Receipt", JSON.parse(raw));
  expect(record.environment).toEqual("simulation");
  expect(await snapshotDigest(source)).toEqual(record.digest);
  expect(source[".gitignore"]).toContain(".azuresql/receipt.json");
  if (variant === "loans") {
    expect(source["model/app.json"]).toContain("Equipment");
    expect(source["db/migrations/0002_equipment.sql"]).toContain("ADD [equipment] nvarchar(80) NULL");
    expect(source["dab/ui/src/components/LoanDesk.tsx"]).toContain("LoanEditor");
    expect(source["tests/agent-loans.test.ts"]).toContain("stale edits fail");
  } else if (variant === "migration") {
    expect(JSON.parse(source["model/app.json"])).toMatchObject({
      businessName: "Northwind Launch",
      fields: [{ kind: "shortText" }, { kind: "date" }, { kind: "decimal" }],
    });
    expect(source["db/migrations/0004_estimate.sql"]).toContain("ADD [estimate] decimal(18,2) NULL");
    expect(source["dab/ui/src/generated/model.ts"]).toContain("estimate: string | null;");
    expect(record.previousAppVersionId).toBeTruthy();
  } else {
    expect(JSON.parse(source["model/app.json"])).toMatchObject({
      businessName: "Cedar workshop",
      fields: [],
    });
    const updated = variant === "soon";
    expect(Object.hasOwn(source, "dab/ui/src/components/dueSoon.ts")).toBe(updated);
    expect(Object.hasOwn(source, "tests/agent-due-soon.test.ts")).toBe(updated);
    expect(Object.keys(source).some((path) => path.startsWith(".azuresql/requests/"))).toBe(updated);
    expect(record.previousAppVersionId).toBeTruthy();
  }
  expect(source["scripts/dev.ts"]).toContain("developmentServer");
  expect(source[".devcontainer/devcontainer.json"]).toContain("5174");
  for (const [path, body] of Object.entries(files)) {
    const dest = join(directory, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body, { flag: "wx" });
  }
  return record;
}
