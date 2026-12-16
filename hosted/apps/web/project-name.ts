import { possibleCredential } from "../../packages/checks/private-text.ts";

// Keep the editor value intact. Avoid repeating a likely credential in
// browser history, repository suggestions or draft lists.
export function projectName(name: string) {
  return possibleCredential(name, "prose") ? "Team" : name;
}
