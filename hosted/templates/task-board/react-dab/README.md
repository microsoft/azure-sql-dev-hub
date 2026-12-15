# Team task board

Manage a launch with projects, people, filters, priorities and due dates. This React and TypeScript starter runs locally with synthetic data. A separately configured test deployment serves the built UI and Data API builder (DAB) on one protected origin with Azure SQL. It runs independently of Developer Hub.

## Try it

Open in a trusted Codespace or clone the repository and open the folder in VS Code. Check the source and workspace permissions first. Use Node 24.

```sh
npm ci
npm run setup
npm run dev
```

Open the local URL from Vite. In development the sample client keeps task changes in memory. Reload to reset. UI changes live under `dab/ui/src/components`, `screens` and `theme.css`. The browser workspace applies model changes to `model/app.json` and regenerates the field types, views, command and numbered migrations. Adding a nullable field keeps previous rows. Preserve migration history and the generated files together. Keep the template release and runtime dependencies pinned for managed deployment.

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

Open `/verify/` on the deployed origin and sign in. Run the check to save, read back and remove a temporary row. Record its version separately from local tests. If the database is paused, the first read can take longer. If the free allowance is exhausted, check Azure before changing any billing setting.

Treat App Service Builder as a development and test target for synthetic data only. Inspect deployment approvals, costs, ingress, database network access, identity grants and the resource inventory before publishing. Export the release receipt. Revoke deployment access separately from agent access. Preserve or back up the database before removal, remove only owned resources and confirm the final inventory in Azure. Removing this repository leaves deployed resources in place.
