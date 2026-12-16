# Task board browser preview 1.0.0

This preview runs on synthetic data. Its evidence ID identifies the set of checks below. Deployment targets remain empty until hosted qualification. Build output uses an embedded file digest so the host only loads its own packaged version.

Use the [validation guide](validation.md) to repeat these checks in groups from a clean checkout.

| Local evidence | How to reproduce |
| --- | --- |
| Eligible package, restricted file list, deterministic bytes, unsupported model changes and protocol checks | `npm run check` and `npm test` |
| Read-only recovery of earlier starters, workflow pin rotation, update and rollback | `npm run test:pins` and `npm run test:upgrade` with full Git history |
| Browser behavior, package corruption, local edits, storage denial, concurrent draft recovery, compiler restart and accessibility | `npm run build` and `npm run test:browser` |
| Vite, full client compilation and precompiled preview with a fixed clock | `npm run test:parity` |
| Startup and first edit latency, response sizes and lazy WebAssembly | Run `npm start` and `npm run test:performance` in separate terminals |
| Simulated host sign-in, blocked consent, origin isolation and metrics filtering | `npm run test:stage` and `npm run test:function` with the [local prerequisites](../services/auth/README.md) |
| Static site packaging, dependency checks, Bicep and isolated Node 22 API | Run the [full hosting suite](hosting.md#exercise-the-release-locally) from a clean checkout |
| Clean customization, install, tests and package build | `npm run test:export` |
| SQL Server 2022 and DAB including migrations, permissions, identity guard, pagination, lost write response, read backoff, inactivity and concurrency | `npm run test:sql` |
| Server-rendered gallery, supported stacks, mobile entry, keyboard return and handoff | Hub `npm test`, `npm run build:site -- --workspace`, `npm run check:links` and hosted `npm run test:hub` |

On 15 December 2026 the local checks covered Chromium, Firefox and WebKit for the workspace and Chromium for the Hub at the site root and a project base path. The local SQL tests use a simulated ingress proxy, loopback SQL authentication and synthetic users.

## Before enabling a public origin

Repeat these checks on the proposed immutable commit, archive its package digest and test results, and perform accessibility and device review. Confirm headers, separate origins, ability to withdraw the release and correct privacy configuration on the deployed hosts. Verify GitHub App consent and least-privilege access separately. Require the Azure test profile to pass real subscription, human approval, identity, network, quota, cold-start, rollback and cleanup checks before offering a deployment action.
