// Development only. A fixed API surface connects to the disposable DAB
// process on loopback. No forwarding of browser identity, cookies or URLs.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";

export function developmentOrigin(port: number, env: NodeJS.ProcessEnv = process.env) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid port");
  if (env.CODESPACES !== "true") return "http://127.0.0.1:" + port;
  const name = env.CODESPACE_NAME;
  if (
    !name ||
    !/^[a-z0-9][a-z0-9-]{1,55}$/.test(name) ||
    env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN !== "app.github.dev"
  )
    throw Error("Unsupported forwarded origin");
  return "https://" + name + "-" + port + ".app.github.dev";
}

// Approve a browser from the developer terminal. The displayed short code
// is only a lookup key. The browser keeps a random HttpOnly session cookie.
export function pairing(now = Date.now) {
  let allowed: string | undefined;
  const pending = new Map<string, { key: string; expires: number }>();
  function expire() {
    for (const [code, value] of pending) if (value.expires <= now()) pending.delete(code);
  }
  return {
    begin(key?: string) {
      expire();
      if (key) for (const [code, item] of pending) if (item.key === key) return { code, key };
      if (pending.size >= 32) return;
      const code = randomBytes(5).toString("hex").toUpperCase();
      const next = randomBytes(32).toString("base64url");
      pending.set(code, { key: next, expires: now() + 5 * 60 * 1000 });
      return { code, key: next };
    },
    confirm(value: string) {
      expire();
      const choice = pending.get(value.trim().toUpperCase());
      if (!choice) return false;
      allowed = choice.key;
      pending.clear();
      return true;
    },
    accepts(key?: string) {
      return !!key && allowed === key;
    },
  };
}

function response(res: ServerResponse, status: number, content = "", type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type });
  res.end(content);
}

function pairPage(
  res: ServerResponse,
  pair: ReturnType<typeof pairing>,
  key: string | undefined,
  secure: boolean,
) {
  const attempt = pair.begin(key);
  if (!attempt) return response(res, 429, "Wait a few minutes before pairing another browser.");
  res.setHeader(
    "Set-Cookie",
    "board_dev=" + attempt.key + "; HttpOnly; SameSite=Strict; Path=/" + (secure ? "; Secure" : ""),
  );
  return response(
    res,
    200,
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect to your development database</title>
<style>body{font:16px/1.5 system-ui;background:#f7f8fa;color:#16181d}main{max-width:30rem;margin:8vh auto;padding:1.5rem;background:white;border:1px solid #ccd3df;border-radius:.75rem}h1{font-size:1.45rem;line-height:1.25}code{display:block;font-size:1.55rem;letter-spacing:.12em;background:#edf4fa;padding:1rem;text-align:center}a{display:inline-block;background:#0f6cbd;color:white;padding:.6rem 1rem;border-radius:.3rem;text-decoration:none}</style></head>
<body><main><strong>Task board · Local SQL Server</strong>
<h1>Connect this browser</h1><p>Enter this code in the terminal running the board, then press Enter. The code expires in five minutes.</p>
<code>${attempt.code}</code><p>Keep the port private. This session uses a simulated owner. Stopping the session deletes the database.</p>
<a href="">Continue</a></main></body></html>`,
    "text/html; charset=utf-8",
  );
}

async function payload(req: IncomingMessage) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 16384) {
      req.resume();
      return;
    }
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

export async function developmentServer(options: {
  dab: string;
  principal: Record<string, string>;
  directory: string;
  port: number;
  env?: NodeJS.ProcessEnv;
}) {
  const { dab, principal } = options;
  if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(dab) || new URL(dab).origin !== dab)
    throw Error("Expected the local DAB process");
  const dir = await realpath(options.directory);
  const pair = pairing();
  let origin = "";
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = req.url || "";
    const authority = new URL(origin);
    const port = authority.protocol === "http:" ? authority.port : String(options.port);
    const local = ["127.0.0.1:" + port, "localhost:" + port];
    const host = req.headers.host || "";
    const remote = authority.protocol === "https:";
    if (host !== authority.host && !(remote && local.includes(host))) return response(res, 403);
    if (req.headers.origin && req.headers.origin !== origin) return response(res, 403);
    const page = ["/", "/verify", "/verify/"].includes(url);
    const key = req.headers.cookie?.match(/(?:^|; *)board_dev=([a-zA-Z0-9_-]{43})(?:;|$)/)?.[1];
    if (!pair.accepts(key)) {
      if (page && req.method === "GET") return pairPage(res, pair, key, remote);
      return response(res, 401);
    }
    if (req.method === "GET" && (page || /^\/assets\/[a-zA-Z0-9_-]+\.(?:css|js)$/.test(url))) {
      const path = join(dir, page ? "index.html" : url.slice(1));
      if ((await realpath(path)) !== path) return response(res, 404);
      const bytes = await readFile(path);
      res.writeHead(200, {
        "Content-Type": page
          ? "text/html; charset=utf-8"
          : url.endsWith(".css")
            ? "text/css"
            : "text/javascript",
      });
      res.end(bytes);
      return;
    }

    const get =
      req.method === "GET" && /^\/api\/(?:projects|members|tasks)(?:\?[^#\\\s]{1,4096})?$/.test(url);
    const post = req.method === "POST" && url === "/api/task-commands";
    if (!get && !post) return response(res, 404);
    if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")
      return response(res, 403);
    if (
      post &&
      (req.headers.origin !== origin ||
        req.headers["x-board-command"] !== "1" ||
        req.headers["content-type"]?.split(";")[0].trim() !== "application/json")
    )
      return response(res, 403);
    const body = post ? await payload(req) : undefined;
    if (post && !body?.length) return response(res, 413);
    const upstream = await fetch(dab + url, {
      method: req.method,
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      body: body ? new Uint8Array(body) : undefined,
      headers: {
        ...principal,
        ...(post ? { Origin: dab, "Content-Type": "application/json", "X-Board-Command": "1" } : {}),
      },
    });
    // Do not expose internal error text, cookies, process info or redirect targets.
    if (!upstream.ok) {
      void upstream.body?.cancel().catch(() => {});
      return response(res, upstream.status);
    }
    const data = await upstream.text();
    if (data.length > 1024 * 1024) return response(res, 502);
    return response(res, 200, data, "application/json");
  }
  const server = createServer({ requestTimeout: 10000, headersTimeout: 8000 }, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    void handle(req, res).catch(() => {
      if (!res.headersSent) response(res, 502);
      else res.destroy();
    });
  });
  server.listen(options.port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  try {
    if (!address || typeof address === "string") throw Error("Local server unavailable");
    origin = developmentOrigin(address.port, options.env);
  } catch (e) {
    server.close();
    throw e;
  }
  return {
    origin,
    pair: pair.confirm,
    close: async () => {
      const done = once(server, "close");
      server.close();
      server.closeAllConnections();
      await done;
    },
  };
}
