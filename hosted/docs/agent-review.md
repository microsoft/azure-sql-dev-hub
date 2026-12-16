# Delegate a task and review the result

## Start with a selection

In **Design**, select a task card, the header or a task form and choose **Ask an agent about this**. In **Data**, pick a table or column. **API** uses the selected endpoint. **Code** can suggest a task for the open UI file or a repair for a preview problem. Suggestions use known paths, identifiers and, when available, a line number. They omit sample values, queries and raw errors.

Edit the task and its acceptance examples before review. Closing the dialog keeps your edits in this tab until reload. Choosing a different part offers **Use this suggestion** and **Undo example**. Review saves a recovery copy in this browser. Inspect the exact project files and brief before committing them to GitHub. A provider with repository access can read more than the selected file.

A broken preview can still be committed to the default branch. Before sharing it, choose **Recover source** and **Download current draft**. Review the file differences and restore just the failed file to keep unrelated edits. If the model is invalid, repair it in **Code** or review the regenerated SQL when restoring the model. Check the working preview and review the changes before saving.

## Add a problem report form

1. Open **Project**, then **Ask an agent** on the **Add a form** card. You can also choose **Use form example** from an existing brief. Use **Undo example** to go back to your text.
2. Review the goal and acceptance examples. Choose **Try example in browser**. The preview runs a built-in change using synthetic rows. There is no sign-in, repository write or agent job.
3. Choose **Report a problem**. Type *Missing link in the sample*, choose Navigation and set Impact to **Work is blocked**. Check the task preview. The area and description together can have up to 120 characters.
4. Choose **Create task**, then **Open task** in the confirmation. Check the project, To do stage, High priority and empty assignment. This shortcut also works if filters hide the task. A retry after an uncertain write uses the original request ID.
5. Review the four files. The form uses the existing owner and task command. **Apply to draft** copies the source changes into your draft. It leaves your sample submission behind. Choose **Undo** to remove the change.
6. To try an agent handoff instead, choose **Back to task** before applying. Review the exact brief and copy it or follow the private save flow. The unchanged form brief selects the same four-file example in simulation. You still review the proposal and decide whether to take it.

## Try equipment loans without an account

1. Open the task board. Choose **Project**, **Try an example**, then **Equipment loans**. On a phone, open Project from Workspace tools.
2. In the proposed app, choose **Loans**, **Check out**, **Fill sample loan** and **Save loan**. Check that Maya Chen’s tripod kit appears under Overdue. The sample day is March 15, 2027. Choose **Return**, cancel once and then confirm with **Mark returned**. The row moves to Returned.
3. Review the changed files. In a fresh draft, look for `db/migrations/0002_equipment.sql`. Existing tasks keep an empty value. The workspace generates the SQL and client types. The preview uses synthetic data.
4. Choose **Go back** to discard the proposal or **Apply to draft** to keep the source. The test loan disappears. Check the task editor, use Undo and Redo, reload the draft or download it. Undo history lasts until reload. Save and deployment remain separate actions.

A task with a nonempty Equipment value is a loan. The member is the borrower and setting the stage to Done marks it returned. The Loans view includes all projects. Editing or clearing Equipment in the ordinary task form also changes which loans appear. There is no reservation rule or unique asset constraint. Use a transactional inventory design before relying on exclusive checkout.

The built-in examples work on supported versions of the board. If an overlapping file, existing field or board edit prevents a safe change, keep your draft and try a separate one. The same previews are available from an unchanged example in **Build with an agent**. Editing the request switches to the custom task flow.

## Local rehearsal

