# Build a SQL app in the browser

This directory builds separately from the Developer Hub Pages site. Use Node 24 and run these commands from `hosted/`.

```sh
npm ci
npm run setup:starter
npm run check
npm test
npm run test:parity
npm run test:export
npm start
```

The contracts in `packages/contracts/schemas` describe the template, workspace protocol, publish approval and evidence. Run `npm run contracts` after editing a schema and commit the generated types. The build compiles schema checks ahead of time for a browser security policy that prohibits dynamic code generation.

The first variant is `task-board/react-dab`. Browser capability does not change the desktop starter status. The editor, preview and hosted app have distinct origins. Only the editor receives account consent. Tests use synthetic data and require no real GitHub or Azure account. Keep live publishing off until a controlled test environment is qualified.

## Browser walkthrough

Open [the local workspace](http://127.0.0.1:4173/) after starting both origins with `npm start`. The preview on port 4174 only accepts messages from the workspace. Leave both ports available. Change the business name and press Enter. Add Customer reference from Data, inspect its migration in Changes, edit a task, and try an invalid TSX change in Code. Undo it and download the project. A refresh restores your draft and resets sample rows. Another tab editing the same revision gets a separate local URL on a write conflict.

The mobile workspace uses Preview, Properties, Data and Publish. Open Properties to reach the remaining tools. Clearing browser site data removes drafts. Download a ZIP before moving to a different browser or device. Do not put sensitive material in application source, sample data or task text.

Use `npx playwright install chromium firefox webkit`, `npm run build` and `npm run test:browser` for the browser matrix. Playwright starts the loopback hosts if needed. Automated axe checks run in Chromium. They supplement manual keyboard, assistive technology and real-device review.

The build produces two separate static roots under `dist/`. Configure `WORKSPACE_ORIGIN`, `PREVIEW_ORIGIN` and `HUB_URL` before building for other hosts. Use distinct HTTPS origins and a trailing slash on the Hub base URL. Deploy the generated response headers with the assets. The preview has no account authority and no network API bridge. Its opaque frame may run code that you edit, so only supply synthetic data. Usage reporting defaults off. Download the bounded, local diagnostics report to inspect event names, duration and error categories.

## Local release checks

Install Chromium with `npx playwright install chromium` before the parity check. The test compares an esbuild fixture bundle and a Vite build with a fixed clock. Screenshots are in `.cache/parity`. The export check uses npm and the .NET 10 SDK in a separate fresh directory. To run the generated app directly, see [the task board](templates/task-board/react-dab/README.md).

`npm run test:sql` requires .NET 10 and Docker. Set `BOARD_CONTAINER_ENGINE=podman` to select Podman. This launches isolated SQL Server 2022 containers and requires accepting the [container license terms](https://go.microsoft.com/fwlink/?LinkId=746388). It exercises cold schema setup, additive migration, grants, concurrent writes, the packaged DAB guard and a simulated Easy Auth proxy on loopback. A passing run provides local evidence only.
