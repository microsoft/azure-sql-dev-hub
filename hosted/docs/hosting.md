# Package the SQL app workspace

This release hosts the browser editor, a separate sandbox for sample previews and the editor's same-origin API. It is independent of the Developer Hub Pages build and of each user's SQL app. The commands below run locally. They require neither provider credentials nor an Azure subscription.

## Build and audit

Use a clean, reviewed Git checkout with full history. From `hosted/`, use Node 24 and the locked npm dependencies.

```sh
npm ci
npm run check
npm run test:pins
npm test
node scripts/package-host.ts build infra/preview.example.json
```

The last command prints one JSON record with `root`, `checksum`, `build` and the file count. Every invocation creates a new directory under `.cache/`. The example uses reserved test hosts, no OAuth application, no usage reporting and paused provider operations. It can still build an anonymous editor. Only loopback development builds offer provider simulation.

Inspect `manifest.json` and the three trees below. Keep the approved checksum, source commit, public input, dependency lock, build logs and tool versions in a separate protected record. To check a copy, pass the exact root and the **previously approved** digest to this command.

```sh
node scripts/package-host.ts verify <root> <sha256:digest>
```

The verifier reads ordinary files, recomputes the byte inventory and checks the manifest digest. It rejects additions, substitutions, missing files, links and unexpected paths. Keep the copy read-only through publication. A checksum received with an untrusted copy cannot establish who approved it. Verification cannot establish whether a hosting platform later transformed the bytes.

| Tree | Use | Review |
|---|---|---|
| `web/` | Workspace static root | Public build ID, starter digest, compiler workers, GitHub and Entra return pages, `controls.json` and generated headers |
| `api/` | Managed Functions API for the workspace only | Host and package settings, bundled ESM entry point, production modules and licenses |
| `preview/` | Second static root on its own HTTPS site | Runtime for synthetic data, strict frame policy and no API |
| `manifest.json` | Operator record, keep outside all public roots | Public settings, expected Function configuration and per-file SHA-256 |

The workspace host serves `/starter.html` with no scripts or provider calls. An active build includes one `web/task-board-<sha256>.zip` with the exact text files from the checked starter. Compare the file name and displayed checksum with the corresponding `manifest.json` entry. The public checksum can detect an incomplete download. Use the separately recorded host checksum to establish which build was approved.

Rebuild with `launch` or `package` paused to publish an unavailable page and omit the ZIP. Replace the entire static root and retire older ZIPs at the host and its caches. Updating `controls.json` alone cannot withdraw a static file. The anonymous packages can still offer a starter with provider actions paused. Check both the ZIP response and the preview host's 404 before a cutover.

The packager checks the reviewed runtime subset against `scripts/platform/runtime.ts`. When a dependency changes, compare against a separate clean installation with `npm ci --workspace services/auth --include-workspace-root=false --omit=dev --ignore-scripts` in its own checkout. Review the transitive packages, entry points and licenses. Update the allowlist and digest only after comparing the actual bytes. Recheck the release tooling pins. Never copy a general development `node_modules` tree into the API.

## Exercise the release locally

Install the three Playwright engines. Run the targeted checks that need only Node 24, then the rest with the tools below.

```sh
npx playwright install chromium firefox webkit
npm run build
node --test tests/host/package.test.ts
npm run test:stage
```

The anonymous stage test builds `infra/preview.example.json` and serves its exact files and headers through Playwright interception. It exercises **Export**, local types, a brief, the desktop handoff and ZIP contents. Only GETs for expected static assets are allowed. The test fails on unexpected destinations, API calls, private request parameters or a popup. A second stage case pauses `agent` with GitHub configured. It tests the manual brief and desktop paths, then a private save with zero workflow runs before separate approval of verification.

For a manual loopback check, set `SIMULATE_PROVIDERS=off` with GitHub, Azure and metrics settings unset. Use a fresh browser profile and run `npm start` from `hosted`. Confirm **Export** appears in the board and **Download ZIP** in a project brief. On a site with prior work, review pending and saved records before clearing any local storage.

The package test compares two fresh builds, including one with unrelated shell settings. The stage suite intercepts HTTPS in three engines and exercises both interactive GitHub flows, private save, verification, Microsoft Entra sign-in and Azure inventory with synthetic responses. It does not change an external account.

