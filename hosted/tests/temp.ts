import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";

export function temp(parent = tmpdir()) {
  const base = realpathSync(parent);
  const root = mkdtempSync(join(base, "sql-app-test-"));
  return {
    root,
    dispose: () => {
      assert.equal(realpathSync(root), root);
      assert.equal(dirname(root), base);
      assert.match(basename(root), /^sql-app-test-[A-Za-z0-9]{6}$/);
      rmSync(root, { recursive: true, maxRetries: 3 });
    },
  };
}
