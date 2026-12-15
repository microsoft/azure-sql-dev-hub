import { useEffect, useState } from "react";
import { Cloud } from "lucide-react";
import { config } from "../config.ts";
import { useRemote } from "./remote.tsx";
import { useWorkspace } from "./workspace.tsx";
import { type Acquire, azureEnabled, prepareAzure } from "./azure-session.ts";

export function AzureAccount() {
  const { draft } = useWorkspace();
  const { busy, ready, azure, run, connectAzure, disconnectAzure } = useRemote();
  const [prepared, setPrepared] = useState<Acquire>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!azureEnabled || azure) return;
    let current = true;
    setPrepared(undefined);
    setFailed(false);
    void prepareAzure(draft.id).then(
      (acquire) => {
        if (current) setPrepared(() => acquire);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [draft.id, azure]);
  if (!azureEnabled || failed)
    return (
      <section className="panel stack small">
        <h3>Azure sign-in is unavailable on this host</h3>
        <p>
          Your project remains on GitHub. Contact the site owner to check the Microsoft Entra registration.
        </p>
      </section>
    );
  if (azure)
    return (
      <section className="panel stack small">
        <div className="line">
          <Cloud />
          <h3>{config.simulation ? "Demo Azure account" : "Microsoft Entra member"}</h3>
          <button disabled={!!busy} className="push" onClick={() => disconnectAzure()}>
            Disconnect Azure
          </button>
        </div>
        <p className="caption">
          Directory <bdi>{azure.member.tenant}</bdi>
          <br />
          Owner <bdi>{azure.member.owner}</bdi>
        </p>
      </section>
    );
  return (
    <section className="panel stack small">
      <h3>{config.simulation ? "Try Azure on this device" : "Connect your Azure account"}</h3>
      <p>
        {config.simulation
          ? "Rehearse the steps with three sample Azure subscriptions. Choose a subscription before checking it."
          : "Use a work or school member account in this directory. This tab can manage Azure resources as you for up to 30 minutes. Checking the subscription does not create resources."}
      </p>
      {!config.simulation && (
        <p className="caption">
          Directory <bdi>{config.azureTenant}</bdi>
        </p>
      )}
      <button
        className="primary"
        disabled={!ready || !!busy || !prepared}
        onClick={() => prepared && void run("azureAuth", (_, signal) => connectAzure(prepared, signal))}
      >
        {config.simulation ? "Connect demo Azure" : "Connect Azure"}
      </button>
    </section>
  );
}
