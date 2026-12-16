// Opt-in wall-clock rehearsal. This creates ONLY a disposable SQL Server
// with the test login, loopback DAB process and synthetic browser identities.
import assert from "node:assert/strict";
import { chromium, firefox, webkit, type Browser, type Page } from "@playwright/test";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { template } from "../../scripts/starter.ts";
import { owner, withLocalSql } from "../../templates/task-board/react-dab/scripts/local-sql.ts";
import { migrate, migrationFiles } from "../../templates/task-board/react-dab/scripts/migrate.ts";
import { withDab } from "../../templates/task-board/react-dab/scripts/local-dab.ts";

const mode = process.argv[2];
const delayedRead = process.argv[3] === "--delay-read";
if (process.argv.length !== (delayedRead ? 4 : 3) || !["--quick", "--30-minutes"].includes(mode)) {
  throw Error("Choose --quick or --30-minutes, optionally followed by --delay-read.");
}
const hold = mode === "--quick" ? 5000 : 30 * 60000;
const dist = join(template, "dab/ui/dist");
const elapsed = (start: number) => Math.round(performance.now() - start);
const counters = `CREATE EVENT SESSION board_idle ON SERVER
 ADD EVENT sqlserver.rpc_starting(WHERE ([sqlserver].[server_principal_name]=N'board_runtime')),
 ADD EVENT sqlserver.sql_batch_starting(WHERE ([sqlserver].[server_principal_name]=N'board_runtime')),
 ADD EVENT sqlserver.login(WHERE ([sqlserver].[server_principal_name]=N'board_runtime'))
 ADD TARGET package0.event_counter;
 ALTER EVENT SESSION board_idle ON SERVER STATE=START;`;

interface Probe {
  engine: string;
  board: Page;
  verify: Page;
  reads: number;
  writes: number;
  errors: number;
}

async function open(browser: Browser, engine: string, origin: string, principal: Record<string, string>) {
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
  await verify.goto(origin + "/verify/");
  await verify.getByRole("button", { name: "Run the check" }).waitFor();
  assert.equal(probe.reads + probe.writes, 0);
  await board.goto(origin + "/");
  await board.getByText("Idle check", { exact: true }).waitFor();
  assert.ok(probe.reads > 0);
  assert.equal(probe.writes, 0);
  return probe;
}

async function verify(probe: Probe) {
  const begin = performance.now();
  await probe.verify.getByRole("button", { name: "Run the check" }).click();
  await probe.verify.getByText(/Confirmed in the app/).waitFor();
  assert.equal(await probe.verify.getByText("Passed", { exact: true }).count(), 4);
  assert.equal(probe.writes, 2);
  assert.equal(probe.errors, 0);
  console.log(
    JSON.stringify({
      engine: probe.engine,
      readWriteCheckMs: elapsed(begin),
      writes: probe.writes,
    }),
  );
}

