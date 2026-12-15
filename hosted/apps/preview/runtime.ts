// Pinned, locally bundled vendor code. The sandbox has no package loader.
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import * as jsx from "react/jsx-runtime";
Object.defineProperty(window, "boardRuntime", { value: { React, ReactDOM, jsx } });
