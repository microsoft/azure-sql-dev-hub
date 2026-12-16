import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Deployment } from "../apps/config.ts";
import type { Controls } from "../packages/checks/controls.ts";
import { archive } from "../packages/contracts/integrity.ts";
import { sha256, type Files } from "../packages/contracts/index.ts";
import { copyText } from "./platform/text.ts";

// This page works even if app.js or the service API cannot start. Generate
// the ZIP only from the same allowlisted starter as the editor. Do not read
// any user project or take input from the browser URL.
export async function starterPage(root: string, files: Files, config: Deployment, controls: Controls) {
  const paused = controls.paused.some((key) => key === "package" || key === "launch");
  const zip = paused ? undefined : archive(files);
  const checksum = zip ? (await sha256(zip)).slice(7) : "";
  if (zip && !/^[a-f0-9]{64}$/.test(checksum)) throw new Error("Invalid archive checksum");
  const filename = "task-board-" + checksum + ".zip";
  const hub = new URL("templates/", config.hub).href.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  if (zip) writeFileSync(join(root, filename), zip, { flag: "wx" });
  copyText("apps/web/starter.css", join(root, "starter.css"));
  const body = zip
    ? `
    <p class="lead">Get a clean copy of the starter without your browser edits, saved drafts or deployment receipts.</p>
    <div class="actions">
      <a class="button primary" download="task-board.zip" href="/${filename}">
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>
        Download starter ZIP
      </a>
      <a class="button" href="/">Open workspace</a>
    </div>
    <p class="size">${Math.ceil(zip.byteLength / 1024)} KiB · ${Object.keys(files).length} files · No sign-in needed</p>
    <section>
      <h2>What’s included</h2>
      <ul>
        <li>A React and TypeScript app with sample projects, people and tasks</li>
        <li>SQL migrations, permissions and the Data API builder service</li>
        <li>A development container, tests and GitHub Actions workflows</li>
      </ul>
    </section>
    <section>
      <h2>Use your copy</h2>
      <p>To work in your browser, open the workspace and choose <strong>Open ZIP</strong>. You can also extract the archive, open its folder in VS Code and follow <code>README.md</code>. Review the files before running any commands.</p>
      <p>To keep changes from an existing draft, return to that draft and choose <strong>Download project</strong>.</p>
    </section>
    <section class="digest">
      <h2>ZIP checksum · SHA-256</h2>
      <code data-digest>${checksum}</code>
      <details><summary>How to compare the download</summary>
        <p>Run the command for your system in the download folder. Compare all 64 characters with the value above, ignoring case. If they differ, discard the file and download it again.</p>
        <p>PowerShell</p><code>Get-FileHash task-board.zip -Algorithm SHA256</code>
        <p>macOS</p><code>shasum -a 256 task-board.zip</code>
        <p>Linux</p><code>sha256sum task-board.zip</code>
      </details>
    </section>`
    : `
    <h2>Starter downloads are paused</h2>
    <p>Try again later or browse other templates. This page does not open or change a saved draft.</p>
    <a class="button" href="${hub}">Browse templates</a>`;
  writeFileSync(
    join(root, "starter.html"),
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="referrer" content="no-referrer">
  <title>Team task board starter | Azure SQL Developer Hub</title>
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="/starter.css">
</head>
<body>
  <header><nav aria-label="Templates"><a href="${hub}"><span>SQL</span> Developer Hub</a><span aria-hidden="true">/</span> Templates</nav></header>
  <main>
    <p class="eyebrow">Browser starter · React + Data API builder</p>
    <h1>Team task board</h1>${body}
  </main>
</body>
</html>
`,
    { flag: "wx" },
  );
}
