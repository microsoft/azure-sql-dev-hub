import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, parse, release, type Files } from "../packages/contracts/index.ts";
import { fileIndex } from "../packages/contracts/integrity.ts";
import { compile, getModel } from "../packages/compiler/model.ts";
import pkg from "../package.json" with { type: "json" };

export const template = fileURLToPath(new URL("../templates/task-board/react-dab/", import.meta.url));

// Select release files explicitly. A random local file or an npm build output
// cannot become part of a project by virtue of being in the template directory.
const allowed = [
  /^(?:\.gitignore|\.gitattributes|LICENSE|NOTICE\.md|README\.md|AGENTS\.md|BRIEF\.md|builder\.yaml|package(?:-lock)?\.json)$/,
  /^\.azuresql\/(?:project|quickstart)\.json$/,
  /^\.devcontainer\/(?:devcontainer\.json|compose\.yaml|setup\.sh)$/,
  /^\.github\/workflows\/(?:verify|deploy)\.yml$/,
  /^dab\/(?:DabBackend\.csproj|dab-config\.json|start-dab\.sh|host\/(?:BoardCommandStartupFilter\.cs|DabHost\.csproj|Program\.cs))$/,
  /^dab\/ui\/(?:package(?:-lock)?\.json|tsconfig\.json|index\.html|build-verify\.mjs)$/,
  /^dab\/ui\/src\/(?:(?:components|screens|data|generated)\/)?[A-Za-z-]+\.(?:css|ts|tsx|json)$/,
  /^model\/app\.json$/,
  /^db\/(?:migrations\/0001_init|generated\/(?:task-command|views)|seed|grants)\.sql$/,
  /^scripts\/(?:migrate|package-dab|snapshot|dev|local-sql|local-dab|dev-server)\.ts$/,
  /^tests\/(?:sql\/)?[a-z.-]+\.ts$/,
];
const roots = [
  "",
  "model",
  ".azuresql",
  ".devcontainer",
  ".github/workflows",
  "dab",
  "dab/host",
  "dab/ui",
  "dab/ui/src",
  "dab/ui/src/screens",
  "dab/ui/src/components",
  "dab/ui/src/data",
  "dab/ui/src/generated",
  "db",
  "db/migrations",
  "db/generated",
  "scripts",
  "tests",
  "tests/sql",
];

export function starter(): Files {
  const files: Record<string, string> = {};
  for (const dir of roots) {
    const full = join(template, dir);
    if (!lstatSync(full, { throwIfNoEntry: false })?.isDirectory()) continue;
    for (const entry of readdirSync(full, { withFileTypes: true })) {
      const path = dir ? dir + "/" + entry.name : entry.name;
      if (entry.isFile() && allowed.some((pattern) => pattern.test(path))) {
        files[path] = readFileSync(join(template, path), "utf8").replaceAll("\r\n", "\n");
      }
    }
  }
  const rebuilt = compile(files, getModel(files));
  for (const [path, content] of Object.entries(rebuilt))
    if (files[path] !== content) throw new Error("Rebuild template output: " + path);
  return files;
}

export async function packageStarter(files: Files = starter()) {
  const manifest = parse("PackageManifest", {
    schema: 1,
    release,
    workspace: "1",
    compiler: "1.0.0",
    dab: "2.1.5",
    esbuild: pkg.dependencies["esbuild-wasm"],
    monaco: pkg.dependencies["monaco-editor"],
    revoked: false,
    files: await fileIndex(files),
  });
  return { files, manifest, hash: await digest(manifest) };
}
