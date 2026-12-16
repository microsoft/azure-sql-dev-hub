import { config } from "../config.ts";
import { supportFile } from "./diagnostics.ts";

export function LaunchHelp({ brief = false }: { brief?: boolean }) {
  return (
    <section className="launch-help stack small" aria-label="Startup diagnostics">
      <strong>Need help?</strong>
      <p>
        Build <code>{config.build}</code>
        {config.simulation ? " · Simulation" : ""}
      </p>
      <p>
        Download the recent steps and error categories to review before sharing. The report leaves out project
        text, links and sign-in details.
      </p>
      <button onClick={() => supportFile(brief ? "brief" : "board")}>Download diagnostics</button>
    </section>
  );
}
