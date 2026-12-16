# Build a SQL app in the browser

This directory builds separately from the Developer Hub Pages site. Use Node 24 and run these commands from `hosted/`.

```sh
npm ci
npm run setup:starter
npm run check
npm test
npm run test:parity
npm run test:export
npm start
```

The contracts in `packages/contracts/schemas` describe the template, workspace protocol, publish approval and evidence. Run `npm run contracts` after editing a schema and commit the generated types. The build compiles schema checks ahead of time for a browser security policy that prohibits dynamic code generation.

The first variant is `task-board/react-dab`. Browser capability does not change the desktop starter status. The editor, preview and hosted app have distinct origins. Only the editor receives account consent. Tests use synthetic data and require no real GitHub or Azure account. Keep live publishing off until a controlled test environment is qualified.

## Browser walkthrough

Open [the local workspace](http://127.0.0.1:4173/) after starting both origins with `npm start`. The preview on port 4174 only accepts messages from the workspace. Leave both ports available. Change the business name and press Enter. Add Customer reference from Data, inspect its migration in Changes, edit a task, and try an invalid TSX change in Code. Refresh the page. The browser keeps the draft and resets sample rows. Choose **Recover source** to compare the broken component with its last working version. Download the current source if you need a copy. Restore that file, then use **Undo** and **Redo** to check both versions. Restoring the model regenerates its SQL and client files. Restoring the entire draft replaces later edits too. Another tab editing the same revision gets a separate local URL on a write conflict.

While a preview is pending, paused or broken, this browser can keep one previous set of editable files with the draft. A successful render retires it. Previewing only checks the sample screen. Run project checks before publishing. When space is tight the latest edits take priority. If there is no previous preview, the recovery dialog offers the starter. **Reset file** in Code uses the starter, or the saved GitHub version for an added file. An unsaved new file has no reset version.

On a phone use Preview, Properties, Data and Publish. Open Workspace tools to reach code, project history, agent work and diagnostics. Clearing browser site data removes drafts. Before moving to a different browser or device, use **Download project**. On the new device use **Open ZIP** in the footer or Workspace tools to [review and restore the project](docs/starter-updates.md#restore-a-workspace-zip) without signing in. Do not put sensitive material in application source, sample data or task text.

Use `npx playwright install chromium firefox webkit`, `npm run build` and `npm run test:browser` for the browser matrix. Playwright starts the loopback hosts if needed. Automated axe checks run in Chromium. They supplement manual keyboard, assistive technology and real-device review.

For a deployable package, isolated API checks and cutover instructions, follow the [hosting guide](docs/hosting.md).

The build produces two separate static roots under `dist/`. Configure `WORKSPACE_ORIGIN`, `PREVIEW_ORIGIN` and `HUB_URL` before building for other hosts. Use distinct HTTPS origins and a trailing slash on the Hub base URL. Deploy the generated response headers with the assets. The preview has no account authority and no network API bridge. Its opaque frame may run code that you edit, so only supply synthetic data. Usage reporting defaults off. In **Diagnostics**, choose **Problems** and expand a step for help. You can [inspect recent activity](docs/operations.md#inspect-recent-activity) and download the full local report without enabling usage reporting.

### Get the original starter without the editor

On the Team task board page, choose **Browser** and follow **Starter ZIP and checksum**. With the local workspace running, [open the starter page](http://127.0.0.1:4173/starter.html) directly. The page works without JavaScript or sign-in. Choose **Download starter ZIP**. You can compare the downloaded file with the SHA-256 on that page.

The ZIP is a clean copy of the browser starter. It includes the sample app, SQL files, tests and workflows. To work with it online when the editor is available, choose **Open ZIP** to create a separate draft. To keep your own edits, open your existing draft and choose **Download project**.

### Use a host without GitHub

A build with provider simulation off and no GitHub configuration offers **Export**. Review the files, choose **Check types locally** and download the project. **Continue in VS Code** explains how to open it. On a new device, **Open ZIP** restores the current source. Sample row changes stay in the preview.

**Build with an agent** can still help you write a brief. Try a built-in change in the browser or select **Copy brief** for a tool you trust. Copy unsent text before leaving the tab. The ZIP excludes that text. Template briefs outside the runnable board have their own **Download ZIP** with just the two reviewed documents.

A configured host can also pause new agent work independently of GitHub saving. In that case you can still use **Save to GitHub only** and take the project to your own editor. See the [local host checks](docs/hosting.md#exercise-the-release-locally).

### Trace a field from the app to SQL

1. Open **Data**, choose a table and select a field name. Inspect the app sources, Data API Builder (DAB) entity, SQL view, write procedure for Tasks and migration. The links search the current draft for starter references. When a component has changed, a missing match opens the file without selecting a line. Check customized behavior in Code.
2. Choose **Try sample query**. Inspect the local GET response for the selected column and row IDs. The Data grid and these examples use original synthetic rows. Your preview edits stay in the interactive board. A field added to an existing row starts empty.
3. In Design or API, use **Trace a task field**. Follow the GET, SQL view or `dbo.Tasks` link for the selected field. For a specific relationship, use **Open diagram** in Data. A task must have a project and may have an assigned member.
4. Enter **Customer reference** as a field label in Tasks. Choose **Review SQL changes** to inspect the migration and expand the read and write changes. The same view and procedure remain exposed through DAB. Choose **Back to field** to revise the settings or **Apply field** for a single undoable draft edit. This step never runs SQL or changes a server.
5. Inspect `customerReference` to follow its generated type, card or form, client request, access rules and migration. A write that omits an added field preserves its value. Passing null clears it. Updating or deleting a task requires the expected version.

### Change a label without changing the database

In **Data**, select a custom field and choose **Edit display**. Enter a unique label, choose whether to show it on the card and open **Review file changes**. The task form still includes the field. Apply both changes in one edit or press Escape to discard. Undo and redo are available in this tab.

The two display files are `model/app.json` and `dab/ui/src/generated/model.ts`. The SQL name, type, prior migrations and stored values stay the same. If regeneration would change another file, the editor stops. Inspect the model and generated files first. Check your preview if you customized a component or hard-coded a label.

### Keep every digit in a decimal amount

1. In **Data**, label a new field **Estimate**, choose **Decimal (2 places)** and select **Apply field**. Check the generated change to `dbo.Tasks`. Existing tasks start with an empty estimate.
2. In **Design**, open a task. Try `6.109` and check that you cannot save it. Enter `6.1` and save. The card shows `6.10`. Reopen it, then clear the amount to store null.
3. In **API**, build a sample command and enter `9007199254740993.01`. Expand **Request headers and body**. Both the payload and the resulting row use a string so every digit survives.

SQL uses `decimal(18,2)`. Enter up to 16 whole digits, an optional leading minus sign and up to two decimal places. Use a period and omit grouping separators. The API accepts a canonical two-place string such as `"12.50"` or null. A retained app that omits this field leaves its value unchanged on update.

### Build a query on sample data

1. Open **API**, select **GET /api/tasks** and choose **Build a sample query**. Set **Filter field** to **Due date** and **Equals** to **Empty (null)**.
2. Order by ID, choose **Descending** and use two rows per page. Clear the selection and check **ID**, **Title** and **Due date**. Review the path and first row.
3. Select **Use query**. Check for tasks 30 and 20. Move to the next page for 10 and 6. Edit **Path and query** to start from page one. Canceling a new query keeps your earlier path.

Try members, projects or your own task fields. Read examples use the original synthetic rows, separately from edits inside the preview. The path runs in this browser only. The small parser supports one equality filter, one sort field, selected columns and 1 to 100 rows per page. Use single quotes for text, dates and exact amounts, double an apostrophe inside a string and use unquoted integers, Booleans and `null`. Try `$filter=estimate eq '12.50'`. The view sends decimal fields as text, so the sample editor excludes them from ordering.

Local pages use the sample rows in memory. SQL comparison rules and DAB continuation links can differ. For complete pages, use ID or another required sort field. A hand-written sort on a field with empty values can skip rows on the server. See the [SQL checks](docs/validation.md#optional-sql-checks).

### Try a write without a server

In **API**, choose **Try a write**. From **Project** you can also choose **Explore task commands** and **Build a sample command**. Each run uses a fresh in-memory copy of the original rows and the fields from your current model. Enter synthetic values only.

1. Keep **Update task**. Select a sample, edit its title and set any custom fields. The example starts with a status change. Expand **Request headers and body** to inspect the request ID, action and JSON-encoded payload. An empty optional field sends null.
2. Choose **Retry the same request** and **Run sample**. Inspect the two receipts and the columns that changed. An identical retry returns the original result. The row advances once.
3. Choose **Edit from an older version**. Another edit runs first. Your stale version gets `version_conflict`. Compare the current row with what you tried to save. **Reuse the ID with a changed request** shows `request_id_conflict`. **Omit the required title** shows `invalid_request`.
4. Try a create or delete. Only an existing task has a version. Delete sends only the ID and version in its payload.

The starter client serializes and interprets the command against the in-memory sample. The demo never calls DAB, uses a signed-in identity or sends a request to the preview. Closing it discards the values. The preview board, activity list, source and saved project remain independent.

Under **Project → Run checks**, the starter client now checks filters, literal search, replay, stale writes and preservation of newer fields across an edit from an older version. It also checks that explicit nulls clear values. Check the source result separately. Use [local SQL verification](docs/validation.md#optional-sql-checks) or verify the saved commit for database evidence.

### Follow a board change through the API

Save a task in Design. In **API** look under **Preview activity** for `POST /api/task-commands` and the three reads after it. The newest entry appears first. **Show example** opens a request for the same endpoint and client outcome using starter rows. Choose **View SQL** for the corresponding read-only view or procedure. From Data, select Members or Projects and follow the view name to open the matching example.

The preview uses the in-memory client. A single sample snapshot stands for the three read endpoints. Write activity describes the client outcome. For `POST /api/task-commands`, inspect `value[0].code` even on HTTP success. The pinned local DAB build returns HTTP 201 for `applied`, `invalid_request`, `version_conflict` and `request_id_conflict`. Access and availability errors can happen before the procedure runs. A successful automatic refresh after saving in the sample app can follow an applied or replayed receipt.

Only the latest 24 entries for the current preview are kept in memory. Clearing them leaves your sample rows alone. Rebuilding, resetting sample data or closing the frame starts a fresh list. If the current build fails, check the warning about the last working version. The list contains no queries, request bodies, row values or credentials. A custom preview may produce incomplete or misleading entries. Always run the saved project checks separately.

### Find or copy a local draft

Choose **Drafts** in the footer or **Browse local drafts** in Project or Workspace tools. Open another draft in a new tab. Use **Refresh drafts** after a save in a different tab. Each page checks up to ten local keys, including earlier projects saved to GitHub before making any source edits. Older drafts may have no saved time. Listing them runs no app code and makes no GitHub or Azure request.

**Duplicate draft** copies the model, editable files and tests using the current starter. **New local draft** starts from the original template. Neither copies a GitHub connection, task history, deployment record, sample changes or undo history. The workspace switches to the new draft after saving. With unsaved work or a pending action, keep the current tab open and use the separate link if offered. If storage fails, download your work before leaving.

A draft link identifies local data in this browser profile. A different device needs the project ZIP or access to the saved repository. If the browser has no copy of a linked draft, it shows the starter and offers to open a ZIP. To remove a draft, open it first and choose **Project** → **Manage resources** → **Remove local copy**. This leaves real repositories, jobs and Azure resources in place.

### Keep working if the full editor cannot start

In **Code**, switch between **Text editor** and **Full editor**. On phones, use **Workspace tools** → **Code**. The phone starts with the text editor. Both use the same draft and read-only rules.

If a full editor script fails, a download takes over 15 seconds or a language worker stops, continue in the text editor. Your latest accepted changes remain in the workspace. Check the save indicator or download the project before you reload. The text editor stays active when you return to Code in this tab after a failure. Choose **Full editor** to try again. A browser can remember a failed script request until refresh.

The workspace rejects files over 512 KiB and text containing null characters or unpaired surrogates. Both editors restore the last accepted text. You can still keep incomplete source while repairing a syntax error.

### Find a file or a line

In **Code**, choose **Find in project** or press Ctrl+P (Command+P on macOS). Type **TaskCard**, **views.sql:8** or **:15:4** to go to a file or a line and column in the current file. Recent files appear first until you reload. Use the arrow keys to move through results, Enter to open and Escape to return. The same keys navigate the desktop file list. Home and End jump to its ends.

Switch to **All text** or press Ctrl+Shift+F (Command+Shift+F on macOS) and try **task.title**. The search checks the current draft, including unsaved edits and read-only project files. The first 100 literal matches include a line, column and excerpt. Select **This file** or **Match case** to narrow the list. Selecting a result focuses and selects the matching text in either editor. In the simple text editor Ctrl+F or Command+F searches the open file.

Choose **Copy file path** for the project-relative path. If the clipboard is unavailable, copy the selected path yourself. For a generated file, use its link to the model or inspect fields in Data. The workspace keeps search text, source excerpts, paths and history out of diagnostics.

### Follow a definition or format a file

In **Code**, open `components/TaskCard.tsx`. Place the cursor on the call to `displayDate`. Choose **Source tools** → **Go to definition** or press F12 in the editor. The workspace opens `data/board.ts` and selects the definition. Use **Source tools** → **Back to TaskCard.tsx** to return. This works in both editors. Lookup searches the draft's TypeScript sources, including generated declarations. It does not search installed packages or download type libraries. Use **Find in project** for other files.

For an editable TypeScript, TSX, CSS or model JSON file, choose **Source tools** → **Format file** or press Shift+Alt+F in the editor. Review the changes or expand **Full formatted file**. Choose **Keep original** or **Apply formatting**. You can undo the entire edit in one step. Changing the draft closes an old review.

The browser loads Prettier on demand with a fixed set of parsers. Source stays on the device. The workspace ignores project plugins and settings, skips embedded code and rejects a formatted file larger than 512 KiB. A failed or canceled request keeps the original text. Use the buttons if your browser reserves a shortcut.

### Check the current app source

Choose **Check types** in Code or **Run checks** in Project. In Project, the first row checks your edited React app. The other three checks exercise the starter's sample client. You can keep editing while types are checked. An edit cancels the old check and clears its results.

Try replacing `{task.title}` with `{model.unrecognizedSetting}` in `TaskCard.tsx`. The app can render with a blank title. Run the check and choose the reported error to jump to the property. Correct it and run the check again. The list shows up to 20 errors, with syntax errors first. For `{task.ticketRef}`, use **Open Data** to add a field named Ticket ref. TypeScript allows dynamic task fields, so names missing from the generated type appear as separate suggestions. The check covers direct property access and skips dynamic bracket lookups.

The browser loads a fixed declaration library on demand (about 1.2 MB before compression) and checks the client with the editor's TypeScript compiler in a disposable worker. The checker has no package installer or remote import resolver. Checking sends no source. It covers the starter's client TS and TSX files, React, DOM, JSON and a small set of build environment declarations. It does not check tests, arbitrary packages or every bundler feature. Run verification against the saved revision for the full build and SQL checks.

### Keep a component selectable

In **Code**, open `TaskCard.tsx` and remove `data-slot="card"` from the button. The app can still render, but **Select** can no longer identify the card. Choose **Review binding** in Code or Design to inspect the one-attribute change. **Restore binding** preserves your other edits. Switch to **Select** in Design and click a card to verify the result. **Undo** reverses the change.

The browser checks the task card, form and header when you edit their source. The check runs locally in a separate worker using the editor's TypeScript parser. With custom markup, dynamic attributes or more than one possible target, inspect the element in Code. **Keep custom component** silences the warning for the chosen version in this tab until reload. The component picker still works. A marker helps canvas selection. It cannot guarantee how custom markup displays each field.

### Continue in VS Code or Codespaces

On **Project**, open **Continue in VS Code**. **Download project** contains your current draft. **Download saved revision** includes the approved brief and task records exactly as saved, even if you kept editing the draft. A matching deployment receipt can be included explicitly. The workspace checks repository ID, commit and SHA-256 source digest first. Keep the receipt out of version control. In the matching MS SQL preview, open the freshly extracted folder and choose **Compare extracted files** before installing packages. The extension checks the saved bytes against the local receipt in Restricted Mode. Check the workflow and active Azure state separately.

### Compare the saved project with the recorded app

On **Project**, look for the two commits under the test environment. A new save or a restore can put GitHub ahead of the app in your last deployment receipt.

1. Choose **Compare with recorded app**. Check the repository and both commits. Reconnect the original GitHub account if needed.
2. Choose **Read recorded commit**. The workspace checks access and reads that exact commit from the selected private repository. The files must match the receipt and a recognized starter. The workspace never runs them as part of this check.
3. Pick a changed file to compare. Removed lines come from the recorded app and added lines from the saved revision. Local edits stay separate.
4. Choose **Download recorded app** for its source. Include the receipt only if you want its repository and run IDs in this ZIP. Open the newer saved ZIP and the recorded app in separate folders. A restore can leave the database on a newer schema. Check current releases and migrations before applying SQL.

A local receipt identifies a previous action. Use **Manage resources** to check whether the environment still exists and which version is active. Closing the comparison discards the retrieved files from that view. The next inspection reads them again.

For a download without a receipt, use **Compare with bundled starter** in the matching extension. It checks the files on disk using the original starter file hashes packaged with MS SQL. Changes in your draft or the published starter can produce differences. Check the ZIP checksum on the [starter page](#get-the-original-starter-without-the-editor) separately.

### Open a Codespace

**Open in Codespaces** reviews GitHub's [default branch link](https://docs.github.com/en/codespaces/setting-up-your-project-for-codespaces/setting-up-your-repository/facilitating-quick-creation-and-resumption-of-codespaces). Check the branch, actual commit, access and costs before creating a Codespace. Simulation offers no live link. In either environment follow the [starter guide](templates/task-board/react-dab/README.md) to use the in-memory preview or `npm run dev:sql` with a real disposable SQL Server database and a simulated owner. Stop the session from the terminal. Keep all ports private.

For cross-repository verification build both origins, install Playwright and run this from `hosted/`.

```sh
npm run test:browser -- --grep "desktop handoff|accepted task" --output test-results/handoff
```

The test prints `SQLAPP_BOARD_FIXTURE` for Chromium's extracted personalized ZIP. Point that environment variable at the printed path while running the SQL app project tests in the matching MSSQL extension checkout. This path starts with Equipment loans, applies the reviewed source, and compares the matching migration and app digest with the simulated receipt. Import in Restricted Mode needs no provider token. A rerun replaces that test output.

### Measure preview performance

The build compiles a sample client from the reviewed starter. The worker compares all UI files with that client and regenerates the typed model before using the precompiled code. Visual changes pass validated serialized data. A TSX, CSS or other source change triggers the on-demand WebAssembly compiler. Both paths render in the same isolated frame.

With the local server running and other test suites stopped, use `npm run test:performance` for 20 Chromium profiles or `npm run test:performance -- 5` for a short run. This reads the same bounded diagnostics as the local export. The output includes time to first preview, edit-to-preview latency, reload and uncompressed initial response bytes. Each `editPreview` observation includes the wait after typing. The script checks the first one against the independent first-edit markers. See [timing and failure categories](docs/operations.md#what-is-recorded). Loopback timing excludes production network conditions.

Builds stage both sites and the bundled Function before replacing their generated directories. Failed builds leave the previous output in place. An unrecognized prior file is kept outside the served roots under `.cache`. Check the build warning before clearing that directory.

## Try the Developer Hub gallery

The public site offers the editor only when the site owner has set `sqlapp_workspace` to a trusted HTTPS origin and published an eligible release. To test locally, run `npm ci` and `npm run build:site -- --workspace` at the repository root with Ruby, Bundler and the gems installed. The flag uses `hosted/hub.local.yml` with analytics disabled. Run `npm run check:links`. From this directory run `npm run serve:hub` alongside `npm start`. Open [Templates](http://127.0.0.1:4175/templates/) and choose **Runs in browser**. Select the task board and try Browser, VS Code and Prompt. The existing desktop prompt and its Next.js stack are separate from this preview.

In the idea box, try **Equipment loans**. The gallery matches borrower, due date and return requirements to the task board. Choose **Try equipment loans** for the browser example or **Build with an agent** to review the suggested request. The link adds a single public fragment, `#equipment-loans`, that the workspace consumes once. The text you enter stays on the gallery page. **Copy my idea** puts it on your clipboard to paste into the editor.

`npm run test:hub` exercises the generated site, including history, offline links, keyboard focus, phone controls and the launch URL. It can start the local servers as needed. To check a staged project site, supply its `HUB_REPOSITORY` containing `_site` and a loopback `HUB_URL` including the base path. Set `SITE_BASEURL` to that path when running the link checker.

The versioned descriptor in `_data/sqlapp/browser.json` names the browser package and its [evidence](docs/task-board-react-dab-1.0.0.md). Disable it by setting its status to `disabled` and rebuilding the Hub. An empty workspace origin has the same effect. The v1 catalog and VS Code prompt remain available. Remove a compromised package at the editor origin as well.

## Operation and recovery

See the [Azure test app guide](docs/azure-test-app.md) for the deployment rehearsal, consent and cost review, protected release, SQL checks, recovery and resource cleanup.

See [operations and recovery](docs/operations.md) for emergency pauses, log fields and queries, private evidence, incident handling and the limits of opt-in usage measurements. Test with synthetic input before enabling a service.

The test resource group has a seven-day review date. A later deployment keeps that date. Open **Manage resources** and refresh the inventory to see it. **Download calendar event** creates an optional private [iCalendar](https://www.rfc-editor.org/rfc/rfc5545.html) file on this device. Import it once, add your own private context and choose a reminder in your calendar. The file leaves out app names and links. No calendar connection, automatic alerts or deletion are enabled.

For earlier saved boards see [starter updates](docs/starter-updates.md) for recovery, review, re-verification and the historical release tests.

## Local release checks

Run `node scripts/validate.ts` after installing both projects and the starter. The [local validation guide](docs/validation.md) covers grouped checks, the result file, prerequisites and the optional manual Actions workflow.

Install Chromium with `npx playwright install chromium` before the parity check. The test compares an esbuild fixture bundle and a Vite build with a fixed clock. Screenshots are in `.cache/parity`. The export check uses npm and the .NET 10 SDK in a separate fresh directory. To run the generated app directly, see [the task board](templates/task-board/react-dab/README.md).

`npm run test:sql` requires .NET 10 and Docker. Set `BOARD_CONTAINER_ENGINE=podman` to select Podman. This launches isolated SQL Server 2022 containers and requires accepting the [container license terms](https://go.microsoft.com/fwlink/?LinkId=746388). It exercises cold schema setup, additive migration, grants, concurrent writes, the packaged DAB guard and a simulated Easy Auth proxy on loopback. A passing run provides local evidence only.

## Start a project without a browser preview

Open a [blank brief](http://127.0.0.1:4173/?intent=brief&template=custom) or a [CRM project](http://127.0.0.1:4173/?intent=brief&template=crm-lite). Review two Markdown files, download them or save them privately. Follow the [project brief walkthrough](docs/project-briefs.md) for GitHub permissions, recovery and provider handoff.

## Try a change in the browser

Try **Project → Add a form → Ask an agent**. Review the problem report request, then choose **Try example in browser**. You can run the [form walkthrough](docs/agent-review.md#add-a-problem-report-form) without sending a request. Keep the changed source with **Apply to draft** or go back and edit the brief.

Under **Project** choose **Try an example**. Use **Equipment loans**, **Due soon**, **Problem report form** or **Reference field** to try a change in an isolated preview, inspect the file diff and apply it to the draft. This requires no account. The [loan walkthrough](docs/agent-review.md#try-equipment-loans-without-an-account) covers checkout, return, SQL changes and undo.

## Work with an agent

See the [provider setup, local walkthrough and review guide](docs/agent-review.md) to rehearse a task, compare a proposal with the saved source and check a human merge. Direct provider dispatch defaults off outside the simulator.

## Save a private project

### Check the draft before saving

Open **Publish** or review a GitHub save from an agent request. Select **Check types locally** before connecting an account or while reviewing the files. The workspace checks the current draft in a browser worker. You can cancel, edit and retry. The status changes after an edit. Selecting **Review type errors** opens local results. Choose the file and line to jump to the source. Leaving save review means you need to review the save again.

- **Possible credential** identifies the first file and line that needs review. For editable source, select **Review line** and replace any private value with a reference before saving. Project briefs and agent tasks check both text fields. The checks recognize some common formats and can miss private data or flag an example. Read the full project before sharing.
- **Download project** keeps the original files, including flagged text. Check the ZIP before sending it anywhere. For an earlier save, read the [recovery guide](docs/starter-updates.md).
- A preview can run even when a type check fails. When the preview itself fails, open the error, try **Recover source** or use **Download a ZIP instead**. An invalid app model prevents a new save.
- A GitHub save commits the current files to the repository’s default branch, including any source errors. It does not create a separate repair branch. **Ask an agent about TS…** on an editable app file prepares a suggestion with an error number and location. You can review and edit it. Saving the project still shares its source. Review the [handoff](docs/agent-review.md) and the actual files first.
- A pending save uses only its previously approved files. Check the repository and candidate commit. **Resume save** can reconcile that revision even if a later draft needs a model repair. New edits stay in this browser. A pending save from an earlier starter still requires [separate recovery](docs/starter-updates.md).

### Save or reopen a repository

From **Publish**, connect the demo account and choose **Save to GitHub only**. The loopback simulation persists a synthetic GitHub repository independently from the draft. You can reload, reconnect, compare files, verify a revision and recover an interrupted operation. The demo account never leaves the browser. Simulation is unavailable on HTTPS deployments. Set `SIMULATE_PROVIDERS=off` on loopback to check the disabled state. No credentials are needed to develop or test here.

To prepare an actual host, read [the Function guide](services/auth/README.md). For selected repositories use Metadata read, Contents write and Workflows write. Request Actions write to enable verification. [Creating a personal repository](https://docs.github.com/en/rest/repos/repos?apiVersion=2026-03-10#create-a-repository-for-the-authenticated-user) through the workspace also requires Administration write. Prefer the manual README path when this broad permission is inappropriate. Additional PR and agent permissions require separate review. The connection is an expiring GitHub App user session in the trusted workspace. The workspace uses [GitHub REST version 2026-03-10](https://docs.github.com/en/rest/using-the-rest-api/api-versions) and validates private ownership, repository ID, installation access and the actual default branch. An authorized user can inspect a private repo initialized with a README or reopen a compatible saved project by name.

To rehearse an organization save, choose **Use an organization repository** and check access for `demo-team`. Enter `team-pilot` in **Repository name**, inspect the initialized repository, review the README and select **Replace README and save**. This path checks an existing private repository, its installation, your write access, and the first commit. Create the repository under your own login in the organization with a README only. The original commit must be attributed to you. The workspace never requests organization repository creation. An organization member with access can see the files.

Use an isolated repository that permits only the intended triggers. Protect all other assets of the organization. For a real Azure test, only an enrolled private organization repository with an independent required reviewer can qualify. [GitHub environment rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#required-reviewers) limit private required reviewers to Enterprise. Personal projects support saving, agent work, verification and a read-only Azure check. The live enrollment list starts empty.

A pending intent is recorded locally before a write. The save uses a [Git tree](https://docs.github.com/en/rest/git/trees?apiVersion=2026-03-10) with explicit regular text files and a non-forced reference update. The reference is rechecked. A creation timeout uses a random description marker to reconcile the intended repository. If the marker is missing, review the initialized target manually. On drift, compare both sides, resolve overlapping files and save again. Protected changes, additional automation, unsupported modes, foreign owners, lost privileges and branch protections can block a save. Use ZIP export and GitHub’s own review tools to continue. Never weaken a ruleset to complete this flow.

Verification requires explicit approval of SQL Server container terms and GitHub Actions usage. It checks the full source digest and commit. The browser corroborates the [workflow run](https://docs.github.com/en/rest/actions/workflows?apiVersion=2026-03-10) and required steps for its current attempt. If an acknowledgment is lost, refresh checks to match the operation before retrying. Disconnect clears the in-memory credential. It does not remove the app installation, browser files, remote repository or any running jobs.

Run `npm run test:stage` for a separate HTTPS configuration under `.cache/host`. Playwright intercepts the deployments, authorization pages and GitHub REST traffic. It exercises the real workspace build and Function handler with synthetic inputs and checks metrics consent, callback recovery and storage. No host, user account, billable operation or cloud resource is created. Qualify real TLS, edge headers, installation scope and Actions availability separately on a controlled staging deployment.
