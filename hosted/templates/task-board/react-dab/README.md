# Team task board

Manage a launch with projects, people, filters, priorities and due dates. This React and TypeScript starter runs locally with synthetic data. A separately configured test deployment serves the built UI and Data API builder (DAB) on one protected origin with Azure SQL. It runs independently of Developer Hub.

## Try it

Open in a trusted Codespace or clone the repository and open the folder in VS Code. Check the source and workspace permissions first. Use Node 24.

```sh
npm ci
npm run setup
npm run dev
```

Open the local URL from Vite. In development the sample client keeps task changes in memory. Reload to reset. UI changes live under `dab/ui/src/components`, `screens` and `theme.css`. The browser workspace applies model changes to `model/app.json` and regenerates the field types, views, command and numbered migrations. Adding a nullable field keeps previous rows. Preserve migration history and the generated files together.

For `decimal` fields the SQL column is `decimal(18,2)`. Pass a string such as `"9007199254740993.01"` or null. The form accepts plain signed values with up to 16 whole digits and 2 fractional digits. The typed command pads shorter fractions. The SQL command rejects numbers, excess precision and noncanonical strings. Read the view as text and use the underlying column for numeric calculations in SQL. An older app can omit the new field on update to preserve its value. Keep the template release and runtime dependencies pinned for managed deployment.

## Editing tasks and recovering after a connection problem

**New task** puts the cursor in **Title**. **Escape** closes the form. **Delete** opens a confirmation with focus on **Cancel**.

- If the app cannot confirm a change, keep the form open and use **Retry** to send the same request. The SQL command recognizes a request it has already applied. If you close the form, refresh and check the data before starting over.
- If the app confirms the change but cannot read the new board, choose **Retry refresh**. This only reloads data. A failed read can leave the screen out of date even when a save or deletion succeeded.

## Inspect the connection

Open **App diagnostics** below the board or the app check in a SQL session. The list shows the most recent 32 completions on this page. A write followed by a read is normal. A confirmed change followed by a read error means the change succeeded. Retry the refresh before doing more work.

**Download diagnostics** saves a JSON file in completion order, oldest first. It contains local or deployed mode, the screen, read or write, a result code, a duration range and a wait flag. It excludes task data, URLs, account details, release IDs, request IDs and raw errors. The app never sends the report to Developer Hub. Inspect the downloaded file before sharing it privately. **Clear diagnostics** and a reload clear the page history. Files already downloaded stay on your device. The sample preview uses the workspace's own tools.

## Run the board with a disposable SQL database

Use this option for an interactive database session in VS Code, GitHub Codespaces or a terminal. It runs the built app with synthetic sign-in, a local Data API builder host and a restricted SQL login. It uses no Azure subscription, GitHub token or cloud database. Use synthetic data only. Changes survive reloads and disappear when you end the session.

