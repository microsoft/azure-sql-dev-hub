# Upgrade a saved task board

Browser edits live in a draft. A private save records an exact GitHub commit. A deployment has a separate release record and may still serve an earlier version. Updating the workspace does not change either remote record.

## Restore a workspace ZIP

1. Start the Team task board in a browser and choose **Open ZIP** in the footer or **Workspace tools**. **Project** also offers **Open a project ZIP**. You need access to the workspace site and local browser storage. You can do this without signing in.
2. Select the original ZIP from **Download project** or **Download saved revision**. Keep only trusted source. Inspect the project name and custom fields. Expand **Compare files with the starter** to review UI, tests, model and generated changes. For a known older version, review which protected files will come from today's starter.
3. Choose **Create separate draft**. This writes a new browser record without changing the current draft. Choose **Open restored draft** to start its isolated preview in another tab. Bookmark the new address on this device. The address alone cannot move the draft to another browser.
4. Review **Changes**, try the app with fresh sample rows, and download another copy before clearing site data. For a private save or a deployment, reconnect to the provider and check the exact active project separately.

The workspace checks the ZIP locally in a dedicated worker. It accepts the workspace's deterministic format with up to 200 text entries, 512 KiB per file, 5 MiB uncompressed and 6 MiB on disk. It bounds the stream, checks the encoded bytes against the workspace writer, validates a current or previously reviewed starter, and rebuilds the editable draft from current protected files. A saved ZIP with a receipt must match its source digest. A match cannot prove the receipt's origin or the state of a live app.

A restored draft contains the editable model, components, styles and supported tests. It excludes account connections, saved brief, agent requests, deployment records and GitHub history. Preview data starts over. Never send ZIP files or unfiltered source in public support messages.

Keep the original if you see a failure. Try a compatible browser, free storage, or download the project again. Edited workflows, invalid models, repacked archives, a repository ZIP from GitHub and partial emergency exports of editable files require manual review in a text editor. Do not run unfamiliar code. A credential warning calls for review and replacement of exposed credentials.

## Adopt an updated screen

Drafts keep editable files, even if you have never changed them. For example, an older task board may still use its original save messages and dialog behavior after the protected files update.

1. Download the draft. In **Code**, select `dab/ui/src/screens/Board.tsx`, choose **Reset file** and review the differences. The current template distinguishes a confirmed change followed by a failed read from a missing acknowledgment. **Retry refresh** can only read.
2. Choose **Cancel** to keep a customized board, including any examples you added. Copy individual changes in the editor if needed. **Reset file** replaces that entire file, including edits to the views. **Undo** restores the previous draft version.
3. Review `dab/ui/src/components/TaskEditor.tsx` separately for keyboard focus changes. Try the preview, run **Check types**, then review **Changes** before saving or downloading. For a file added after the template, the dialog shows the last saved GitHub version if one exists.

## Upgrade as the project owner

1. Download the current draft for safekeeping. Open **Publish** and connect the GitHub account that owns the save. On another device, use the exact private repository name and **Inspect existing project**. Verify its owner, branch, previous commit and contents. If available, **Compare with GitHub** checks the current head again.
2. If a previous save was interrupted, inspect the candidate on GitHub. For an old starter the workspace blocks resume. Clear only the pending record after determining what exists, then import or compare the actual private project. Keep any local work that has not reached the branch. Clearing a record never removes a repository or a workflow run.
3. Review file differences and choose whether to load or combine. The editor keeps supported UI edits, tests and model fields. The current compiler rebuilds the schema and data access files. A change to a protected file outside a recognized snapshot blocks import. Keep that repository and use the desktop workflow for manual review. Do not copy a prior deployment workflow into your new draft.
4. Review **Update from the starter**. Expand the file names, inspect the current source, check local changes and verify any agent request records. Acknowledging this specific update enables a new private save. Closing the dialog clears that acknowledgment. A moved branch requires another comparison. An active agent request must finish or be dismissed before you save.
5. Verify the new commit on GitHub before reviewing any new Azure plan. A starter update does not trigger a release. Compare the previous database structure with the proposed additive changes and check the existing owner's resources. A rollback can select a compatible retained app version while the current reviewed workflow remains in control.

A waiting release using an older managed workflow keeps its status, cancellation and access removal controls. Do not attempt to approve it from an old tab. Check GitHub for completion, confirm the temporary identity grants are gone, then close the operation. If account, policy, fingerprint or ownership checks fail, leave the resources intact and ask the original owner to verify the workflow and assignments independently. See the [operations guide](operations.md).

## Review a warning in an earlier project

An older saved board can contain a value newly recognized by the editor. In **Publish**, check the file and line. Repair editable source, then review the starter update again. A new save applies the current checks to the exact files going to GitHub. For a pending save, check what reached the repository before clearing the record. Edits to your draft cannot change previously approved files.

If the warning points to a saved `BRIEF.md`, choose **Drafts** and **Duplicate draft** to keep the editable board and its model in a separate local draft. Review that copy independently. The old agent brief, GitHub connection and release history stay with the original. A stand-alone project brief from an earlier version stays readable and downloadable if the current rules prevent sharing it. Start a fresh brief with reviewed text.

A ZIP can contain the flagged value. Review the [response steps](operations.md) if it may have been exposed.

## How compatibility is established

- The trusted static site loads a pinned starter. The small closed list in `packages/contracts/previous.ts` maps reviewed Git commits to a SHA-256 fingerprint of fixed files and the precise immutable caller pin. A release label or file supplied by the application cannot extend this list.
- `validateSaved` recognizes a listed source for comparison, recovery and validation of an existing save parent only. It verifies every fixed path and byte digest, then runs model, generated files, task records and allowed edits through the source validator. A recognized earlier snapshot retains the original content checks on read. Every new save, verification, agent launch and release requires the current checks. The server-side workflow reconstructs expected input from its own trusted checkout.
- Saved bytes stay separate from the current draft. The draft takes the current protected code, editable surface and regenerated outputs. A new save preserves prior immutable task records. Verification, agent starts and deployment require current protected bytes. A manual dependency or workflow change leaves this managed path.
- For a recorded Azure operation, the release policy must recompute under the current qualification using the exact historical workflow from the closed list. The repository, owner, human operator, reviewer, tenant, subscription, role definitions and service settings still have to match. A historical grant cannot be started or renewed by the new workspace. Removal checks the actual subject and scope. An incompatible policy needs controlled owner recovery.

## Maintainer checks

Use a full Git history from the Hub root with the matching preview branch, Node 24, the hosted dependencies and starter installed. Run from `hosted/`.

```sh
npm run test:pins
npm run build
npm run test:upgrade
```

The pin audit compares the current starter, workflow and release dependencies against committed Git objects. The upgrade tests load the exact earlier Git archives, without executing old scripts. They exercise source integrity, new migration files, retained task records, moved branches, resource recovery, cancellation, policy drift, update and rollback. The browser tests use synthetic records for earlier builds in isolated profiles. They never contact GitHub or Azure.

For a planned rotation review the outgoing release first. Keep its full source commit, fixed-file fingerprint and workflow SHA only if the current compiler and security policy can still accept those files for recovery. Obtain the fingerprint from `fingerprint` in `packages/github/upgrade.ts` on the exact tracked starter in the outgoing checkout. Confirm it against the archive test. Never calculate a new trusted value from an app repository or a browser's recovery record. Review the three release pins after any change to the policy or the starter. Keep an emergency owner cleanup plan for unsupported or revoked versions.
