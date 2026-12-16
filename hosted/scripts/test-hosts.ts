import { settings } from "./hosting.ts";

// Keep the two exact origins in sync with the development server. Never
// point local application tests at a deployed site or allow all local ports.
export function testHosts(env: NodeJS.ProcessEnv = process.env) {
  const { workspace, preview } = settings("", env);
  if (![workspace, preview].every((site) => /^http:\/\/127\.0\.0\.1:[1-9]\d*$/.test(site)))
    throw Error("Use distinct loopback development ports for local tests.");
  return {
    workspace,
    preview,
    includes(url: string) {
      return url.startsWith(workspace + "/") || url.startsWith(preview + "/");
    },
  };
}
