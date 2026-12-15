# Team task board contribution guide

Read the reviewed request in BRIEF.md. Use Node 24. Install with npm ci and npm run setup. Run npm run check and npm run build. Run npm run test:sql only with a disposable container and permission to accept its license. Report each check and any missing evidence.

Keep changes to existing components and screens under dab/ui/src, the theme stylesheet and relevant new tests. Preserve semantic controls and keyboard navigation. Use the typed data client. Keep dates date-only. Do not change authentication, permissions, dependencies, workflows, build configuration, seed, grants or deployment scripts. For approved schema changes propose the additive model edit in model/app.json and report the need to regenerate protected outputs through the workspace. Do not hand-edit generated files.

Do not include real customer data, credentials or provider responses. Return a draft pull request with the request ID, changes and test instructions. Leave merge, resource creation and deployment to the owner.
