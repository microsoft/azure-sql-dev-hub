import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { developmentOrigin, developmentServer } from "./dev-server.ts";

// This command is only for a reviewed local checkout or private Codespace.
let stage = "checking development settings",
  stopping = false;
const consent = new AbortController();
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const stop = () => {
  stopping = true;
  terminal.close();
};
terminal.on("close", () => {
  stopping = true;
  consent.abort();
});
terminal.on("line", (line) => {
  if (line.trim().toLowerCase() === "stop") stop();
});
terminal.on("SIGINT", stop);
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

async function start() {
  const port =
    process.env.CODESPACES !== "true" && process.argv.slice(2).includes("--automatic-port") ? 0 : 5174;
  if (port) developmentOrigin(port);
  console.log("Disposable SQL Server 2022. Keep the app port private. Use synthetic data only.");
  {
    console.log("Review the SQL Server container terms at https://go.microsoft.com/fwlink/?LinkId=746388");
    const accepted = await terminal.question(
      "Accept the terms and start a local database? Type yes to continue. ",
      { signal: consent.signal },
    ).catch((error) => {
      if (consent.signal.aborted) return "";
      throw error;
    });
    if (accepted.trim().toLowerCase() !== "yes") {
      console.log("No database started.");
      return;
    }
  }
  if (stopping) return;
  // A declined or abandoned prompt should never have to load the SQL driver.
  stage = "loading the development tools";
  const [{ withLocalSql, owner }, { withDab }, { migrate, migrationFiles }] = await Promise.all([
    import("./local-sql.ts"),
    import("./local-dab.ts"),
    import("./migrate.ts"),
  ]);
  if (stopping) return;
  stage = "starting the SQL Server container";
  console.log("Starting a disposable database…");
  await withLocalSql(
    async (db, login) => {
      if (stopping) return;
      stage = "preparing the schema and restricted login";
      const files = migrationFiles();
      await migrate(db, owner, files);
      await db.request().batch(files["db/grants.sql"]);
      if (stopping) return;
      stage = "starting Data API builder";
      await withDab(login, resolve(".artifacts/dab"), async (dab, identity) => {
        if (stopping) return;
        stage = "binding the app to loopback" + (port ? " on port " + port : "");
        const session = await developmentServer({
          dab,
          principal: identity(),
          directory: resolve("dab/ui/.local-sql"),
          port,
        });
        try {
          if (stopping) return;
          console.log("Open " + session.origin + "/ in a browser.");
          console.log(
            "Enter the code shown by your browser. Type stop here to remove this session and database.",
          );
          stage = "serving the SQL board";
          for await (const line of terminal) {
            if (line.trim().toLowerCase() === "stop") break;
            console.log(
              session.pair(line)
                ? "Browser approved. Select Continue in your browser."
                : "Check the code in your browser. Refresh it if the code expired.",
            );
          }
        } finally {
          stage = "closing the local board and removing its database";
          await session.close();
        }
      });
    },
    (engine, name) =>
      console.log(
        "If interrupted, check this container with " +
          engine +
          " ps --filter name=" +
          name +
          ". If still running, remove it with " +
          engine +
          " stop " +
          name,
      ),
  );
  console.log("Development session ended.");
}
try {
  await start();
} catch {
  console.error("Could not finish " + stage + ". Check prerequisites and cleanup steps in README.md.");
  process.exitCode = 1;
} finally {
  terminal.close();
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
}
