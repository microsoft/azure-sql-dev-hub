# Operating the hosted SQL workspace

Use the [Function guide](../services/auth/README.md) to configure sign-in. Review the [Azure test app guide](azure-test-app.md) for deployment approval, owner recovery and resource cleanup. Keep the gallery entry off until its hosts pass qualification. No production enrollment or monitoring resource ships in this project.

## Before exposing a build

- Give the workspace and Function the same unique public `BUILD_VERSION` and origin. Validate the packaged starter and its digest, inspect `/controls.json` on the actual workspace origin, confirm `Cache-Control: no-store` and test the deployed headers on both static roots. Keep the previous complete release for recovery.
- Keep editor and preview on separate sites with separate credentials. Exclude both from session replay, third-party analytics and upstream request capture. Remove query strings, authorization and cookie headers, payloads, IP addresses and identifiers from access, exception and dependency logs before enabling a host. Verify this at the first network hop, including OAuth callbacks.
- Restrict log access. Test retention, deletion and incident escalation with the service owner. Review cost caps, alerts, distributed throttles and the impact of sampling. The Function limits each worker independently. It has no shared quota state.
- Use a synthetic account in staging. Run a sign-in, denied request, private save, verification, manual approval, interrupted operation, cleanup and revocation exercise under an approved plan. Verify the emitted field names and values. A local rehearsal cannot establish provider permissions or guarantee cloud recovery.

## Pause and recover

Generate `controls.json` with `PAUSED_OPERATIONS` at build time. For an incident, publish just the reviewed controls file with an updated `paused` array, preserving the current `v`, `starterHash` and `build`. Deploy via the host's controlled change process. Disable caching there, purge stale responses and fetch the file from each affected region. Each name occurs at most once. An empty list removes these pauses. A pause can only narrow the operations already permitted by the caller and policy.

| Setting | Effect |
|---|---|
| `launch` | Keep new sessions out of the editor. A readable saved draft can still export editable files. Existing tabs keep their current view. |
| `github` | Refuse new connections. Also set `PAUSED_OPERATIONS=github` on the Function and restart its workers to refuse both steps of the exchange. |
| `save` | Block new repository saves, including brief and generated PR commits. |
| `agent` | Block new task submissions and opening a new guided handoff through the workspace. |
| `verify` | Block new verification dispatches. |
| `deploy` | Block deployment setup and continuation through the workspace and the enrolled release job. |
| `create`, `update`, `migrate`, `rollback` | Restrict the matching plan mode. Combine names with commas. |
| `start` | Block starting an existing test app through Manage. |
| `package` | Apply all of the above to this build. Also set `PAUSED_OPERATIONS=package` on the Function to stop authorizations. |

The browser checks before launch and sensitive actions. A read failure, redirect or mismatched digest prevents the action. A different build requires a reload. The trusted job resolves the enrollment's workspace origin independently and checks its own expected starter digest before credentials and again at sensitive phases. It still attempts administrator recovery. Recording the final result, viewing existing work and removing access must remain possible. These checks cannot cancel accepted work, recall downloaded code, remove existing GitHub grants or replace provider controls.

1. If credentials or a release are suspect, stop distribution, pause the affected operations, disable relevant jobs at the provider and use owner controls to withdraw access. Preserve the private operation record. Rotate the Function secret if affected and revoke compromised grants with the provider. Do not retry an ambiguous submission.
2. Use Project to compare the repository, revision, operation, reviewer and Actions run with the private `sql-app-releases` branch. Inspect the Builder version, administrator, network exception, role assignment and federated credential separately. Confirm removal on the authoritative provider. A cancelled run can leave resources and costs behind.
3. Check whether the recovery administrator is in control of SQL. Escalate any mismatch to the subscription owner immediately. Removing the deployment role alone does not transfer database ownership. Keep the runtime identity and database until the owner has confirmed the intended disposition.
4. Repair the underlying cause, validate a clean build and recheck the interrupted state before unpausing. Rehearse recovery from a fresh profile. Use a fresh reviewed plan for a new deployment. Do not rerun a deployment job or silently restore an older database.

