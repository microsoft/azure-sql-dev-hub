import type { Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { resolve, extname, sep } from "node:path";

const types: Record<string, string> = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
  ".css": "text/css",
  ".txt": "text/plain",
  ".zip": "application/zip",
};

// Exercise the shipped headers and exact files, with no HTTP or provider fallback.
export async function staticSite(
  route: Route,
  root: string,
  web: string,
  preview: string,
  reject: (why: string) => Promise<void>,
  pauseAgent = false,
) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.protocol === "blob:" && url.pathname.startsWith("null/")) return route.continue();
  if (request.method() !== "GET" || ![web, preview].includes(url.origin))
    return reject("unexpected destination or method");
  const app = url.origin === web ? "web" : "preview";
  const directory = resolve(root, app);
  const path = resolve(directory, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
  if (!path.startsWith(directory + sep) || !types[extname(path)] || !existsSync(path))
    return reject("unexpected asset");
  const headers = JSON.parse(
    readFileSync(resolve(directory, "staticwebapp.config.json"), "utf8"),
  ).globalHeaders;
  let body = readFileSync(path);
  if (pauseAgent && app === "web" && url.pathname === "/controls.json") {
    const current = JSON.parse(body.toString("utf8"));
    current.paused = Array.from(new Set([...current.paused, "agent"]));
    body = Buffer.from(JSON.stringify(current));
  }
  return route.fulfill({ contentType: types[extname(path)], headers, body });
}
