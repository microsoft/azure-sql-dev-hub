// Pinned, locally bundled vendor code. The sandbox has no package loader.
import * as React from "react";
import { observe } from "../../packages/preview-data/activity.ts";
import * as ReactDOM from "react-dom/client";
import * as jsx from "react/jsx-runtime";
function withActivity(client: Parameters<typeof observe>[0]) {
  return observe(client, (detail) => window.dispatchEvent(new CustomEvent("board:request", { detail })));
}
Object.defineProperty(window, "boardRuntime", { value: { React, ReactDOM, jsx, withActivity } });
