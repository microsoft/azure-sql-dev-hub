import assert from "node:assert/strict";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import type sql from "mssql";
import { expect, type Locator, type Route } from "@playwright/test";
import { apply, compile, getModel } from "../../packages/compiler/model.ts";
import { sha256, type Files } from "../../packages/contracts/index.ts";
import type { Published } from "../../packages/azure/plan.ts";
import { withDab } from "../../templates/task-board/react-dab/scripts/local-dab.ts";
import { build } from "../journey/runtime.ts";
import { temp } from "../temp.ts";
import type { Session } from "./jobs.ts";

function compareFiles(actual: Files, expected: Files) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  for (const name of Object.keys(expected))
    assert.ok(actual[name] === expected[name], "Unexpected bytes in " + name);
}

async function checkedUpload(session: Session, zip: Uint8Array, published: Published) {
  assert.equal(await sha256(zip), session.plan.archiveDigest);
  assert.equal(published.evidence.archiveDigest, session.plan.archiveDigest);
  const { base } = session;
  const model = apply(getModel(base), {
    op: "addField",
    field: { id: "reference", label: "Reference", kind: "shortText", card: true },
  });
  const expected = compile(base, model);
  compareFiles(session.revision.files, expected);
  const files = Object.fromEntries(
    Object.entries(unzipSync(zip)).map(([file, bytes]) => [file, strFromU8(bytes)]),
  );
  // Compare every path and byte to a fixed local fixture before extracting.
  compareFiles(
    files,
    Object.fromEntries(
      Object.entries(expected).filter(([name]) => name === "builder.yaml" || name.startsWith("dab/")),
    ),
  );
  return { files, business: model.businessName };
}

type Runtime = {
  dist: string;
  published: string;
  local: string;
  owner: Record<string, string>;
  afterWrite: () => Promise<void>;
};
// Serve only the exact approved UI. Send synthetic identity headers solely
// to the loopback DAB process, never to an address read from a receipt.
function routeApp({ dist, published, local, owner, afterWrite }: Runtime) {
  assert.match(local, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(published, /^https:\/\/board-[0-9a-f]{12}\.test\.builder\.invalid$/);
  const counts = { reads: 0, writes: 0, errors: 0 };
  const handle = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const h = await request.allHeaders();
    const reject = () => {
      counts.errors++;
      return route.abort();
    };
    if (url.origin !== published || h.cookie || h.authorization) return reject();
    if (url.pathname.startsWith("/api/")) {
      if (request.method() === "POST") {
        if (url.pathname !== "/api/task-commands" || h.origin !== published || h["x-board-command"] !== "1")
          return reject();
        counts.writes++;
      } else if (request.method() === "GET" && /^\/api\/(tasks|members|projects)$/.test(url.pathname))
        counts.reads++;
      else return reject();
      const response = await route.fetch({
        url: local + url.pathname + url.search,
        headers: {
          ...owner,
          accept: "application/json",
          ...(request.method() === "POST"
            ? { origin: local, "content-type": "application/json", "x-board-command": "1" }
            : {}),
        },
        maxRedirects: 0,
      });
      try {
        if (!response.ok()) return reject();
        if (request.method() === "POST") await afterWrite();
        return await route.fulfill({ response });
      } finally {
        await response.dispose();
      }
    }
    if (request.method() !== "GET") return reject();
    if (url.pathname === "/verify/") return route.fulfill({ path: join(dist, "verify", "index.html") });
    if (/^\/assets\/[A-Za-z0-9_.-]+\.(js|css)$/.test(url.pathname))
      return route.fulfill({ path: join(dist, url.pathname) });
    if (url.pathname === "/favicon.ico") return route.fulfill({ status: 404 });
    return reject();
  };
  return { handle, counts };
}

export async function exerciseUpload(
  session: Session,
  zip: Uint8Array,
  release: Published,
  link: Locator,
  login: sql.config,
  admin: sql.ConnectionPool,
) {
  const { files, business } = await checkedUpload(session, zip, release);
  const dir = temp();
  const observed: { total: number; marked: number }[] = [];
  const observe = async () => {
    const result = await admin
      .request()
      .query(
        "SELECT COUNT(*) AS total, COUNT(CASE WHEN title LIKE 'Verification %' THEN 1 END) AS marked FROM board.dbo.Tasks",
      );
    observed.push(result.recordset[0]);
  };
  try {
    const { dist, output } = build(dir.root, files, release.receipt.sha);
    await withDab(login, output, async (local, headers) => {
      const context = link.page().context();
      const published = release.evidence.origin;
      const identity = headers(...([session.plan.owner, session.plan.tenant] as Parameters<typeof headers>));
      const { handle, counts } = routeApp({ dist, local, published, owner: identity, afterWrite: observe });
      const address = published + "/**";
      await context.route(address, handle);
      try {
        await observe();
        assert.deepEqual(observed, [{ total: 30, marked: 0 }]);
        const popup = context.waitForEvent("page");
        await link.click();
        const page = await popup;
        await expect(page).toHaveURL(published + "/verify/");
        await expect(page.getByText(business, { exact: true })).toBeVisible();
        await expect(page.locator(".eyebrow code")).toHaveText(session.revision.head);
        assert.equal(counts.writes + counts.reads, 0);
        await page.getByRole("button", { name: "Run the check" }).click();
        await expect(page.getByText(/Confirmed in the app/)).toBeVisible({ timeout: 20000 });
        await expect(page.getByText("Passed", { exact: true })).toHaveCount(4);
        assert.equal(counts.writes, 2);
        assert.ok(counts.reads >= 3);
        assert.deepEqual(observed, [
          { total: 30, marked: 0 },
          { total: 31, marked: 1 },
          { total: 30, marked: 0 },
        ]);
        assert.equal(counts.errors, 0);
        await page.close();
      } finally {
        await context.unroute(address, handle);
      }
    });
  } finally {
    dir.dispose();
  }
}
