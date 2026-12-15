// Loopback-only preview of Jekyll's static output. Never serve source directories.
import { createServer } from "node:http";
import { statSync, createReadStream } from "node:fs";
import { extname, join } from "node:path";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".md": "text/plain",
  ".txt": "text/plain",
  ".woff2": "font/woff2",
};
const host = new URL(process.env.HUB_URL || "http://127.0.0.1:4175/");
if (host.hostname !== "127.0.0.1" || !host.port || !host.pathname.endsWith("/"))
  throw new Error("Local preview requires a loopback URL");
const root = join(process.env.HUB_REPOSITORY || "..", "_site");
if (!statSync(join(root, "templates", "index.html"), { throwIfNoEntry: false })?.isFile())
  throw new Error("Build the Hub with npm run build:site -- --workspace first");
createServer((req, res) => {
  const file = (req.url || "/").split("?")[0];
  if (
    req.headers.host !== host.host ||
    !file.startsWith(host.pathname) ||
    !["GET", "HEAD"].includes(req.method || "") ||
    !/^\/[a-zA-Z0-9./_-]*$/.test(file) ||
    file.includes("..") ||
    file.includes("//")
  ) {
    res.writeHead(400).end();
    return;
  }
  const path = join(root, file.slice(host.pathname.length), file.endsWith("/") ? "index.html" : "");
  if (!types[extname(path)] || !statSync(path, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": types[extname(path)],
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(path)
    .on("error", () => res.destroy())
    .pipe(res);
}).listen(Number(host.port), host.hostname, () => console.log("Hub on " + host.href));
