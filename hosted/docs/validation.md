# Check a workspace revision locally

Start with a full, clean Git checkout on a test machine without provider credentials. Use Node 24 and Git. Keep the Hub and `hosted/` from the same commit. Make sure the history includes the revisions named in `packages/contracts/previous.ts`. A ZIP or shallow clone leaves out evidence used by the release and upgrade checks.

## Quick check

Install both sets of locked dependencies and the starter. Run the first command at the Developer Hub root.

```sh
npm ci
cd hosted
npm ci
npm run setup:starter
node scripts/validate.ts
```

The default `checks` group runs the Hub checks, type checker, pin audit, historical upgrade checks, workspace and starter tests, development build and static package test. Look for a final `Passed` and inspect the local report. Keep a copy of the approved commit and packaging checksum separately. The runner can also help investigate local edits.

## Browser, gallery and exported app

1. Install the .NET 10 SDK and [Playwright browsers](https://playwright.dev/docs/browsers#install-browsers) with `npx playwright install chromium firefox webkit` in `hosted/`. Use `--with-deps` for a Linux machine that needs the supporting system packages. The ZIP check restores the exported project's npm and DAB dependencies in a fresh folder.
2. Prepare the gallery at the Hub root with Ruby 3.3, Bundler, `bundle install`, `npm run build:site -- --workspace` and `npm run check:links`. This writes the loopback gallery under `_site/`. Publish only from a separate production build.
3. Leave ports 4173, 4174 and 4175 available. A local Playwright run may reuse the servers from this checkout. Use a fresh machine or set `CI=true` with all three ports free to require new servers.
4. Run the following from `hosted/`. The last three groups can also run individually. Omitting `gallery` skips the Jekyll prerequisite.

```sh
node scripts/validate.ts checks browser gallery export
```

| Group | Local evidence |
|---|---|
| `browser` | Vite and preview parity in Chromium, editor, source type checks, recovery and starter changes in Chromium, Firefox and WebKit, then intercepted HTTPS sign-in and private project flows |
| `gallery` | Chromium checks for the staged gallery, including JavaScript fallback, project briefs, browser entry, keyboard and phone layouts |
| `export` | Clean dependency install, compilation, tests, UI and DAB packaging of a customized ZIP, plus a cross-check of the browser and installed TypeScript compilers on a deliberate property error (same file, diagnostic, line and column) |
| `host` | [Additional local tools](hosting.md#exercise-the-release-locally) for two separate static sites, a compiled Bicep template and a Node 22 Functions process with denial, synthetic exchange, private save, guided handoff and merge verification |

The `host` group can be added to the same command. When combined with `checks` it includes the package test once. For a performance sample run `npm start` and `npm run test:performance` in separate terminals after other tests finish.

### Check installed Edge and Chrome

To repeat the workspace suite with installed [Microsoft Edge and Google Chrome channels](https://playwright.dev/docs/browsers#google-chrome--microsoft-edge), start in `hosted/` after the quick check. Run the commands for the browsers present on this test machine. Omit the project flag to check both. The default validation groups still use the Playwright browser builds.

```sh
npm run test:browser -- --config playwright.channels.config.ts --project=msedge
npm run test:browser -- --config playwright.channels.config.ts --project=chrome
```

Each browser runs headless in an isolated profile. No package script installs or updates a desktop browser. Record browser and OS versions with the results. Device policies, including local sign-in or networking rules, can affect the test. Use an approved test environment and preserve those policies. Results go to `test-results/channels` so these runs can coexist with the desktop handoff fixtures from the default suite.

### Use separate ports in a second checkout

For a focused editor run, set both origins before building in a new terminal. Use two free loopback ports distinct from the gallery. For example, in PowerShell run

```powershell
$env:WORKSPACE_ORIGIN = "http://127.0.0.1:6573"
$env:PREVIEW_ORIGIN = "http://127.0.0.1:6579"
npm run build
npm run test:browser -- tests/browser/workspace.spec.ts
```

The editor, starter update, performance and [browser release into SQL](#follow-the-browser-release-into-sql) checks use that pair. Start the matching servers for performance as described above. The network assertions accept exactly these two origins. Keep the SQL prerequisites and terms below in mind. Use a fresh terminal and the default ports for the gallery and grouped validation.

## Optional SQL checks

Use Docker or set `BOARD_CONTAINER_ENGINE=podman`. These tests use SQL Server 2022, DAB, the three browsers and synthetic data. They run a local disposable SQL Server container, exercise schema and grant changes, simulate identity headers, pair a browser and verify a persisted write. The upgrade test adds Equipment to a board with five existing extension fields, runs the old and new production clients and checks loan creation, an ambiguous save, retry, return and deletion through DAB. Keep Docker or Podman running and check container cleanup after an interrupted run. Never point the tests at an existing database.

The same upgrade test sends the same typed commands to the starter's in-memory client and to DAB with a simulated owner. It compares the raw response, the receipt interpreted by the production client and the readback after every POST, including malformed updates, reused IDs, stale versions and deletion. It also runs the interactive **Try a write** update scenarios against distinct seeded rows and compares each receipt and changed row with the dialog's prediction. It verifies that omitting a newer column during an update preserves it and an explicit null clears it. This covers requests generated by the board and selected invalid cases. It does not emulate arbitrary SQL, user-provided JSON or an identity provider.

`tests/sql/read-parity.test.ts` compares 46 requests with a local SQL Server and the packaged DAB service. It checks each returned row, column, page boundary and continuation through the final page of the supported examples, plus selected HTTP 400 cases. This includes every required task sort field in both directions, text escaping, dates, empty values and new fields. The browser examples use synthetic rows and a small set of query options. They do not implement SQL collations or consume live continuation links.

Order by a required field for multi-page reads. With DAB 2.1.5 in a local test, ordering by `dueDate` across a mix of empty and populated rows could omit rows at the page boundary. For example, pages of three returned 26 of 30 rows descending or four of 30 ascending. The query builder offers required sort fields and the manual path editor warns about nullable sorts. The starter's default read uses the primary key.

Review the [SQL Server container terms](https://go.microsoft.com/fwlink/?LinkId=746388). Only if authorized to accept them, add the following flag or run this command for the SQL checks alone.

```sh
node scripts/validate.ts --accept-sql-container-terms
```

### Compare the original download with VS Code

1. Run `node --test tests/desktop-starter.test.ts` here. It compares the actual ZIP entries from the release generator with the list in `scripts/desktop-starter.mjs`. Review any changed set of original source paths before updating that list. The prepared extension contains file hashes only.
2. From the Hub root, use `npm run sqlapp:export -- ../vscode-mssql/extensions/mssql`. Format the exported TypeScript, briefs and thumbnails with the extension repository’s Prettier. Review the generated changes. This keeps the desktop reference independent of any file inside a downloaded project.
3. Use the [original download](../README.md#get-the-original-starter-without-the-editor) from the same revision. Extract into a new empty folder. Leave the files unchanged. Set `SQLAPP_STARTER_FIXTURE` to its absolute path before running the extension tests. The browser project suite checks this extra fixture in Restricted Mode.
4. Run the extension’s focused Restricted Mode smoke test in `extensions/mssql` with `npx playwright test --project=e2e test/e2e/sqlAppBoard.spec.ts`. It checks the original starter hashes before copying each expected file into a disposable workspace. It opens the project page, checks that package and database tasks are disabled, compares against the bundled starter, changes one file and exercises a synthetic receipt. See `docs/sql-app-browser-project.md` in the matching extension checkout.
5. Use a separate copy for a manual edit. Compare before installing dependencies. Inspect the number of changes and check that a receipt, unsupported folder or link never produces an original starter match.

## Rehearse the protected release jobs locally

The optional SQL group includes the two scenarios in `test:delivery`. For just these two scenarios, start from `hosted/` with the dependencies, Playwright Chromium, .NET SDK and container engine described above. Use this only if authorized to accept the SQL Server container terms. The success case starts two disposable SQL Server containers in sequence, installs the pinned app dependencies and packages DAB. Package restores and pulling a missing image may need network access. You can use the same engine setting as the other SQL checks.

```sh
npm run test:delivery
```

1. The test builds a disposable workspace and release checkout with a single fictional organization. It verifies that the regular checkout rejects that enrollment. Playwright intercepts both sign-ins, the GitHub App exchange, GitHub REST and Azure Resource Manager. The browser adds a field, saves to the private test repository, requests verification and approves the target, network and costs. In the success case the test compares every file with a known generated project and checks the actual dispatch inputs. It creates a fresh Git index and runs the snapshot, SQL, build and type checks from the generated verification workflow. Verification stays pending until all checks pass. The rejected approval case substitutes a successful verification status. Both cases close the tab with the protected release pending.
2. The test invokes the review, deploy and record entry points with synthetic job environments. It compares the exact approval text, rejects missing or mismatched approval, a deployment pause and a different starter, and checks both the published receipt and an idempotent record retry. The deployment uses the real SQL migration and permission checks. SQL Server receives a local login after the test checks the intended external identity. The [Azure SQL external user binding](https://learn.microsoft.com/en-us/sql/t-sql/statements/create-user-transact-sql?view=azuresqldb-current) still needs a hosted trial.
3. Reconnecting both accounts must remove the temporary role and federation without starting another run. Compare the downloaded receipt with the release history. The test captures the actual ZIP from the intercepted upload, verifies its digest and every source file against the fixed fixture and builds it in a separate directory. The app link opens a synthetic site backed by the same SQL database through DAB on loopback. It checks the revision, creates and reads a temporary row, then removes it. Direct SQL observations verify 30, 31 and 30 total rows and the presence of the temporary task between writes. A separate owner confirmation is required in the workspace.
4. The rejection case reconnects after a bad approval. No Azure tokens may be requested by the job. It must leave no app link or receipt, remove access and let the owner close the failed record without changing the saved commit.

These checks cover the local code paths. The GitHub runner and independent reviewers, OIDC issuance, Azure role propagation, Builder provisioning, the anonymous probe and hosted sign-in use simulated responses. Keep release enrollment closed until those services are qualified.

### Follow the browser release into SQL

Selecting both `browser` and `--accept-sql-container-terms` adds **Browser release to SQL** after the ordinary SQL tests. For a focused rerun, use the commands below after installing all prerequisites and reviewing the same SQL terms. Each test starts a separate disposable container with the terms accepted. Use the [configured port pair](#use-separate-ports-in-a-second-checkout) or leave ports 4173 and 4174 available.

```sh
npm run build
npm run test:browser -- --config tests/journey/playwright.config.ts
```

All three Chromium journeys use simulated GitHub and Azure operations. Each downloads the saved revision with a simulation receipt, checks its full source digest and matches the Builder archive to the approved digest. Before running anything from a ZIP, the tests compare every runtime path and byte with an example generated independently from this checkout. They install each verified payload in a fresh directory, build the UI with its reviewed commit ID and package the .NET host. The apps use the production client, a real disposable SQL Server and local DAB. Only synthetic identity headers reach the loopback server.

- **Agent review** (`release.spec.ts`) combines an equipment loans request with an independent name change. It exercises pull request regeneration, review, merge, verification and approval. It applies regenerated migrations twice, runs the app check, creates a loan through DAB, checks the row directly in SQL, reloads, returns the loan, verifies the version and deletes the row.
- **Update and restore** (`changes.spec.ts`) exports two saved revisions. The first adds a text field. A local sample edit must stay out of both downloads and SQL. The second changes the theme and adds a date and a `decimal(18,2)` estimate. The simulated restore must select the first app version and payload while retaining the second commit and schema. Run both app builds in order against the same database. Save a Unicode value in the first app, apply two new migrations and store a leap day and `9007199254740993.01` in the second. Restart the original UI and DAB package without touching migrations or grants. Edit the same task through that older app. Read SQL directly and reopen the newer app to check the reference, date, exact estimate and unchanged migration history.
- **Existing app and UI-only agent update** (`continuity.spec.ts`) starts from a released board. It accepts a Due soon proposal, verifies the merged commit, publishes an update with no new migration and restores the original app. Check both downloads. The saved revision stays on the merge and excludes a receipt for another commit. The recorded app matches the first release and can include its restore receipt. Build both versions. Write a new task through the first app. Read and edit it through Due soon, then read and remove it through the original version. Compare its ID, version, date, row counts and migration history directly in SQL.

To isolate one journey append its path to the Playwright command, for example `tests/journey/changes.spec.ts`. These local journeys cannot verify remote authorization, a provider upload, managed identity, network policy, Builder retention or billing.

After SQL verification the agent test prints `SQLAPP_AGENT_FIXTURE` with the path to the extracted synthetic project. The brief and request record are part of its source digest. The separate receipt stays outside that digest. The migration test prints `SQLAPP_MIGRATION_FIXTURE` with the three-column project, its generated migrations and the update receipt. The UI update test prints `SQLAPP_UPDATE_FIXTURE` and `SQLAPP_RESTORED_FIXTURE` after checking the two additional exports. Use them to compare the merged UI change and the restored app independently. Set the variables in the MSSQL extension checkout and run its **SQL app browser project** tests to compare the same files in Restricted Mode. Keep the test output intact until the extension finishes. Use the extension guide in `docs/sql-app-browser-project.md` for commands.

## Measure idle time and the first request

For a separate wall-clock check, use the same tools, isolated checkout and SQL Server terms as above. Only proceed if authorized to accept those terms. The script starts its own loopback test container with the terms accepted, a packaged DAB process and synthetic owner headers. Run from `hosted/` after `npm run setup:starter`. Rebuild both outputs for the revision under test. Do not run other starter builds against this checkout at the same time.

```sh
npm run build --prefix templates/task-board/react-dab
npm run package:dab --prefix templates/task-board/react-dab
node tests/sql/idle.ts --quick
```

The quick version holds for five seconds. Choose either command below for a 30-minute run. The second deliberately blocks the first refresh in the disposable database until each browser shows **Waking the database…**. Keep the machine awake throughout.

```sh
node tests/sql/idle.ts --30-minutes
node tests/sql/idle.ts --30-minutes --delay-read
```

The test leaves both the board and its app check open in Chromium, Firefox and WebKit, with **App diagnostics** expanded on each page. Opening the report must not start a read or write. A delayed refresh must add one completed read to the board's local history and mark it as slow or retried. It expects zero idle API calls and no increase in SQL logins, batches or RPCs counted for the runtime principal by the [Extended Events counter](https://learn.microsoft.com/en-us/sql/relational-databases/extended-events/targets-for-extended-events-in-sql-server?view=sql-server-ver16#event_counter-target). After 30 minutes it also expects zero open runtime sessions. A short run can still have a pooled connection. Check the printed counts, refresh time, optional wake message delay and app check time per browser. The app check writes a row, reads it back and removes it. Both modes verify activity before and after idle and check the final row count.

This measures the local client, DAB and SQL Server. Delaying a read with a lock exercises the waiting state. Real Azure SQL pause and resume, site cold start, sign-in renewal, infrastructure probes and billing need an approved hosted test.

## Reading results

Each `node scripts/validate.ts` invocation writes `.cache/validation-*/report.json` under `hosted/`. It identifies the Git revision, dirty state, start time, operating system, Node version and each selected step with elapsed milliseconds. The runner stops on the first failure. Pending steps have no result and a step left running after an interruption needs a fresh check. Identical clean revisions before and after a complete run help identify the code tested. Keep the machine isolated during the run. The report has no signature and cannot prove that a cloud job succeeded.

Inspect console output and local traces privately. Keep file paths, generated code, histories and screenshots out of public issues. Use [operations and recovery](operations.md) for diagnosing customer issues. The runner ignores workspace host and account settings in the shell. It does not sandbox the checkout or third-party packages. Review the code first.

## Optional GitHub Actions run

[Check SQL app workspace](../../.github/workflows/check-sql-workspace.yml) is manual. [GitHub requires it on the default branch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) before dispatch. On a branch-only review use the local commands above.

An approved maintainer can select a reviewed revision, inspect the cost of hosted minutes and run the workflow. It checks out full history, installs the browser prerequisites and performs `checks browser gallery export`. The SQL input is off by default. The workflow has read access to contents only. It requests no cloud identity, uses no deployment credentials, publishes no build and uploads no browser traces. Review the job log in GitHub. Run `host` and the [desktop handoff](../README.md#continue-in-vs-code-or-codespaces) separately. The workflow has no authority over a user's app verification, project or Azure access.