For the full suite use [Bicep CLI](https://learn.microsoft.com/en-us/azure/azure-resource-manager/bicep/install) and [Functions Core Tools v4](https://learn.microsoft.com/en-us/azure/azure-functions/functions-run-local) on PATH or set `BICEP_EXE` and `FUNC_EXE` to their respective absolute executables. Set `FUNC_NODE22` to the absolute **Node 22 executable** for Functions. Keep the parent on Node 24. Local validation used Bicep 0.49.2, Core Tools 4.17.0 and Node 22.23.5.

```sh
node --test --test-concurrency=1 "tests/host/*.test.ts"
```

This compiles the infrastructure without deploying it. It also starts a loopback Functions process using synthetic settings, builds the whole package outside the repository and repeats checks there. Each browser opens both packaged sites with locally intercepted HTTPS, starts a signed attempt, receives an explicit denial, reconnects and saves to a synthetic private repository. Sign-in and consented metrics use the actual Node 22 worker. The isolated worker test replaces its outbound token transport before supplying the temporary test secret. The transport checks the request, PKCE verifier and one-time code in memory. It cannot forward a request to GitHub. No preload or test setting belongs in a deployment.

The packaged workflow then exercises a guided GitHub, Codex or Claude choice. It checks the destination without opening a provider session, uses a synthetic pull request, shows review and workflow status, tries the change on samples, records a human review and requests verification on the merged commit. Playwright intercepts all GitHub API calls. The tests inspect browser storage, committed source and worker output for private test values. The bundle must still verify after the process exits.

## Public input for a later staging review

Make a new public JSON file from [the example](../infra/preview.example.json). Use string values and a unique build label. The packager reads only this document. Unknown keys, including secret settings, fail validation. Treat every value as public even when a provider is paused.

| Key | Value |
|---|---|
| `WORKSPACE_ORIGIN` and `PREVIEW_ORIGIN` | Distinct canonical HTTPS origins without a port, path or trailing slash. Use independently controlled sites and avoid shared domain cookies. |
| `HUB_URL` | Third HTTPS host with the Pages base path and a trailing slash |
| `BUILD_VERSION` | Unique public release label, up to 48 allowed characters, starting with a letter or digit |
| `PAUSED_OPERATIONS` | Comma-separated [operator switches](operations.md). Begin with account and write operations paused. |
| `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_SLUG` | Matched public identifiers for this environment. Follow the [GitHub registration guide](../services/auth/README.md). |
| `AZURE_SPA_CLIENT_ID` and `AZURE_TENANT` | Two distinct GUIDs, only with the GitHub configuration. This enables the account path. A release also requires an eligible repository and independently reviewed enrollment. |
| `ENABLE_COPILOT_TASKS` | Defaults to `false`. Qualify the [agent route](agent-review.md) before changing it to `true`. |
| `ENABLE_METRICS` | Defaults to `false`. A value of `true` enables the opt-in choice. Check [privacy and operations](operations.md) first. |

## Staging cutover checklist

Only use a dedicated authorized test environment. Keep production entry points off. The [Bicep template](../infra/sites.bicep) declares two [Static Web Apps](https://learn.microsoft.com/en-us/azure/templates/microsoft.web/staticsites) under a preselected resource group. It requires a unique prefix, a supported location and a reviewed plan. Review costs for both sites and any logging or network services. Automatic workflow generation and staging slots are disabled. Use a dedicated pair even for a trial. Treat site URLs as public. Review access restrictions and deployment authorization separately.

1. Keep the gallery's `sqlapp_workspace` empty. Reserve both sites and confirm the intended DNS, TLS, isolation and control of their names. Set the public origins using the approved final hosts. Allocate a separate GitHub App and an Entra SPA registration per environment only when needed. Keep profile enrollment empty until independently verified.
2. Set only the public `manifest.api` values and required platform settings in the workspace [API application settings](https://learn.microsoft.com/en-us/azure/static-web-apps/application-settings). If `needsGitHubSecret` is true, enter the corresponding `GITHUB_APP_CLIENT_SECRET` separately using the approved secret management channel. Delete stale settings and restart workers. No secret belongs on the preview site. Use the [managed Node 22 runtime](https://learn.microsoft.com/en-us/azure/static-web-apps/languages-runtimes).
3. Verify the package immediately before upload. Use a protected operator process with distinct site deployment credentials. No upload token belongs in a user project, PR build or public output. For [prebuilt uploads](https://learn.microsoft.com/en-us/azure/static-web-apps/build-configuration), set `skip_app_build` to true and `output_location` to the empty string. Publish `preview/` first as `app_location` without an API. Publish `web/` as the other `app_location` with `api_location` pointing to `api/` and `skip_api_build` true. All paths are relative to the upload workspace. Never upload the parent folder or rebuild dependencies during upload.
4. Inspect deployed bytes and [response headers](https://learn.microsoft.com/en-us/azure/static-web-apps/configuration) including callback pages and API errors. Response policies for the API come from its handler. Both sites use [provider block rules](https://learn.microsoft.com/en-us/azure/static-web-apps/authentication-authorization#block-an-authentication-provider) for built-in sign-in. Confirm no additional auth cookies, rewrites, tracking, HTML transformations or worker injection. Verify redaction before sending any real authorization request.
5. Exercise the anonymous gallery, preview, edit, local recovery and export first. Use **Check types** in Code to verify the deployed TypeScript worker and `/ui-types.json` match. Keep the library, embedded license notices and worker together in each release. A mismatched library stops the check. Test a cross-origin rejection and verify the signed-in path on the exact configured origin under an approved account test plan. Qualify GitHub, verification, agents and Azure separately. Review actual usage consent and incident controls. Only then consider publishing a Hub entry for the qualified capabilities.

If either site fails, keep discovery off, stop new authorizations and [pause the affected operations](operations.md). Retain the last known-good pair, Function settings and separate approval record. Recheck compatibility of existing drafts, workflow pins and interrupted operations. Restore both sites and the matching API configuration, recheck digests, cache behavior and state recovery, then reopen in stages. Replacing a site cannot stop existing provider jobs or remove cloud access. Verify those separately. Keep control of registered hostnames until callback registrations, DNS references and gallery links are retired.