For a starter withdrawal, remove the published download as well. The static `/starter.html` page and ZIP are independent of browser launch checks. Follow the [package and audit guide](hosting.md#build-and-audit) and verify old download URLs have stopped working. Existing downloads cannot be recalled.

## Inspect recent activity

Open **Diagnostics** in the board or **Inspect recent events** in a project brief. Read the public build and simulation status. Use **Problems** to isolate failures, blocks and conflicts, or filter by area. Expand a step for the outcome code, timing and suggested follow-up. Use **Older events** for context, then look for a later recovery in **All steps**. **Refresh events** rereads this tab's memory. It does not poll GitHub or Azure.

This list is a snapshot, newest first. An old problem can remain after a successful retry. Reloading the page clears the history. Download diagnostics before reloading if you need to keep it. The report includes the most recent 100 events across all areas even if you filtered the view. Viewing, filtering and downloading require no usage opt-in. Review the file before sharing it privately with support.

## Diagnose a standalone SQL app

For the current starter, expand **App diagnostics** below the board or the app check before leaving that page. This works with the SQL development session and in the deployed app. It is independent of workspace diagnostics and usage consent. No support service receives these events. An older app or a custom build may have different controls.

- The newest completion appears first. **Download diagnostics** creates `task-board-diagnostics.json` with the last 32 completions in chronological order. The file contains a schema number, environment (`app` or `local-sql`), screen (`board` or `verify`) and events. Each event contains an operation, outcome, duration band and wait flag. There is no timestamp or correlation key. **Clear diagnostics** also ignores future completions from operations started before clearing. It cannot cancel database work or delete existing downloads.
- `loaded` means a complete board read. `waited` indicates a slow read or retry. It does not prove the database was paused. `waking` means the shared read deadline or retry budget ran out. Check service health, `rate` for throttling or `allowance` for a reported free limit. Check sign-in for `access`, the network for `offline` and the API for `invalid_response` or `limit`.
- `applied` records a confirmed write, even when a later read fails. Use **Retry refresh** in that case. If the write result is `unknown`, avoid submitting a new command until you have retried the same request or verified the current row. For `version_conflict` reload before editing. Check permissions and request validation for `access_denied`, `invalid_request` or `request_id_conflict`. Never use a downloaded report as evidence of authorization or of the current state of the database.
- The app check should complete a read, create, read, delete and final read. Confirm all four displayed steps as well. The report does not contain the temporary task name or any data returned by a read. Ask the owner to look for any temporary row if cleanup is uncertain. Keep private support evidence separate from public issues.

## What is recorded

| Channel | Contents and limits |
|---|---|
| Diagnostics download | Last 100 events in memory, millisecond timings, public release, build and simulation indicator. Up to five unexpected browser failures per page, recorded only as a category. The user chooses when to download. |
| Usage | Off by default. Requires `ENABLE_METRICS=true` on **both** hosts and a page-session opt-in in Diagnostics. Only the first preview and first edit timings and subsequent events are eligible. Turning it off stops new sends. No retries, persistent visitor ID, account or session key. |
| Authorization | Independent operational records for `github_begin` and `github_exchange`, with status, cause, public build, bounded elapsed time and count. Invalid metrics produce `metrics_rejected` when enabled. High-volume rejection categories emit samples at counts 1, 10, 100, 1000 and 10000 per route, cause, worker and minute. |
| Private evidence | Project records and release receipts can identify repos and resources. Review privately. Never attach a receipt, plan, GitHub workflow log, repository, screenshot or browser trace to a public support issue. |

`packages/checks/events.ts` is the usage schema. Both sender and gateway allow only `v`, `action`, `result`, `cause`, `durationMs` and `build`. Timings are rounded up to a fixed bound and capped at one hour. Untrusted metrics are unsuitable for billing, authorization or audit. Anyone can fabricate a request. No shared identifier supports unique-user counts, precise conversion or attribution across sessions.

- `previewReady`, `firstEdit` and `firstEditReady` measure elapsed time since page navigation. The latter includes time spent deciding what to change. Check `compile` and `render` separately.
- `editPreview` measures a successful update after the latest applied property, source or example edit in the main app. It includes the short wait after typing, compilation and the frame's confirmation. A replaced edit, failed mount, stale preview, undo, proposal trial or restart contributes no successful edit sample. Check failure counts alongside latency. The usage buckets include 500 ms. A 500 ms bucket means that the reported duration was above 400 ms and at most 500 ms. Never subtract two rounded events to infer a duration.
- `previewHost` measures contact with a fresh isolated frame. A timeout after 12 seconds means the workspace did not hear back. Look for a later success, then check the preview origin, content security policy and availability of `boot.js`. A compiler `unavailable` result points to worker startup, the worker script or the source compiler asset. Check browser policy, `/workers/compile.js` and `/esbuild.wasm` before asking the owner to change code. A `timeout` points to a build over 30 seconds. A model error has cause `validation` and source errors with a compiler location use `syntax`.
- `previewHost` and `editPreview` appear in the local list. They are eligible for usage reporting only while opted in. Turning sharing on does not replay those earlier observations.
- `sampleQuery` records choosing **Use query** and `samplePage` records moving between pages in the sample response. Manual typing, canceled queries and pressing a control at a page boundary do not count. These local events include no path, filter, projected columns, page numbers, result counts or values. They do not measure API traffic.
- `sampleCommand` measures running an in-memory example, including any second step. A pass means the example ran. An expected conflict or rejection still completes the example. `sampleCheck` records the separate Project sample checks against the local model. Check for `invalid` on a broken model, `validation` on an unexpected sample result and `runtime` if the sample client could not run. Earlier builds used `verify` for both local checks and remote requests. Keep historical counts separate. Neither action proves SQL, preview or GitHub behavior. No request, receipt, scenario, row, task ID or field value is collected.
- `fieldDisplay` records applying a new label or card setting in the local draft. The operation keeps the SQL contract and includes no field name, label or card setting in the event.
- `fieldImpact` records opening a SQL review. `field` records applying the field to the local draft. `fieldTrace` indicates an inspection, `fieldSource` a request to open a source link, and `fieldQuery` a request to try a projected read in the browser. The browser sends no table, field, path, query or response values. None of these events establishes a deployment or database operation.
- `editorLoad` covers loading and opening the full editor. A cancel can mean the owner chose the text editor or a different tab. For `unavailable` or a 15 second timeout, check delivery of the current scripts under `/chunks/`. For `runtime`, reproduce an editor startup failure. `editorWorker` indicates a language or editor worker failure. Check the script policy and `/workers/` assets. The automatic fallback keeps the draft in the text editor. A failed `edit` with `capacity` means a rejected file larger than 512 KiB. Neither event includes the text or file name.
- `quickOpen` and `findText` record an opened match, never the query or contents. `copyPath` records a successful write to the clipboard or a manual fallback. No event carries the path, positions, excerpts, recent list or match count.
- `definition` measures local TypeScript navigation. A blocked result with cause `unsupported` means the workspace found no local target. `format` measures the formatter, including unchanged results. `formatApplied` records an accepted change. A syntax problem gives `validation` and an oversized result gives `capacity`. For `unavailable` or a 20 second timeout, check `/workers/typescript.js` for navigation and `/workers/format.js` for formatting. The browser loads the latter only on request. Keep the formatter license and notices in the same deployment. A canceled request can indicate an intervening edit. These events exclude paths, source, identifiers and positions.
- `saveTypeCheck` measures the optional local type check requested in the GitHub save step. `typeSuggestion` records opening an agent suggestion from a local type error. Neither records a commit, handoff or hosted job. A separate `saved` event confirms a saved revision.
- `typeCheck` measures a requested browser check including worker startup and declaration loading. A `validation` failure means source errors. Dynamic task field suggestions alone still pass. `cancel` includes editing during a check. For `network`, check static asset delivery. For `integrity`, verify `/workers/typescript.js` and `/ui-types.json` belong to the same release, then reload. For `timeout` (30 seconds) or `unavailable`, retry or check the exported app. Diagnostics omit source, file names, diagnostic messages, field names and positions.
- `proposalTypeCheck` and `baseTypeCheck` use the same outcomes for the inspected proposal and saved starting commit. Compare both results in App types when investigating an issue. Changing inspections can cancel a running check. Local events contain no excerpts or commit identifiers.
- `bindingCheck` reports that the local component parser was unavailable. Retry once, check the TypeScript worker asset and review custom JSX manually if needed. `bindingRestore` records an accepted selection marker edit. `bindingCustom` records the choice to keep the current source. These events exclude component names and source.
- **Preview activity** under API shows bounded, simulated client results for the current frame. The list stays in memory. Support reports and metrics exclude its contents. For repeated conflicts, close the task editor and refresh the board. Recheck the actual receipt and revision outside the sample preview.
- `previewBackup` reports a discarded invalid copy, a retry without the spare copy under storage pressure, or unavailable cleanup. `previewRepair` records an accepted source restoration. Check the next `render` for the outcome. Both actions omit paths, errors, code and draft IDs. A preview confirms only that the sample mounted.
- `draftList` records whether this browser could look up the page. A partial list also reports unavailable. Check browser storage, preserve local downloads, close older versions and refresh. `draftOpen` counts a link selection. It cannot prove that the other tab opened. `draftCopy` and `draftNew` report the local write. The events omit identifiers, titles, saved times, paths, project details and counts.
- `zipReview` reports a local archive check. `draftRestored` counts only the separate draft write. Neither event carries a file name, path, contents, receipt or draft ID. On a failed write, preserve the ZIP, check browser storage and try again.
- `saveReview`, `saved`, `taskCommitted`, `taskHandoff`, `taskSubmitted`, `prReviewed` and `prMerged` separate the visible choices and confirmed outcomes. A handoff records preparation only. A merged proposal is counted when imported.
- `prReviewed` also measures the final visible review interval in this tab. It starts once the exact revision can be tried, pauses while the document is hidden, and ends at the owner’s click. A new inspection starts over. It includes idle time on the page and sample preview setup. It excludes the final remote confirmation, prior attempts, hidden time and review on other sites. Use it as a rough timing, never as a measure of effort or attention.
- `workflowSteps` measures an on-demand Actions read. A successful read can include a failed or incomplete job. The event carries no job or step details, durations from GitHub, identifiers, links or logs.
- `prSearch` and `prActivity` measure on-demand reads. A successful read can return no matches, no runs or partial visibility. It conveys no approval or deployment result. Diagnostics omit the search text, pull request, commit, users, review decisions and links.
- `taskJob`, `verificationJob` and `deploymentJob` measure submission to an observed terminal result. They include time away from the page and polling delay. Missing timing on a recovered record appears as zero. `checksPassed` is separate from a successful status refresh.
- `azureReview`, `deployApproved` and `activeRelease` distinguish plan display, owner approval and confirmed activation after removal of temporary access. `sql` with result `manual` records a human report. It cannot prove the row contents or grant access. `resourceRemoved` and `environmentClosed` follow inventory confirmation.
- `exampleReview` records whether the workspace could prepare and validate a built-in change. `exampleApplied` records a local edit after the preview loads. These events omit the selected example, file paths, sample values and task text. Neither proves that SQL ran.
- `reviewEvent` counts a calendar download request. It carries no date or project reference. Only the owner can import the file or choose an alert.
- Treat `fail`, `cancel`, `blocked` and `conflict` independently. Keep `simulated` separate. A successful refresh, disconnection or stop-tracking request says nothing about the underlying cloud job.

## Understand release time

For an authorized deployment, open its private Actions job summary. The deployment tool reports `approval`, `resources`, `authentication`, `database`, `build`, `probe` and `receipt` separately in milliseconds. It also prints one `SQL app timing` JSON line per completed or failed phase. Those lines contain only a fixed phase, result and elapsed time. Only a private workflow has these measurements. The browser never fetches the logs.

- `approval` covers the deployment tool’s rechecks after temporary access is available. Time waiting for a reviewer, setup and runner scheduling occur earlier.
- `build` includes configuration, transfer or rollback, activation, access rechecks and Builder status polling. `probe` includes anonymous denial and the final resource observations. `receipt` covers returning the result to Actions. The separate repository record job and owner cleanup happen later.
- A forced stop or early failure can leave no timings. A phase marked successful does not establish a live deployment. Compare the private ledger, owner access and current Azure inventory.
- A local rehearsal measures the corresponding operations on synthetic providers under `review`, `resources`, `access`, `sql`, `activate`, `probe` and `receipt`. It excludes the intentional display pause between steps. A resumed operation can skip completed work. Keep these timings separate from live evidence.

## Help someone recover an edit

In **Recover source**, download the current draft before replacing files. Check the differences and restore the affected file first. Verify regenerated migrations when restoring the model. If multiple edits depend on each other, review **Entire draft**. Use **Undo** in the same tab to reverse a repair. **Restart preview** retries the current source after a worker or host failure.

Only the latest draft goes into the ordinary project download. A separate copy of previously rendered editable source may be present in this browser while the new preview is pending, paused or broken. It can be unavailable after a starter update, a storage failure or an edit before the first render. With an unsaved warning, keep the tab open and download the current code before closing or clearing storage. **Remove local copy** removes both from that draft. A different tab with unsaved edits can create a separate draft when it saves. Never collect the browser database for support.

## Compare a prior deployment with saved work

When the recorded app differs from the saved revision, the owner can [compare the two commits](../README.md#compare-the-saved-project-with-the-recorded-app). This comparison uses the receipt on the device and the GitHub App session. No Azure access, deployment operation or branch change is involved.

- If **Read recorded commit** is unavailable, check the current account and the GitHub App installation for the saved repository. Reconnect as the original operator. The site must allow GitHub access.
- On failure check repository visibility, authorization, the commit listed in the receipt and any changes to the default branch name. An unavailable commit, unrecognized protected source, flagged text or different digest stops the download. Never substitute the branch head for the requested commit.
- `releaseSource` covers the explicit read and checks. `releaseExport` covers ZIP preparation. As with any download, the browser can decline a file after preparation. Neither event includes repository details, digests, file names, IDs or contents. A matching receipt does not confirm the current running version.

## When the editor warns about a credential

Check the file and line shown in **Publish** or **Export**. The browser checks editable text, model labels and briefs locally for common pastes such as private key headers, bearer tokens, credential assignments and signed URL parameters. A warning blocks a new save of those files. Agent text must pass review before copying or submitting a task. The checks do not prove a project is safe to share. Inspect the actual files, private history and pending changes separately.

- Help the owner replace the value with a reference. Never ask them to paste the flagged line into a ticket. The warning contains a position and the diagnostics omit the value, file name and line. A downloaded project can contain the original value.
- Check which files were approved. An interrupted save has its own snapshot even after a later draft edit. A saved task brief can be read-only. See [earlier projects and pending saves](starter-updates.md) before clearing a record.
- If a real value may already have left the browser, follow incident response with the owner. Revoke or replace exposed credentials and review access. Editing the latest files leaves old commits, other tabs, previous downloads and any earlier shared copies in place.

## If startup fails

The initial page checks the starter before enabling any preview. If a failure page offers **Download diagnostics**, review the file locally. It includes the public build, simulation status, step, result, category and timing. The failure page offers no telemetry opt-in. An error that stops the workspace JavaScript itself can leave the opening message and no report. Check the static site separately in that case.

| Step and cause | What to check |
|---|---|
| `package` with `network` or `timeout` | Check connectivity and try again. The download has a 30-second limit. The client requests `/starter.json` on its own origin without credentials or redirects. |
| `package` with `unavailable` | Check the HTTP response, JSON content type and whether static routing substituted an HTML page. |
| `package` with `integrity` | Check that the app and starter came from the same build. Compare the uncompressed JSON byte length with the original static file. Disable JSON rewriting at the edge. Verify the manifest and file digests. Reload from a complete release. |
| `open` or `ideaOpen` with `stale` or `policy` | Check that the build and starter match `controls.json`. Respect operational pauses and keep local backups. |
| `open` or `ideaOpen` with `unavailable` | Check the control file and static assets. For a saved brief use the original browser profile. |

The report contains no request URLs, response text or project data. A retry on this page retains earlier events. A page reload starts a new report.

## Inspect the service

The Function writes each application record as `sql_workspace` followed by one JSON object. Check the [Functions category and sampling settings](https://learn.microsoft.com/en-us/azure/azure-functions/configure-monitoring) before using the [AppTraces table](https://learn.microsoft.com/en-us/azure/azure-monitor/reference/tables/apptraces). The examples target workspace-based Azure Monitor Logs. Validate them against the staged deployment and log routing. They report retained records. Sampling, worker restarts, client opt-in, missed browser observations and suppression of repeated rejections all affect volume.

Check exchange latency, service failures and rejection spikes by build. The highest rejection counter is a per-worker lower bound, never a sum. Confirm rate and volume at the edge.

```kusto
AppTraces
| where TimeGenerated > ago(24h)
| where Message contains "sql_workspace "
| extend e = parse_json(extract(@"sql_workspace (\{.*\})", 1, Message))
| where toint(e.v) == 1
| where tostring(e.action) in ("github_begin", "github_exchange", "metrics_rejected")
| summarize records=count(), highestCounter=max(toint(e.count)), p95Ms=percentile(tolong(e.elapsedMs), 95)
    by bin(TimeGenerated, 5m), build=tostring(e.build), action=tostring(e.action),
       status=toint(e.status), cause=tostring(e.cause)
| order by TimeGenerated desc
```

Compare usage counts and timings for recent builds. A drop from reviews to approvals can reflect a choice to stop. Inspect failures and policy blocks independently. Do not infer the behavior of a particular visitor.

```kusto
AppTraces
| where TimeGenerated > ago(7d)
| where Message contains "sql_workspace "
| extend e = parse_json(extract(@"sql_workspace (\{.*\})", 1, Message))
| where toint(e.v) == 1 and isnotempty(e.result) and tostring(e.result) != "simulated"
| extend duration = tolong(e.durationMs)
| summarize records=count(), timed=countif(duration > 0),
    p95Ms=percentile(iff(duration > 0, duration, long(null)), 95)
    by bin(TimeGenerated, 1h), build=tostring(e.build), action=tostring(e.action),
       result=tostring(e.result), cause=tostring(e.cause)
| order by TimeGenerated desc
```

## Compare two builds offline

From `hosted/`, use `node scripts/usage.ts CURRENT [BASELINE]` to compare retained event counts, failure categories and latency buckets. The report reads UTF-8 JSON lines from standard input and writes JSON to standard output. It needs no credentials, additional services or database.

Use an authorized, restricted export of the application records above. Select comparable time windows for each build, check sampling and keep only the single field below. Adjust the build labels and time range to the deployment. An example projection for two builds active in the same interval follows.

```kusto
AppTraces
| where TimeGenerated > ago(1d)
| where Message contains "sql_workspace "
| extend record = extract(@"sql_workspace (\{.*\})", 1, Message)
| where tostring(parse_json(record).build) in ("trial-2", "trial-1")
| project record
```

The input must contain **only the value** of that field, one JSON object per line. Omit headers, timestamps and CSV quoting. Keep the extract private and follow the environment's retention policy. Never feed the tool raw traces, request bodies, local support reports or run logs. Try this synthetic input first in PowerShell 7.

```powershell
@'
{"v":1,"build":"trial-2","action":"editPreview","result":"pass","cause":"none","durationMs":500}
{"v":1,"build":"trial-2","action":"github_exchange","status":403,"cause":"state","elapsedMs":10,"count":1}
{"v":1,"build":"trial-1","action":"editPreview","result":"pass","cause":"none","durationMs":750}
'@ | node scripts/usage.ts trial-2 trial-1
```

For a private extract use `Get-Content -LiteralPath .\events.jsonl -Encoding utf8 | node scripts/usage.ts trial-2 trial-1`. In a POSIX shell use `node scripts/usage.ts trial-2 trial-1 < events.jsonl`. Omit the second label for a single build. Use distinct, public build labels. The report identifies the two sides by argument order only.

- Each row groups one action, outcome and cause. Browser records use `result`. Gateway records use HTTP `status`. A missing side is `null`. Inspect failures, retries, conflicts, cancellations and policy blocks alongside passes. An increased number of errors can also reflect an increase in usage.
- `records` counts retained events. `timed` excludes browser values of zero, which can mean an untimed event. Gateway timing includes zero. `p50Ms` and `p95Ms` use the nearest rank of the rounded durations. The last bucket caps at one hour. Missing timings stay `null`. `within500Ms` counts timed, successful edit previews at or below 500 ms. In the example only the current build has a qualifying edit. A state rejection in the same build needs separate investigation.
- `highestCounter` is the highest observed worker counter for that row. Rejection counters can recur across workers and minutes. Never add them together. The tool excludes other builds and `simulated` outcomes, with separate totals. Exclude development builds at the source since some ordinary events also occur in simulations.
- These counts cannot measure unique visitors, conversion or causality. Browser events require consent and may be dropped or sent again. A status read can succeed while a deployment fails. Trace a suspected regression using synthetic reproduction, appropriate service health checks and separately authorized evidence.
- Exit code 2 means no report. Check the build labels, data coverage, input size (64 MiB, up to 1024 characters per line), UTF-8 encoding and exact event schema. Unknown fields, unrounded timings and duplicate members invalidate the entire extract, even on a build you did not select. Use the tooling version that recognizes both sets of event codes.

## Triage

- **Immediate investigation** for an unexpected active revision, exposed credentials, an unrecognized cross-account write, unintended data access, a remaining grant, a mismatched SQL administrator or a release with missing evidence. Pause the affected path and reconcile against the providers before resuming.
- **Authorization** checks differ by status. Inspect origin forwarding for 403, expiration for 401, configuration and pauses for 503, provider responses for 502, then quota and edge behavior for 429. The gateway allows 32 concurrent auth operations and 8 metric operations. Per worker minute the ceilings are 300 begins, 300 exchanges and 6000 measurements. A request body has 5 seconds and 2048 bytes. Log no request body during diagnosis.
- **Availability** needs an independent external check for static files and credentials-free responses. A down site cannot report its own failures. Monitor HTTPS, CSP, the manifest digest, `controls.json` consistency, Function success and external dependencies. Set thresholds from a controlled baseline. Evaluate low-volume failures with synthetic checks, never an automatic write or a paid task.
- **Product regression** starts with the version and action. Reproduce with synthetic data on that build. Compare browser errors, startup and completion timing distributions by build and step. Inspect the individual journal and private run only with the project owner's authorization. If repeated reads show `partial`, reconcile the original request before any new write.
- **Support** can ask for the local diagnostics export, browser family, visible step and approximate time if the user consents. Inspect the report before sharing. Requests for provider IDs, incident timestamps and resource evidence belong on the restricted support channel. Never request passwords, session storage, tokens, authorization codes or an unfiltered HAR file.
