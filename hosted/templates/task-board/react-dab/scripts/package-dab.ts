import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
const target = resolve(".artifacts/dab");
const result = spawnSync(
  "dotnet",
  ["msbuild", "dab/DabBackend.csproj", "-target:PackageDab", "-property:DabOutput=" + target],
  { stdio: "inherit" },
);
process.exitCode = result.status ?? 1;