1. Review the source, dev container and package scripts. In Codespaces check the default branch and current commit against the revision you intended to use. Review cost and repository permissions. The dev container provides Node 24, .NET 10, Docker and MSSQL for VS Code. Choose a machine with space for the SQL Server image and memory for the database and builds. The [SQL Server Linux image](https://learn.microsoft.com/sql/linux/quickstart-install-connect-docker) requires an x86-64 Linux container host. For local Podman set `BOARD_CONTAINER_ENGINE` to `podman` in the terminal.
2. Run `npm ci` and `npm run setup` from the root. Stop the sample preview. Run `npm run dev:sql`. Review the [SQL Server terms](https://go.microsoft.com/fwlink/?LinkId=746388) and enter `yes` only if you accept them. The command packages DAB, builds a separate UI and prepares a fresh database. Use `npm run dev:sql -- --automatic-port` for another local port if 5174 is busy.
3. Use the URL printed by the command. In Codespaces confirm [port 5174 is private](https://docs.github.com/codespaces/developing-in-a-codespace/forwarding-ports-in-your-codespace) and open it in your browser. Keep SQL Server and DAB on loopback. Never forward their ports. The supported Codespaces forwarding domain is `app.github.dev`.
4. Type the ten characters from **your own browser** into that terminal within five minutes. Select **Continue**. Only the latest approved browser stays paired. Use the SQL banner to confirm the session. Save a task and reload, or visit `/verify/` and select **Run the check**. This proves local behavior under the simulated owner. Deployed sign-in requires separate verification.
5. Type `stop` in the terminal before closing it. Wait for the end message. An abrupt task termination can leave the container running. In that case check the exact container name printed at startup and use the displayed stop command on that container only. The container is created with automatic removal on exit. Stop your Codespace and delete it when done to avoid ongoing compute or storage charges.

A downloaded saved revision may include `.azuresql/receipt.json` if you chose to include it. This ignored local file records a prior deployment or simulation. Check the source and run history independently before relying on it. Keep the file out of source control.

## Verify

```sh
npm run check
npm run build
npm run test:sql
```

The last command requires a .NET 10 SDK and Docker with Linux containers, or set `BOARD_CONTAINER_ENGINE` to `podman`. It installs DAB 2.1.5 under `.artifacts` and starts a disposable SQL Server 2022 container bound to loopback. By running the SQL test locally or in Actions you accept the [SQL Server container license terms](https://go.microsoft.com/fwlink/?LinkId=746388). These checks may consume compute minutes. They initialize the schema twice, test grants and stale writes, launch the packaged DAB host, simulate proxy identity locally and test denial, read, create, retry and removal. They require no Azure subscription or GitHub secrets.

Use `Verify task board` in Actions to check a specific branch. Enter the full commit SHA. The job checks that revision and has read-only repository access. Verification runs by explicit request. Before checking an agent branch, inspect the diff, including the workflow itself, and select that branch and its full SHA. Approving a run consumes Actions minutes and accepts the SQL Server container license terms. No default-branch push or pull request automatically starts compute. The workflow has no Azure deployment authority. Review and merge changes on GitHub. A release requires a fresh check against the merged revision.

## Connect and operate

For an isolated development database, set `BOARD_SQL_CONNECTION`, `BOARD_TENANT` and `BOARD_OWNER` in a private terminal environment and run `npm run db:migrate` with an administrator account. The latter two values are Entra tenant and member object IDs. The command serializes migration, verifies prior hashes, seeds only once and binds the first owner. It does not grant the app administrative rights. Use separate databases for other owners. Keep credentials out of source and logs.

The deployment tool configures required sign-in at the service boundary, a dedicated runtime identity, `BOARD_ORIGIN` with the exact HTTPS app origin, and `SQL_CONNECTION_STRING` for DAB. Set `WEBSITE_AUTH_ENABLED=true` only behind a trusted proxy that validates and replaces authentication headers. Direct public exposure of DAB is unsafe. The runtime identity needs the grants in `db/grants.sql` and no base-table access. The UI sends one command ID per change. On uncertain writes retry the original request. Refresh for stale versions. There is no background refresh timer.

Open `/verify/` on the deployed origin and sign in. Check the displayed revision against the receipt SHA. Select **Run the check** to save, reload and remove a temporary task. Leave the tab open during the check. If a write result is uncertain, find the displayed verification title and remove the temporary task if present. Report the outcome in the workspace. It is a local observation and never substitutes for Azure evidence. If sign-in asks for administrator approval, use your organization's consent process and keep anonymous access disabled.

Each board read shares one 90-second deadline across projects, members, tasks and continuation pages. The app backs off on timeouts and temporary gateway errors. It stops for access denials, rate limits and explicit exhaustion. A general availability error cannot identify the billing state. Check the database in Azure if a wake fails. The UI never changes a billing setting. A timed-out write may have committed. **Retry same request** sends the same command ID and payload. Do not submit a new command until you have checked the board.

Treat App Service Builder as a development and test target for synthetic data only. Inspect deployment approvals, costs, ingress, database network access, identity grants and the resource inventory before publishing. Export the release receipt. Revoke deployment access separately from agent access. Preserve or back up the database before removal, remove only owned resources and confirm the final inventory in Azure. Removing this repository leaves deployed resources in place.
