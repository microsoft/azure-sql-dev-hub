import { type PublishPlan } from "../contracts/index.ts";
import { Arm, ensure } from "../azure/arm.ts";
import { addresses } from "../azure/inventory.ts";
import { environments } from "./azure.ts";

// An exhaustive local world can prove there are no other references.
// Do not implement this by assuming an empty Azure preview listing is complete.
export async function removeExclusive(
  arm: Arm,
  plan: PublishPlan,
  what: "removeGroup" | "removeRuntime" | "removeDeploy" | "removeServer",
) {
  const isolated = environments.get(arm);
  ensure(isolated, "ownership");
  const { rg, sql, admin, deployment, runtime, deploy } = addresses(plan);
  const { resources } = isolated.cloud;
  const path =
    what === "removeRuntime"
      ? runtime
      : what === "removeDeploy"
        ? deploy
        : what === "removeServer"
          ? sql
          : rg;
  const id = resources[path];
  ensure(id, "ownership");
  const metadata =
    what === "removeServer"
      ? [admin, sql + "/azureADOnlyAuthentications/Default"]
      : what === "removeGroup"
        ? [deployment]
        : [];
  const attrs = id.properties as Record<string, string>;
  const references = [path, attrs.clientId, attrs.principalId].filter(Boolean);
  for (const [k, v] of Object.entries(resources)) {
    if (k === path || metadata.includes(k) || k === deployment) continue;
    const text = JSON.stringify(v).toLowerCase();
    ensure(
      !k.toLowerCase().startsWith(path.toLowerCase() + "/") &&
        !references.some((ref) => text.includes(ref.toLowerCase())),
      "ownership",
    );
  }
  for (const ref of [...metadata, path]) delete resources[ref];
  await isolated.persist?.(isolated.cloud);
}
