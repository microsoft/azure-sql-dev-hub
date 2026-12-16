import { config } from "../config.ts";

export function SimulationLabel() {
  if (!config.simulation) return null;
  return (
    <strong className="provider-mode" title="GitHub, agent and Azure actions are simulated in this browser.">
      Simulation
    </strong>
  );
}
