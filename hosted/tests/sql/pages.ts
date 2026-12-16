import assert from "node:assert/strict";
import type { Browser, Page } from "@playwright/test";
import { join } from "node:path";

// Restrict static assets and synthetic sign-in to one disposable DAB instance.
export interface Probe {
  engine: string;
  board: Page;
  verify: Page;
  reads: number;
  writes: number;
  errors: number;
}

export async function pages(
  browser: Browser,
  dist: string,
  origin: string,
  principal: Record<string, string>,
) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const engine = browser.browserType().name();
  const context = await browser.newContext({ serviceWorkers: "block" });
  context.setDefaultTimeout(25000);
  const board = await context.newPage();
  const verify = await context.newPage();
  const probe: Probe = { engine, board, verify, reads: 0, writes: 0, errors: 0 };
  for (const page of [board, verify]) page.on("pageerror", () => probe.errors++);
  await context.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    const reject = () => {
      probe.errors++;
      return route.abort();
    };
    if (url.origin !== origin) return reject();
    if (url.pathname.startsWith("/api/")) {
      const h = await req.allHeaders();
      if (req.method() === "POST") {
        if (h.origin !== origin || h["x-board-command"] !== "1") return reject();
        probe.writes++;
      } else if (req.method() === "GET") probe.reads++;
      else return reject();
      // Disable redirects on this exact loopback proxy. Never attach the test
      // principal to an external request or an arbitrary relative link.
      const response = await route.fetch({ headers: { ...h, ...principal }, maxRedirects: 0 });
      try {
        if (response.status() >= 300 && response.status() < 400) return reject();
        return await route.fulfill({ response });
      } finally {
        await response.dispose();
      }
    }
    if (req.method() !== "GET") return reject();
    if (url.pathname === "/" || url.pathname === "/verify/")
      return route.fulfill({ path: join(dist, url.pathname, "index.html") });
    if (/^\/assets\/[A-Za-z0-9_.-]+\.(js|css)$/.test(url.pathname))
      return route.fulfill({ path: join(dist, url.pathname) });
    return route.fulfill({ status: 404 });
  });
  return probe;
}
