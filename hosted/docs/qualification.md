# Compare a proposed Azure test configuration offline

Use this optional check before a [controlled test](azure-test-app.md#prepare-a-controlled-trial). It compares selected private observations with the starter and proposed roles in a reviewed checkout. It has no network client, token input, grant, enrollment or workflow dispatch. Keep live publishing off. A match establishes consistency between the supplied values and this version of the tools. Someone can fabricate a complete match.

## Rehearse the comparison

From `hosted/` with Node 24, the locked packages installed and [the pins checked](validation.md#quick-check), run the example with no account. It uses invented identifiers and the workflow revision from the starter.

```sh
node scripts/qualify.ts --example | node scripts/qualify.ts --check
```

Expect `"source": "example"`, `"matches": true` and `"liveVerified": false`. The example shows the shape and expected constants for each section. Never submit the example as a test result. The check is local to this checkout, independent of the browser, the Function and GitHub Actions.

## Prepare private observations

Use an isolated test repository and subscription only after the owners authorize observation. Compare evidence from the same repository, workflow revision, run and subscription. Preserve the original observations privately for independent review. Use a trusted machine outside the app project, keep the worksheet out of Git and do not paste it into an issue, task, workflow log or public report.

Start a fresh UTF-8 JSON file with `{"version":1,"source":"owner"}` and add only the sections you have checked. Inspect `node scripts/qualify.ts --example` for the exact field names. Keep IDs as decimal strings for GitHub and GUIDs for Azure. Extract the named fields, never a credential, token, raw API dump, user name, sign-in response, app source or repository URL. Use at most 512 KiB and 16 levels of nesting. Duplicate keys are invalid.

In PowerShell 7, point `$worksheet` at the private file. In a POSIX shell use standard input redirection.

```powershell
Get-Content -Raw -Encoding utf8 -LiteralPath $worksheet | node scripts/qualify.ts --check
```

```sh
node scripts/qualify.ts --check < "$worksheet"
```

### GitHub observations

| Section | What to compare |
| --- | --- |
| `proposed` | Use the original review record to supply independent expectations. The repository uses `organizationId`, `repositoryId` and `branch`. The reviewer needs `reviewerId`, `organizationId` and `operatorId`. Add `runId` and the 40-character default branch `commit` only when checking a specific first attempt. |
| `repository` | Private status, repository ID, default branch and organization type and ID. |
| `reviewers` | From the [protected environment](https://docs.github.com/en/rest/deployments/environments?apiVersion=2026-03-10), include the name and every `required_reviewers` rule with its exact self-review setting, reviewer types and IDs. Review other protection rules separately. The test profile expects one independent user. |
| `branches` | Include `deployment_branch_policy` and the count and names of all [deployment rules](https://docs.github.com/en/rest/deployments/branch-policies?apiVersion=2026-03-10). Use one literal branch. Treat incomplete results as missing. |
| `settingsReview` | Record the operator's separate observation of [administrator bypass and branch versus tag selection](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments). Omit this section if either is unknown. Test effective enforcement independently. |
| `subjectTemplate` | Compare the repository's [custom OIDC subject settings](https://docs.github.com/en/rest/actions/oidc?apiVersion=2026-03-10), including the exact ordered claim keys. |
| `runFields` | Use only the listed [claim fields](https://docs.github.com/en/actions/reference/security/oidc) from an approved isolated exercise. Never print, save or pass the signed token. Leave this section out before that exercise. The check rebuilds the expected subject using the immutable caller, run, commit and actor. Signature, token dates, actor login, repository name, caller path and real credential exchange require independent verification. |

### Azure observations

You can check `operations`, `builder` and `managedIdentity` before selecting an account in the workspace. Never infer a supported operation from a URI or from the example. Keep missing evidence visible.

| Section | What to compare |
| --- | --- |
| `proposed` | Supply `sqlRegion` in normalized form such as `westus2` for the SQL check. For either role provide `subscription`, `setupRoleId` and `updateRoleId` from the independent review. |
| `builder`, `managedIdentity`, `sql` | From each [provider registration](https://learn.microsoft.com/en-us/rest/api/resources/providers/get?view=rest-resources-2021-04-01), include the namespace, state and one relevant resource type with the returned API versions and locations. Builder and the managed identity use West US 2. Check SQL at the proposed location. |
| `operations` | From [provider operations metadata](https://learn.microsoft.com/en-us/rest/api/authorization/provider-operations-metadata/get?view=rest-authorization-2022-04-01), flatten the provider and resource type operation lists. Keep `name` and `isDataAction` once per relevant operation. Compare the union of the owner's [setup checks](../packages/azure/preflight.ts) and both [deployment roles](../packages/azure/access.ts). Unknown classification, duplicates and data-plane actions cannot confirm a required operation. |
| `setupRole`, `updateRole` | For each [role definition](https://learn.microsoft.com/en-us/rest/api/authorization/role-definitions/get?view=rest-authorization-2022-04-01), include the ARM ID, type, all assignable scopes and all permissions. Preserve any conditions or extra grants so the check reports a difference. This worksheet compares a custom role available at that single subscription with one exact permission set. Role availability does not establish assignment. Inspect actual effective access at the dedicated group, including inherited permissions and denies. |

## Read the result

- Exit `0` means all sections matched, or that the example printed successfully.
- Exit `1` means the report contains `missing` or `different`. Supply missing evidence only when authorized. Check independently for changed pins, incomplete lists, substituted identities and overly broad roles. The `unconfirmedOperations` list contains only names built into this checkout. A malformed or missing section can leave the list empty. Read the section result as well.
- Exit `2` means the tool could not run or interpret the worksheet. Check the command, encoding, limits, version and section names. The error intentionally omits the input.

The output omits the supplied values. Keep it with the private review. It cannot validate account eligibility, charges, network access, runtime identity, actual tenant policy, session freshness, Builder availability or SQL behavior. Follow [federation and role qualification](azure-test-app.md#federation-and-role-qualification) and obtain separate approval before any live trial. A mismatch is a reason to investigate. Do not widen a role to make a test pass.
