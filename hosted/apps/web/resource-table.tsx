import { useEffect, useRef, useState } from "react";
import { allowed, phrase, portalOnly, type ResourceAction } from "../../packages/azure/resources.ts";
import { portal } from "../../packages/azure/inventory.ts";
import { config } from "../config.ts";
import { type ResourceView } from "./resource-state.ts";
import { useRemote } from "./remote.tsx";

export const actionText: Record<ResourceAction, [string, string]> = {
  start: [
    "Start app",
    "The test app can run and reach SQL again. This can consume network and compute allowances. We’ll check sign-in and the active version.",
  ],
  stop: [
    "Stop app",
    "Visitors lose access to the app. SQL, identities, the network rule and the repository stay in place. Some costs can continue.",
  ],
  revoke: [
    "Remove deploy access",
    "Remove the matching federated credential and role assignment. Already issued tokens may remain usable until expiry. The identity and database stay in place.",
  ],
  closeNetwork: [
    "Close network rule",
    "Remove the rule allowing Azure services to reach SQL. This will block test app access to SQL. The database and all rows remain. Restoring access requires a separate network review.",
  ],
  removeApp: [
    "Remove app",
    "Permanently remove this test app and its active version. Database rows, identities and your repository remain. Retention depends on the service. A new setup is needed to run the app again.",
  ],
  deleteDatabase: [
    "Delete database",
    "Delete all rows and schema, including anything you added. The app will no longer work. The server, identities, repository and any retained backups or logs remain.",
  ],
  removeRuntime: [
    "Remove app identity",
    "Remove the dedicated app identity. This cannot be undone. Confirm no other app or service depends on it first.",
  ],
  removeDeploy: [
    "Remove deploy identity",
    "Release jobs will need a new setup. This removes the dedicated identity only. The app and your database are separate.",
  ],
  removeServer: [
    "Remove SQL server",
    "Remove the empty logical server. No project database or firewall rule may remain. The server name can be released.",
  ],
  removeGroup: [
    "Remove empty group",
    "Remove the empty project group and its deployment history. The private GitHub repository and this browser draft remain.",
  ],
};
type Row = {
  name: string;
  detail: string;
  cost: string;
  state: string;
  action?: ResourceAction;
  hint?: string;
};
function inventoryRows(view: ResourceView): Row[] {
  const {
    target,
    scan: { state: s },
  } = view;
  const { plan } = target;
  const paused = s.app === "stopped" || s.app === "absent";
  const access = s.assignment || s.credential;
  const portal = "Confirm all dependencies in the Azure portal.";
  const rows: Row[] = [
    {
      name: "Test app",
      detail: plan.app,
      cost: "Builder preview terms apply.",
      state: s.app,
      action: s.app === "running" ? "stop" : s.app === "stopped" ? "start" : undefined,
      hint:
        s.app === "stopped"
          ? "Starting requires the reviewed version, access policy and SQL configuration."
          : "Check app state and version.",
    },
    ...(s.app !== "absent"
      ? [
          {
            name: "App version",
            detail: s.versionMatch ? "Matches the recorded deployment" : "Check the current version",
            cost: "Removing the app keeps SQL and identities.",
            state: s.ownerOnly ? "Owner only" : "Check sign-in",
            action: "removeApp" as const,
            hint: "Stop the matching app first.",
          },
        ]
      : []),
    {
      name: "Deploy access",
      detail: "Per-run federation and role",
      cost: "No separate compute.",
      state: access ? "Access present" : "No active grant",
      action: access ? "revoke" : undefined,
    },
    {
      name: "Network rule",
      detail: "AllowAzureServices · all tenants",
      cost: "Network traffic may incur charges.",
      state: s.firewall ? "Open" : "Absent",
      action: s.firewall ? "closeNetwork" : undefined,
      hint: "Stop the app and check the SQL administrator first.",
    },
    {
      name: "Database",
      detail: plan.server + "/board",
      cost: s.free
        ? "Free offer. Pauses at limit. Check backup retention."
        : "Check storage, usage and retained backups.",
      state: s.database,
      action: s.database !== "absent" ? "deleteDatabase" : undefined,
      hint: !paused
        ? "Stop the app first."
        : s.firewall
          ? "Close the network rule first."
          : "Confirm ownership and database status.",
    },
    {
      name: "SQL server",
      detail: plan.server,
      cost: "Check associated services.",
      state: s.server ? (s.ownerAdmin ? "Owner is admin" : "Check admin") : "Absent",
      action: s.server ? "removeServer" : undefined,
      hint: "Remove app, database and network rule first.",
    },
    {
      name: "App identity",
      detail: "runtime-" + plan.app,
      cost: "No separate compute.",
      state: s.runtime ? "Present" : "Absent",
      action: s.runtime ? "removeRuntime" : undefined,
      hint: "Remove the app and database first.",
    },
    {
      name: "Deploy identity",
      detail: "deploy-" + plan.app,
      cost: "No separate compute.",
      state: s.deploy ? "Present" : "Absent",
      action: s.deploy ? "removeDeploy" : undefined,
      hint: "Remove deploy access and check the SQL administrator first.",
    },
    {
      name: "Resource group",
      detail: plan.group,
      cost: "Check everything remaining in the group.",
      state: s.group ? "Present" : "Absent",
      action: s.group ? "removeGroup" : undefined,
      hint: "Remove each resource separately first.",
    },
  ];
  return rows.map((item) =>
    item.action && portalOnly(item.action, target) ? { ...item, hint: portal } : item,
  );
}
export function ResourceTable({
  view,
  apply,
}: {
  view: ResourceView;
  apply: (a: ResourceAction, text: string) => void;
}) {
  const {
    busy,
    project: { changing },
  } = useRemote();
  const [action, setAction] = useState<ResourceAction>();
  const [text, setText] = useState("");
  const [expired, setExpired] = useState(false);
  const confirm = useRef<HTMLHeadingElement>(null);
  const last = useRef<HTMLButtonElement>();
  const { target, scan } = view;
  const { state: s } = scan;
  useEffect(() => {
    if (action) {
      confirm.current?.focus({ preventScroll: true });
      confirm.current?.scrollIntoView({ block: "nearest" });
    }
  }, [action]);
  useEffect(() => {
    setExpired(false);
    const timer = setTimeout(() => setExpired(true), Math.max(0, scan.checkedAt + 300000 - Date.now()));
    return () => clearTimeout(timer);
  }, [view]);
  const required = action ? phrase(action, target.plan) : "";
  const locked = !!busy || !!changing || expired;
  return (
    <section className="stack small">
      <div className="line">
        <h3>Resource inventory</h3>
        <span className="caption">Checked {new Date(scan.checkedAt).toLocaleTimeString()}</span>
        {!config.simulation && (
          <a className="push" href={portal(target.plan)} target="_blank" rel="noreferrer">
            Open resource group
          </a>
        )}
      </div>
      {expired && (
        <p className="warning" role="status">
          This inventory expired. Refresh before making a change.
        </p>
      )}
      {s.server && !s.ownerAdmin && (
        <p className="warning" role="alert">
          The recovery owner is not the current SQL administrator. Restore that assignment in Azure before
          removing identities.
        </p>
      )}
      {s.app !== "absent" && !s.ownerOnly && (
        <p className="warning" role="alert">
          Owner sign-in could not be verified. Stop the app and review access in Azure.
        </p>
      )}
      {!s.group ? (
        <p className="source-confirmed">
          The dedicated group is absent. The GitHub repository and this draft remain available.
        </p>
      ) : (
        <div className={"resource-grid" + (action ? " confirming" : "")}>
          <div className="resource-rows">
            {inventoryRows(view).map((row) => {
              const key = row.action;
              const available = key && allowed(key, target, s);
              const danger = key && !!phrase(key, target.plan);
              return (
                <article key={row.name}>
                  <div>
                    <h3>{row.name}</h3>
                    <p>{row.detail}</p>
                  </div>
                  <div>
                    <strong>{row.state}</strong>
                    <p>{row.cost}</p>
                  </div>
                  <div>
                    {key && (
                      <button
                        className={danger ? "link danger-text" : "link"}
                        disabled={locked || !available || !!action}
                        onClick={(event) => {
                          last.current = event.currentTarget;
                          setAction(key);
                          setText("");
                        }}
                      >
                        {actionText[key][0]}
                      </button>
                    )}
                    {key && !available && <p>{row.hint}</p>}
                  </div>
                </article>
              );
            })}
          </div>
          {action && (
            <aside className="panel stack resource-confirm">
              <h3 tabIndex={-1} ref={confirm}>
                {actionText[action][0]}?
              </h3>
              <p>{actionText[action][1]}</p>
              {!!required && (
                <label className="stack small">
                  <span>
                    Type <strong>{required}</strong> to confirm
                  </span>
                  <input
                    value={text}
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setText(e.target.value)}
                  />
                </label>
              )}
              <button
                className={required ? "remove-confirm" : "primary"}
                disabled={locked || text !== required}
                onClick={() => apply(action, text)}
              >
                Confirm {actionText[action][0].toLowerCase()}
              </button>
              <button
                disabled={!!busy}
                onClick={() => {
                  setAction(undefined);
                  setText("");
                  requestAnimationFrame(() => last.current?.focus());
                }}
              >
                Cancel
              </button>
            </aside>
          )}
        </div>
      )}
    </section>
  );
}
