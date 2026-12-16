import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { settings, headers } from "./hosting.ts";

const config = settings("");
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".zip": "application/zip",
};
for (const app of ["web", "preview"]) {
  const preview = app === "preview";
  const host = new URL(preview ? config.preview : config.workspace);
  if (host.hostname !== "127.0.0.1" || !host.port) throw new Error("Development server is loopback only");
  const policy = headers(config, preview);
  const server = createServer(async (req, res) => {
    for (const [key, value] of Object.entries(policy)) res.setHeader(key, value);
    if (req.headers.host !== host.host) {
      res.writeHead(403);
      res.end();
      return;
    }
    const file = (req.url || "/").split("?")[0];
    if (
      !["GET", "HEAD"].includes(req.method || "") ||
      !/^\/[a-zA-Z0-9./_-]*$/.test(file) ||
      file.includes("..") ||
      file.includes("//")
    ) {
      res.writeHead(400);
      res.end();
      return;
    }
    if (file.endsWith(".zip") && (preview || !/^\/task-board-[a-f0-9]{64}\.zip$/.test(file))) {
      res.writeHead(404);
      res.end();
      return;
    }
    const path = join("dist", app, file === "/" ? "index.html" : file);
    if (!statSync(path, { throwIfNoEntry: false })?.isFile() || !types[extname(path)]) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": types[extname(path)] });
    res.end(readFileSync(path));
  });
  server.listen(Number(host.port), host.hostname, () => console.log(app + " on " + host.origin));
}
