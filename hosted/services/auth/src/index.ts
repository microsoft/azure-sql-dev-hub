import { app } from "@azure/functions";
import { pauses } from "../../../packages/checks/controls.ts";
import { gateway } from "./gateway.ts";

const handle = gateway({
  origin: process.env.WORKSPACE_ORIGIN || "",
  appId: process.env.GITHUB_APP_CLIENT_ID || "",
  secret: process.env.GITHUB_APP_CLIENT_SECRET || "",
  pauseGitHub: pauses(process.env.PAUSED_OPERATIONS).some((key) => key === "github" || key === "package"),
  metrics: process.env.ENABLE_METRICS === "true",
  build: process.env.BUILD_VERSION || "local",
});
for (const [name, route] of [
  ["begin", "auth/github/begin"],
  ["exchange", "auth/github/exchange"],
  ["metrics", "metrics"],
] as const) {
  app.http("workspace_" + name, {
    route,
    methods: ["POST"],
    authLevel: "anonymous",
    handler: (request, context) =>
      handle(name, request, (event) => context.info("sql_workspace", JSON.stringify(event))),
  });
}
