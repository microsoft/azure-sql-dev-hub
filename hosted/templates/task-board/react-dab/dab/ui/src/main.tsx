import { createRoot } from "react-dom/client";
import { TeamBoard } from "./screens/Board.tsx";
import { Verify } from "./screens/Verify.tsx";
import { model } from "./generated/model.ts";
import { fixture, sample } from "./data/fixture.ts";
import { deployed } from "./data/runtime.ts";
import { useSample } from "./env.ts";
import "./theme.css";

declare global {
  interface Window {
    boardSample?: ReturnType<typeof sample>;
    unmountBoard?: () => void;
  }
}
document.documentElement.dataset.theme = model.theme;
document.title = model.businessName + " | Team task board";
const client = useSample
  ? fixture((window.boardSample ??= sample()), (id) =>
      window.dispatchEvent(new CustomEvent("board:changed", { detail: id })),
    )
  : deployed();
const root = createRoot(document.getElementById("root")!);
const verify = location.pathname.replace(/\/$/, "") === "/verify";
root.render(verify ? <Verify client={client} /> : <TeamBoard client={client} />);
window.unmountBoard = () => root.unmount();
