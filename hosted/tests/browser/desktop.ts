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
export async function verifyDesktopProject(files: Record<string, string>, directory: string) {
  const { [".azuresql/receipt.json"]: raw, ...source } = files;
  const record = parse("Receipt", JSON.parse(raw));
  expect(record.environment).toEqual("simulation");
  expect(await snapshotDigest(source)).toEqual(record.digest);
  expect(source[".gitignore"]).toContain(".azuresql/receipt.json");
  expect(source["model/app.json"]).toContain("Equipment");
  expect(source["db/migrations/0002_equipment.sql"]).toContain("ADD [equipment] nvarchar(80) NULL");
  expect(source["dab/ui/src/components/LoanDesk.tsx"]).toContain("LoanEditor");
  expect(source["tests/agent-loans.test.ts"]).toContain("stale edits fail");
  expect(source["scripts/dev.ts"]).toContain("developmentServer");
  expect(source[".devcontainer/devcontainer.json"]).toContain("5174");
  for (const [path, body] of Object.entries(files)) {
    const dest = join(directory, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body, { flag: "wx" });
  }
  return record;
}
