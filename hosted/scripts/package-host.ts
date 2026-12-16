import { packageHost } from "./platform/package.ts";
import { verifyHost } from "./platform/inventory.ts";
import { readSettings } from "./platform/settings.ts";

const [action, path, expected, ...extra] = process.argv.slice(2);
if (
  extra.length ||
  !path ||
  (action === "build" ? expected !== undefined : action !== "verify" || !expected)
) {
  console.error("Use node scripts/package-host.ts build <public.json> or verify <directory> <sha256:digest>");
  process.exitCode = 2;
} else
  try {
    const result = action === "build" ? await packageHost(readSettings(path)) : verifyHost(path, expected);
    console.log(JSON.stringify(result));
  } catch {
    // Never echo the contents or parser error for a rejected settings file.
    console.error(
      action === "build"
        ? "Could not package the sites. Check public settings, dependencies and the build."
        : "Host package verification failed.",
    );
    process.exitCode = 1;
  }
