# Build a SQL app in the browser

This directory builds separately from the Developer Hub Pages site. Use Node 24 and run these commands from `hosted/`.

```sh
npm ci
npm run check
npm test
```

The contracts in `packages/contracts/schemas` describe the template, workspace protocol, publish approval and evidence. Run `npm run contracts` after editing a schema and commit the generated types. The build compiles schema checks ahead of time for a browser security policy that prohibits dynamic code generation.

The first variant is `task-board/react-dab`. Browser capability does not change the desktop starter status. The editor, preview and hosted app have distinct origins. Only the editor receives account consent. Tests use synthetic data and require no real GitHub or Azure account. Keep live publishing off until a controlled test environment is qualified.