async function main() {
  await withLocalSql(async (db, login) => {
    const base = migrationFiles(template);
    await migrate(db, owner, base);
    await db.request().batch(base["db/grants.sql"]);
    await db.request().query("UPDATE dbo.Tasks SET title=N'Idle check' WHERE id=1");
    await db.request().batch(counters);
    async function baseline() {
      const result = await db.request().query(`
      SELECT t.target_data AS counts, s.dropped_event_count AS lost,
      (SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE login_name=N'board_runtime') AS sessions
      FROM sys.dm_xe_sessions s JOIN sys.dm_xe_session_targets t ON t.event_session_address=s.address
      WHERE s.name=N'board_idle' AND t.target_name=N'event_counter'`);
      assert.equal(result.recordset.length, 1);
      const { counts, lost, sessions } = result.recordset[0];
      assert.equal(Number(lost), 0);
      assert.ok(typeof counts === "string" && counts.includes('<CounterTarget truncated="0">'));
      const entries = [
        ...counts.matchAll(/<Event name="(rpc_starting|sql_batch_starting|login)" count="(\d+)"/g),
      ];
      const observed = entries.reduce((n, row) => n + Number(row[2]), 0);
      return { observed, sessions: Number(sessions) };
    }
    await withDab(login, join(template, ".artifacts/dab"), async (origin, headers) => {
      assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      const browsers: Browser[] = [];
      try {
        const probes: Probe[] = [];
        const begin = await baseline();
        for (const engine of [chromium, firefox, webkit]) {
          const browser = await engine.launch();
          browsers.push(browser);
          probes.push(await open(browser, engine.name(), origin, headers()));
        }
        const calls = () => probes.reduce((n, p) => n + p.reads + p.writes, 0);
        const api = calls();
        const before = await baseline();
        assert.ok(before.observed > begin.observed, "The counters must see actual app traffic");
        console.log(
          JSON.stringify({
            local: true,
            delayedRead,
            holdMs: hold,
            browsers: probes.length,
            activeSessions: before.sessions,
            initialCalls: api,
          }),
        );
        const start = performance.now();
        // Deliberately issue no probes, keepalives, SQL samples or timer
        // advances while both the board and verification page are idle.
        while (performance.now() - start < hold) await delay(Math.ceil(hold - (performance.now() - start)));
        const idleMs = elapsed(start);
        const after = await baseline();
        console.log(
          JSON.stringify({
            idleMs,
            apiCalls: calls() - api,
            sqlEvents: after.observed - before.observed,
            sessions: after.sessions,
          }),
        );
        assert.equal(calls(), api, "Idle browser traffic");
        assert.equal(after.observed, before.observed, "Idle runtime SQL activity");
        if (mode === "--30-minutes")
          assert.equal(after.sessions, 0, "An idle runtime connection stayed open");
        // Hold the first read only in this disposable database. A real
        // database pause, app cold start and token refresh require Azure.
        const requests = probes.map((probe) => ({ probe, reads: probe.reads, start: 0, wakeMs: 0 }));
        const lock = delayedRead ? db.transaction() : undefined;
        await lock?.begin();
        try {
          if (lock)
            await lock.request().query("SELECT COUNT(*) AS n FROM dbo.Projects WITH (TABLOCKX, HOLDLOCK)");
          await Promise.all(
            requests.map(async (req) => {
              const { probe } = req;
              req.start = performance.now();
              await probe.board.getByRole("button", { name: "Refresh board" }).click();
              if (!delayedRead) return;
              await probe.board
                .getByText("Waking the database…", { exact: true })
                .waitFor({ timeout: 10000 });
              req.wakeMs = elapsed(req.start);
              assert.ok(probe.reads > req.reads);
              assert.equal(probe.writes, 0);
            }),
          );
          if (lock) {
            const waiting = await db.request().query(`
            SELECT COUNT(*) AS n FROM sys.dm_exec_requests r
            INNER JOIN sys.dm_exec_sessions s ON r.session_id = s.session_id
            WHERE s.login_name=N'board_runtime' AND r.wait_type LIKE N'LCK[_]%'
          `);
            assert.ok(Number(waiting.recordset[0].n) > 0, "No blocked runtime SQL read observed");
          }
        } finally {
          await lock?.rollback();
        }
        await Promise.all(
          requests.map(async ({ probe, reads, start, wakeMs }) => {
            await probe.board.getByText("Board refreshed.", { exact: true }).waitFor({ timeout: 90000 });
            const reloadMs = elapsed(start);
            assert.ok(reloadMs <= 90000);
            assert.equal(probe.reads - reads, 3, "One refresh reads each endpoint once");
            assert.equal(probe.writes, 0);
            console.log(
              JSON.stringify({
                engine: probe.engine,
                delayedRead,
                ...(delayedRead ? { wakeMs } : {}),
                reloadMs,
              }),
            );
          }),
        );
        for (const probe of probes) await verify(probe);
        assert.ok((await baseline()).observed > after.observed, "SQL must run after the idle interval");
        assert.equal((await db.request().query("SELECT COUNT(*) n FROM dbo.Tasks")).recordset[0].n, 30);
      } finally {
        await Promise.all(browsers.map((b) => b.close()));
      }
    });
  });
}

await main();
