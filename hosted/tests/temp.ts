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

// A test may run from a hook or an archive with a separate history checkout.
// Never let child Git commands initialize or stage files in the caller's repo.
export function checkoutEnvironment(cwd: string, parent: NodeJS.ProcessEnv = process.env) {
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(parent).filter(([key]) =>
      /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|TEMP|TMP|TMPDIR|LANG|LC_[A-Z_]+|DOTNET_ROOT|DOTNET_ROOT_X64|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|NUGET_PACKAGES|NUGET_HTTP_CACHE_PATH|HOMEDRIVE|HOMEPATH|BOARD_CONTAINER_ENGINE|XDG_RUNTIME_DIR)$/i.test(
        key,
      ),
    ),
  );
  Object.assign(env, {
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(cwd, ".git", "test-config"),
  });
  return env;
}
