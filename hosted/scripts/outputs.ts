import { join, dirname, basename } from "node:path";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from "node:fs";

const layout = {
  web: {
    required: [
      "app.js",
      "index.html",
      "controls.json",
      "starter.json",
      "starter.html",
      "starter.css",
      "ui-types.json",
      "staticwebapp.config.json",
      "esbuild.wasm",
      "github.html",
      "azure.html",
      "formatter-license.txt",
      "formatter-notices.txt",
      "workers/format.js",
      "workers/compile.js",
      "workers/restore.js",
      "workers/typescript.js",
    ],
    generated:
      /^(?:(?:index|github|azure|starter)\.html|starter\.css|task-board-[a-f0-9]{64}\.zip|(?:starter|ui-types|controls|staticwebapp\.config)\.json|esbuild\.wasm|formatter-(?:license|notices)\.txt|(?:app|azure)\.(?:js|css)(?:\.LEGAL\.txt)?|fonts\/[\w.-]+-[A-Z0-9]{8}\.ttf|chunks\/[\w.-]+-[A-Z0-9]{8}\.(?:js|css)(?:\.LEGAL\.txt)?|workers\/(?:compile|format|restore|css|editor|json|typescript)\.js(?:\.LEGAL\.txt)?)$/,
  },
  preview: {
    required: ["index.html", "staticwebapp.config.json", "boot.js", "runtime.js"],
    generated: /^(?:index\.html|staticwebapp\.config\.json|(?:runtime|boot)\.js(?:\.LEGAL\.txt)?)$/,
  },
  api: {
    required: ["index.js"],
    generated: /^index\.js(?:\.LEGAL\.txt)?$/,
  },
};
type Part = keyof typeof layout;

// Never follow junctions in build parents or replace an output symlink.
function directory(root: string, child: string) {
  const path = join(root, child);
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path);
  if (!lstatSync(path).isDirectory() || realpathSync(path) !== path)
    throw new Error("Expected a local build directory");
  return path;
}
function generated(part: Part, path: string, prefix = ""): boolean {
  for (const item of readdirSync(path, { withFileTypes: true })) {
    if (
      item.isDirectory() &&
      part === "web" &&
      !prefix &&
      ["chunks", "fonts", "workers"].includes(item.name)
    ) {
      if (!generated(part, join(path, item.name), item.name + "/")) return false;
    } else if (!item.isFile() || !layout[part].generated.test(prefix + item.name)) return false;
  }
  return true;
}

export function validateOutput(part: Part, path: string) {
  if (
    !lstatSync(path).isDirectory() ||
    !generated(part, path) ||
    layout[part].required.some((name) => !lstatSync(join(path, name), { throwIfNoEntry: false })?.isFile())
  )
    throw new Error("Unexpected or incomplete build for " + part);
}

// Build all sites off the serve path. Only exchange directories after every
// compiler succeeds and every output has been checked. Keep unknown prior
// files outside the serve path for manual inspection.
export async function buildOutputs(
  workspace: string,
  trial: boolean,
  produce: (target: string) => Promise<void>,
) {
  const root = realpathSync(workspace);
  const cache = directory(root, ".cache");
  const parent = trial ? directory(cache, "host") : directory(root, "dist");
  const parts: Array<[Part, string]> = [
    ["web", join(parent, "web")],
    ["preview", join(parent, "preview")],
  ];
  if (!trial) parts.push(["api", join(directory(directory(root, "services"), "auth"), "dist")]);
  const staging = mkdtempSync(join(cache, "sql-build-"));
  let preserve = false;
  try {
    await produce(staging);
    for (const [part, live] of parts) {
      const path = join(staging, part);
      validateOutput(part, path);
      const old = lstatSync(live, { throwIfNoEntry: false });
      if (old && (!old.isDirectory() || realpathSync(live) !== live)) throw new Error("Unsafe build target");
      if (old && !generated(part, live)) preserve = true;
    }
    const undo: Array<() => void> = [];
    try {
      for (const [part, live] of parts) {
        const before = join(staging, "previous-" + part);
        if (lstatSync(live, { throwIfNoEntry: false })) {
          renameSync(live, before);
          undo.push(() => renameSync(before, live));
        }
        const next = join(staging, part);
        renameSync(next, live);
        undo.push(() => renameSync(live, next));
      }
    } catch (error) {
      for (const restore of undo.reverse()) {
        try {
          restore();
        } catch {
          preserve = true;
        }
      }
      throw error;
    }
  } finally {
    if (preserve) console.warn("Previous output retained under .cache/" + basename(staging));
    else if (
      dirname(staging) === cache &&
      /^sql-build-[a-zA-Z0-9]{6}$/.test(basename(staging)) &&
      lstatSync(staging).isDirectory() &&
      realpathSync(staging) === staging
    )
      rmSync(staging, { recursive: true, maxRetries: 3 });
  }
}
