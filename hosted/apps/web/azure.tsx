import { useState, useEffect, type ReactNode } from "react";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { useRemote } from "./remote.tsx";
import { useWorkspace } from "./workspace.tsx";
import { ProviderMessage } from "./github.tsx";
import { AzureAccount } from "./azure-account.tsx";
import { inspectTarget, type Selection, type ReviewedTarget } from "./azure-target.ts";
import { appLimit, sqlLimit, subscriptions, type Subscription } from "../../packages/azure/preflight.ts";
import { type Target } from "../../packages/azure/inventory.ts";
import { recent } from "../../packages/azure/history.ts";
import { config } from "../config.ts";
import "./azure.css";

export function Region({ code }: { code: string }) {
  return <>{code === "westus2" ? "West US 2" : code === "eastus" ? "East US" : code}</>;
}
export function Detail({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <dt>{title}</dt>
      <dd>{children}</dd>
    </div>
  );
}
export function Resources({ target }: { target: Target }) {
  return (
    <dl className="release-details">
      <Detail title="Resource group">{target.group}</Detail>
      <Detail title="Test app">
        {target.app} · <Region code={target.region} />
      </Detail>
      <Detail title="SQL server">
        {target.server} · <Region code={target.sqlRegion} />
      </Detail>
      <Detail title="Database">board · Free offer</Detail>
      <Detail title="Identities">
        deploy-{target.app}
        <br />
        runtime-{target.app}
      </Detail>
    </dl>
  );
}
function CostGuide() {
  return (
    <aside className="stack small steps-info">
      <h3>What could cost money</h3>
      <p>
        <strong>App Service Builder</strong> is in preview. Check current terms and limits before deploying.
      </p>
      <p>
        <strong>Azure SQL free offer</strong> includes 100,000 vCore seconds, 32 GB of data and 32 GB of
        backup storage each month. The database pauses at its compute limit.
      </p>
      <p>
        Idle compute can pause after 15 minutes. Your first visit may take longer while the database wakes up.
      </p>
      <p>
        Network traffic, other Azure services and GitHub Actions can cost money. We won’t switch to paid SQL
        compute.
      </p>
    </aside>
  );
}
export function AzureStage({ back, next }: { back: () => void; next: (choice: ReviewedTarget) => void }) {
  const { base } = useWorkspace();
  const {
    azure,
    project: { saved, check },
    busy,
    connection,
    run,
    clear,
  } = useRemote();
  const [options, setOptions] = useState<Subscription[]>([]);
  const [selected, setSelected] = useState("");
  const [choice, setChoice] = useState<Selection>();
  const [network, setNetwork] = useState(false);
  const [cross, setCross] = useState(false);
  const [expired, setExpired] = useState(false);
  function reset() {
    setChoice(undefined);
    setNetwork(false);
    setCross(false);
    setExpired(false);
  }
  function load() {
    if (!azure) return;
    setSelected("");
    setOptions([]);
    reset();
    void run("subscriptions", async () => {
      const results = await subscriptions(azure.arm, azure.member);
      setOptions(results);
      if (results.length === 1) setSelected(results[0].id);
    });
  }
  useEffect(() => {
    if (azure) load();
    else {
      setSelected("");
      setOptions([]);
      reset();
    }
  }, [azure]);
  useEffect(() => {
    if (!choice) return;
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, choice.discovery.checkedAt + 300000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [choice]);
  const current = options.find((s) => s.id === selected);
  function inspect() {
    if (!saved || !check || !connection || !azure || !current) return;
    reset();
    void run("preflight", async () => {
      setChoice(await inspectTarget(connection, azure, base, saved, check, current.id, current.label));
    });
  }
  return (
    <div className="publish-layout">
      <div className="stack">
        <div className="source-confirmed line">
          <CheckCircle2 />
          <div>
            <strong>{config.simulation ? "Simulated checks passed" : "Checks passed"}</strong> ·{" "}
            {saved?.repo.owner.login}/{saved?.repo.name} · <code>{saved?.head.slice(0, 9)}</code>
            <p>You can keep this GitHub project and stop here.</p>
          </div>
        </div>
        {!config.simulation && !saved?.repo.operator && (
          <p className="warning">
            You can check Azure settings here. Live deployment requires an enrolled private organization
            repository with a separate environment reviewer. Keep this personal project on GitHub or download
            it.
          </p>
        )}
        <AzureAccount />
        {azure && (
          <div className="stack small">
            <div className="line">
              <label htmlFor="subscription">
                <strong>Azure subscription</strong>
              </label>
              <button className="link push" disabled={!!busy} onClick={load}>
                Refresh list
              </button>
            </div>
            <select
              id="subscription"
              value={selected}
              disabled={!!busy || !options.length}
              onChange={(e) => {
                clear();
                reset();
                setSelected(e.target.value);
              }}
            >
              <option value="">Select a test subscription</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} · {option.id.slice(-6)}
                </option>
              ))}
            </select>
            {current && <p className="caption">{current.id}</p>}
            <p>
              Check provider availability, free limits, regions, role assignments and the verified commit.
              This only reads configuration and checks the proposed server name.
            </p>
            <div className="line">
              <button
                className={choice && !expired ? "" : "primary"}
                disabled={!!busy || !connection || !current}
                onClick={inspect}
              >
                {choice ? "Check again" : "Check subscription"}
              </button>
            </div>
          </div>
        )}
        <ProviderMessage />
        {choice && azure && (
          <>
            <section className="panel stack small">
              <h3>
                <ShieldCheck />{" "}
                {recent(choice.ledger).current ? "Existing test environment" : "Proposed test environment"}
              </h3>
              <p>
                Builder apps {choice.discovery.appCount} of {appLimit} · Free databases{" "}
                {choice.discovery.databaseCount} of {sqlLimit} in use. Azure confirms eligibility at creation.
              </p>
              <Resources target={choice.discovery.target} />
              {!choice.policy ? (
                <p className="warning" role="status">
                  Deployment isn’t enabled for this combination of repository, account and subscription. Your
                  read-only check is complete. No resources were created.
                </p>
              ) : (
                <>
                  <p>
                    The test app requires your sign-in. The app identity can read four views and run one
                    procedure. SQL authentication is disabled.
                  </p>
                  <label className="check">
                    <input type="checkbox" checked={network} onChange={(e) => setNetwork(e.target.checked)} />
                    <span>
                      I accept the public SQL endpoint and the firewall rule allowing Azure services,
                      including other tenants, to reach the server. Database sign-in is still required.
                    </span>
                  </label>
                  {choice.discovery.crossRegion && (
                    <label className="check">
                      <input type="checkbox" checked={cross} onChange={(e) => setCross(e.target.checked)} />
                      <span>
                        I accept traffic between West US 2 and{" "}
                        <Region code={choice.discovery.target.sqlRegion} />, including possible latency and
                        data transfer charges.
                      </span>
                    </label>
                  )}
                </>
              )}
            </section>
            {expired && (
              <p role="status" className="warning">
                The five-minute check expired. Check again to review this plan.
              </p>
            )}
          </>
        )}
        <div className="line">
          <button disabled={!!busy} onClick={back}>
            Back to GitHub
          </button>
          {choice?.policy && azure && (
            <button
              className="primary push"
              disabled={!!busy || !network || (choice.discovery.crossRegion && !cross) || expired}
              onClick={() => next({ ...choice, allowAzureServices: network, allowCrossRegion: cross })}
            >
              Review deployment
            </button>
          )}
        </div>
      </div>
      <CostGuide />
    </div>
  );
}
