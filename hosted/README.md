# Build a SQL app in the browser

This directory builds separately from the Developer Hub Pages site. Use Node 24 and run these commands from `hosted/`.

```sh
npm ci
npm run setup:starter
npm run check
npm test
npm run test:parity
npm run test:export
```

The contracts in `packages/contracts/schemas` describe the template, workspace protocol, publish approval and evidence. Run `npm run contracts` after editing a schema and commit the generated types. The build compiles schema checks ahead of time for a browser security policy that prohibits dynamic code generation.

The first variant is `task-board/react-dab`. Browser capability does not change the desktop starter status. The editor, preview and hosted app have distinct origins. Only the editor receives account consent. Tests use synthetic data and require no real GitHub or Azure account. Keep live publishing off until a controlled test environment is qualified.

## Local release checks

Install Chromium with `npx playwright install chromium` before the parity check. The test compares an esbuild fixture bundle and a Vite build with a fixed clock. Screenshots are in `.cache/parity`. The export check uses npm and the .NET 10 SDK in a separate fresh directory. To run the generated app directly, see [the task board](templates/task-board/react-dab/README.md).

`npm run test:sql` requires .NET 10 and Docker. Set `BOARD_CONTAINER_ENGINE=podman` to select Podman. This launches isolated SQL Server 2022 containers and requires accepting the [container license terms](https://go.microsoft.com/fwlink/?LinkId=746388). It exercises cold schema setup, additive migration, grants, concurrent writes, the packaged DAB guard and a simulated Easy Auth proxy on loopback. A passing run provides local evidence only.