Use `npm start` in `hosted/`. Open [Build with an agent](http://127.0.0.1:4173/?intent=agent) in a fresh browser context. All providers here are simulated. There are no AI calls, GitHub events or charges.

1. Keep the **Due soon** example and **Choose an agent on GitHub**. Review the private save, connect the demo account and save the project. Inspect the exact change to the brief and the new request record.
2. Commit the brief, then approve the separate handoff. The demo shows a pointer and can simulate a PR with a fixed patch. Custom instructions do not change that patch. Keep working in the browser to change the business name, then return to **Project** and **Open agent work**.
3. Choose **Find pull requests**. In a fresh simulation there is no match. Choose **Simulate pull request**, repeat the search and select **Inspect #1**. Choose **Check reviews and workflows**. The sample has no submitted decisions or linked runs. Check that recording a review is still disabled. Expand each file. Under **App types**, choose **Check proposal types** and **Check base types**. Both should pass on this example. Recording a review remains disabled. Choose **Try proposed app**, then **Due soon**. The sample clock is 2027-03-15. Expect three unfinished tasks in Spring launch. Try filtering, then go back to the board. This frame has independent fixture state.
4. Record your review and simulate an owner merge. Choose **Combine in draft** to keep your edits. A squash produces a distinct commit. Save additional edits and verify the new commit separately. No earlier run supplies release evidence.
5. In a fresh draft, use the field example and the simulated Copilot route. Try a reload and reconnect. Generate the nullable field on the PR branch, inspect the new head and look for Reference in the sample task editor. No generated SQL runs in the browser.
6. Use **Use equipment loans example** on a fresh board and simulate the pull request. Inspect six proposed files, then four regenerated outputs. Try the app again before recording a review. The reviewed loan example uses the same changes as the local preview. For other requests the simulation discloses the fixed example for the selected scope.

For a direct task still in progress, automatic status updates pause while a proposal is open for inspection. Use **Refresh task** to check the provider without leaving the review. Inspect the pull request again for the latest files. Recording a review still checks the exact head and base. Switching to a different number ends the inspection and lets automatic updates resume for unfinished tasks.

## Compare the proposal with its starting commit

Use **Agent proposal** after inspection. If the workspace asks for generated files, review and commit those first, then inspect the new head. Open **Check proposal types** to check the React and TypeScript source in a browser worker without running the proposed app. Use **Check base types** to see if errors or task field suggestions already appeared in the saved project. The two results show separate commit prefixes. Neither check uses unsaved local edits.

Expand an issue for a short, read-only source excerpt. Share the file and line with the author through your usual review process. You can cancel and recheck either commit. A new inspection clears both results. If the checker cannot load, retry or run the checks on the exported project. Leave the browser check out of release evidence. A successful result still requires an app trial before recording your review. Verify the build, tests and database changes independently on the merged commit.

## Try a concurrent model edit

1. In a fresh draft, choose **Use field example**. Connect and save the request, approve a demo handoff and select **Keep working in the browser**.
2. Rename the business. In **Data**, add a short text field called Inventory tag. Return through **Project** and **Open agent work**. Simulate the proposal. The new Reference field uses the same migration number as the local field.
3. Switch between **My changes** and **Agent proposal**. Both compare to the saved commit. Download the browser draft separately as a backup. The two previews share no row data. Inspect **Combined model** to see the impact of keeping both fields.
4. In **Agent proposal**, inspect the generated files and commit them to the PR. Choose **Try proposed app**, then **Show sample tasks**. The proposal uses the original business name. Save and clear a Reference in a task. Inventory tag lives only in the draft at this point.
5. Record your review and simulate the owner merge. In **Keep version**, select **Both** and then **Combine in draft**. Check that the renamed business, Reference and Inventory tag all appear. Save and verify the combined commit separately.

The combined option keeps the GitHub column order, merges independent settings and appends new local fields. It regenerates SQL and client files in the browser. It cannot resolve different edits to the same setting, conflicting field names or types, or an excessive field count. A choice that would remove a saved column is disabled. Other overlapping source files require individual decisions. If in doubt, cancel and save a local copy. Loading the GitHub version replaces the current draft.

Run `npm test`, `npm run build`, `npm run test:browser -- agent.spec.ts examples.spec.ts` and `npm run test:export`. The clean ZIP test includes a custom field, Reference, the report form, both new views and their tests. The local SQL suite covers consecutive migrations, a retained UI and read/write through Data API builder. For failures use the local diagnostics and check the individual browser projects. Run support cases with synthetic data. Leave tracing disabled around real sign-in and private project content.

## Live provider contracts

* [GitHub Agents](https://docs.github.com/en/copilot/concepts/agent-capabilities/about-agents/about-third-party-coding-agents) lets the owner select an available provider. The alternate issue link opens an unassigned draft. Assignment may start paid work.
* [Claude Code on the web](https://code.claude.com/docs/en/web-quickstart#pre-fill-sessions) receives a short pointer and, only with a separate selection, the repository slug. Query parameters can appear in history and destination logs. The user checks the branch, connects the separate integration and submits.
* [Codex in ChatGPT](https://learn.chatgpt.com/docs/cloud) uses a guided cloud environment selection. The workspace does not assume any particular model, entitlement or session outcome.
* Direct [Copilot task creation](https://docs.github.com/en/rest/agent-tasks/agent-tasks?apiVersion=2026-03-10) requires an eligible GitHub App user token. Enable `ENABLE_COPILOT_TASKS=true` only on a separately qualified pilot build. Validate Copilot Business or Enterprise, private repository policy, Agent tasks write, costs and the app installation. Do not start a task as an eligibility probe. No app or user token goes into a prompt. After an ambiguous POST, the owner must inspect and attach the correct provider task. A task artifact ID is not used as a pull request number.

All routes use the reviewed private repository and a fresh request ID. Never put credentials or customer data in the brief. An agent may access the entire project and its history. Review all integrations in the target repository first. External automation and webhooks are outside this workspace's control. Use a dedicated personal or organization sandbox with no secrets, workflows other than the reviewed starter or external push triggers. The signed-in user approves the task. The organization and user IDs are checked separately.

## Review and recovery

Pull requests read permission is required to inspect a private PR in the workspace. Review, requested changes, readiness and merge remain under GitHub controls. The workspace supports an exact number or canonical GitHub URL, the same private repository on both sides and the request ID in the title or description. It checks ancestry, full trees and current refs. Changed modes, deletes, dependencies, authentication, instructions, verification UI and unexpected files block automatic continuation.

**Find pull requests** reads the [25 most recently updated requests](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2026-03-10#list-pull-requests) targeting the saved branch. Only a matching marker and repository appear. Select a specific pull to inspect its files. Older results may require the URL. A completed session can have no linked pull request. Check the provider for the outcome before requesting more work. For a question, timeout or cancellation, inspect partial changes first.

**Check reviews and workflows** reads the current pull, [review history](https://docs.github.com/en/rest/pulls/reviews?apiVersion=2026-03-10#list-reviews-for-a-pull-request) and, with Actions read access, [pull request runs](https://docs.github.com/en/rest/actions/workflow-runs?apiVersion=2026-03-10#list-workflow-runs-for-a-repository). A second pull read checks for changes. Counts cover the inspected commit only. They show each user account’s last submitted approval or change request, excluding dismissed decisions and bots. Linked runs need the same repository, PR and head. Other checks can exist. Missing permissions or a full page of 100 entries can prevent a summary. Reports disappear on reload. Titles, discussions and reviewer names stay out of the project journal and telemetry.

Review the code and test scripts before allowing a workflow. Workflow approval, code approval and your local review are separate. A waiting run can need attention for several reasons. Check GitHub for the actual requirement and eligible reviewers, including [cloud agent restrictions](https://docs.github.com/en/copilot/concepts/security-governance-and-network-settings/risks-and-mitigations). A solo owner can ask a maintainer for a reviewer or keep working on the saved project. A closed, unmerged pull needs a replacement or reopening. If the default branch moved, compare the latest project before requesting another change.

For a field task, only one new nullable field can be proposed. The browser rebuilds the generated model, SQL migration, views and command independently. Missing results need a separate explicit commit on the same PR branch. Any change to a reviewed head invalidates it. Preview uses synthetic data. It does not execute proposed tests or prove Azure SQL. Inspect tests before running them in isolation.

The pilot requires the signed-in user to merge the exact reviewed tree on the current default branch. Organization rules can still require another reviewer. If a head moves, re-inspect before proceeding. When reopening an imported compatible repository, use **Resume previous task** to recover the marker in the private project. Select the exact task or PR. Cross-device uniqueness is not guaranteed. Stopping local tracking has no effect on external work. The owner must cancel tasks or revoke provider access with the provider.

Merged changes require a new manual verification run bound to the merged commit. If local edits are added, save and verify that later revision instead. A PR approval or successful check never authorizes Azure deployment.
