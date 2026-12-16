import { createRoot } from "react-dom/client";
import { TeamBoard } from "./screens/Board.tsx";
import { Verify } from "./screens/Verify.tsx";
import { model } from "./generated/model.ts";
import { fixture, sample } from "./data/fixture.ts";
import { deployed } from "./data/runtime.ts";
import { diagnostics } from "./data/diagnostics.ts";
import { AppDiagnostics } from "./AppDiagnostics.tsx";
import { useSample, localSql } from "./env.ts";
import "./theme.css";

declare global {
  interface Window {
    boardSample?: ReturnType<typeof sample>;
    unmountBoard?: () => void;
  }
}
document.documentElement.dataset.theme = model.theme;
document.title = model.businessName + " | Team task board";
const session = useSample ? undefined : diagnostics(deployed());
const client =
  session?.client ??
  fixture((window.boardSample ??= sample()), (id) =>
    window.dispatchEvent(new CustomEvent("board:changed", { detail: id })),
  );
const root = createRoot(document.getElementById("root")!);
const verify = location.pathname.replace(/\/$/, "") === "/verify";
root.render(
  <>
    {localSql && (
      <aside className="sql-development">
        Local SQL Server · Simulated owner · Data is removed when you stop the session
      </aside>
    )}
    {verify ? <Verify client={client} /> : <TeamBoard client={client} />}
    {session && <AppDiagnostics session={session} verify={verify} />}
  </>,
);
window.unmountBoard = () => root.unmount();
