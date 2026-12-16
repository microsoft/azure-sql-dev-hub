import { Component, type MutableRefObject } from "react";
import { note } from "./diagnostics.ts";

import type { ReadSelection } from "./source-input.ts";
export type Cursor = MutableRefObject<ReadSelection | undefined>;
type State = { engine?: typeof import("./Monaco.tsx").default; broken?: boolean };

// Keep loading and editor lifecycle errors inside this branch. The draft,
// navigation, download and text editor all live above it.
export class FullEditor extends Component<{ cursor: Cursor; fallback: (failed: boolean) => void }, State> {
  state: State = {};
  private started = 0;
  private closed = false;
  private ready = false;
  private timer = 0;
  componentDidMount() {
    this.started = performance.now();
    this.timer = window.setTimeout(() => this.fail("timeout"), 15000);
    import("./Monaco.tsx").then(
      ({ default: engine }) => {
        if (this.closed) return;
        if (!engine) this.fail("unavailable");
        else this.setState({ engine });
      },
      () => this.fail("unavailable"),
    );
  }
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidCatch() {
    this.fail("runtime");
  }
  componentWillUnmount() {
    if (!this.ready && !this.closed) note("editorLoad", "cancel", "none", performance.now() - this.started);
    this.closed = true;
    window.clearTimeout(this.timer);
  }
  private fail(cause: "timeout" | "unavailable" | "runtime" | "worker") {
    if (this.closed) return;
    this.closed = true;
    window.clearTimeout(this.timer);
    if (cause === "worker") note("editorWorker", "fail", "unavailable");
    else note("editorLoad", "fail", cause, performance.now() - this.started);
    this.props.fallback(true);
  }
  private onWorkerFailure = () => this.fail("worker");
  private onReady = () => {
    if (this.closed || this.ready) return;
    this.ready = true;
    window.clearTimeout(this.timer);
    note("editorLoad", "pass", "none", performance.now() - this.started);
  };
  render() {
    const Engine = this.state.engine;
    if (this.state.broken) return null;
    return Engine ? (
      <Engine cursor={this.props.cursor} onReady={this.onReady} onWorkerFailure={this.onWorkerFailure} />
    ) : (
      <p role="status" className="pad">
        Loading the editor…
      </p>
    );
  }
}
