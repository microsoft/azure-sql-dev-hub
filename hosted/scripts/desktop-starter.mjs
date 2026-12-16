// Keep the Hub export usable with only its normal Node dependencies.
// The hosted test compares these reviewed paths and bytes with the ZIP.
// Do not discover files from a developer's working tree or build outputs.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const paths = [
  ".azuresql/project.json",
  ".azuresql/quickstart.json",
  ".devcontainer/devcontainer.json",
  ".gitattributes",
  ".github/workflows/deploy.yml",
  ".github/workflows/verify.yml",
  ".gitignore",
  "AGENTS.md",
  "BRIEF.md",
  "LICENSE",
  "NOTICE.md",
  "README.md",
  "builder.yaml",
  "dab/DabBackend.csproj",
  "dab/dab-config.json",
  "dab/host/BoardCommandStartupFilter.cs",
  "dab/host/DabHost.csproj",
  "dab/host/Program.cs",
  "dab/start-dab.sh",
  "dab/ui/build-verify.mjs",
  "dab/ui/index.html",
  "dab/ui/package-lock.json",
  "dab/ui/package.json",
  "dab/ui/src/AppDiagnostics.tsx",
  "dab/ui/src/components/TaskCard.tsx",
  "dab/ui/src/components/TaskEditor.tsx",
  "dab/ui/src/data/board.ts",
  "dab/ui/src/data/diagnostics.ts",
  "dab/ui/src/data/fixture.ts",
  "dab/ui/src/data/runtime.ts",
  "dab/ui/src/data/seed.json",
  "dab/ui/src/diagnostics.css",
  "dab/ui/src/env.ts",
  "dab/ui/src/generated/model.ts",
  "dab/ui/src/main.tsx",
  "dab/ui/src/screens/Board.tsx",
  "dab/ui/src/screens/Verify.tsx",
  "dab/ui/src/theme.css",
  "dab/ui/tsconfig.json",
  "db/generated/task-command.sql",
  "db/generated/views.sql",
  "db/grants.sql",
  "db/migrations/0001_init.sql",
  "db/seed.sql",
  "model/app.json",
  "package-lock.json",
  "package.json",
  "scripts/dev-server.ts",
  "scripts/dev.ts",
  "scripts/local-dab.ts",
  "scripts/local-sql.ts",
  "scripts/migrate.ts",
  "scripts/package-dab.ts",
  "scripts/snapshot.ts",
  "tests/board.test.ts",
  "tests/development.test.ts",
  "tests/diagnostics.test.ts",
  "tests/runtime.test.ts",
  "tests/sql/database.test.ts",
  "tests/sql/local.ts",
  "tests/sql/runtime.ts",
];

export function desktopStarter() {
  const root = new URL("../templates/task-board/react-dab/", import.meta.url);
  return Object.fromEntries(
    paths.map((path) => {
      const source = fileURLToPath(new URL(path, root));
      if (!lstatSync(source).isFile() || realpathSync(source) !== source)
        throw new Error("Unexpected starter path");
      const text = readFileSync(source, "utf8").replaceAll("\r\n", "\n");
      return [path, "sha256:" + createHash("sha256").update(text).digest("hex")];
    }),
  );
}
