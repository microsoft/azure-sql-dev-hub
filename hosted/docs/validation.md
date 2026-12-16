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

## Optional SQL checks

Use Docker or set `BOARD_CONTAINER_ENGINE=podman`. These tests use SQL Server 2022, DAB, the three browsers and synthetic data. They run a local disposable SQL Server container, exercise schema and grant changes, simulate identity headers, pair a browser and verify a persisted write. The upgrade test adds Equipment to a board with four existing extension fields, runs the old and new production clients and checks loan creation, an ambiguous save, retry, return and deletion through DAB. Keep Docker or Podman running and check container cleanup after an interrupted run. Never point the tests at an existing database.

Review the [SQL Server container terms](https://go.microsoft.com/fwlink/?LinkId=746388). Only if authorized to accept them, add the following flag or run this command for the SQL checks alone.

```sh
node scripts/validate.ts --accept-sql-container-terms
```

## Reading results

Each invocation writes `.cache/validation-*/report.json` under `hosted/`. It identifies the Git revision, dirty state, start time, operating system, Node version and each selected step with elapsed milliseconds. The runner stops on the first failure. Pending steps have no result and a step left running after an interruption needs a fresh check. Identical clean revisions before and after a complete run help identify the code tested. Keep the machine isolated during the run. The report has no signature and cannot prove that a cloud job succeeded.

Inspect console output and local traces privately. Keep file paths, generated code, histories and screenshots out of public issues. Use [operations and recovery](operations.md) for diagnosing customer issues. The runner ignores workspace host and account settings in the shell. It does not sandbox the checkout or third-party packages. Review the code first.

## Optional GitHub Actions run

[Check SQL app workspace](../../.github/workflows/check-sql-workspace.yml) is manual. [GitHub requires it on the default branch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) before dispatch. On a branch-only review use the local commands above.

An approved maintainer can select a reviewed revision, inspect the cost of hosted minutes and run the workflow. It checks out full history, installs the browser prerequisites and performs `checks browser gallery export`. The SQL input is off by default. The workflow has read access to contents only. It requests no cloud identity, uses no deployment credentials, publishes no build and uploads no browser traces. Review the job log in GitHub. Run `host` and the [desktop handoff](../README.md#continue-in-vs-code-or-codespaces) separately. The workflow has no authority over a user's app verification, project or Azure access.
