/** The process, booted.
 *
 *  `make check-api` loads every other module in this package to prove Node can run it — and skips
 *  this one by name, because importing `main.ts` starts the service. So the one file that IS the
 *  service was checked by nothing: not the typecheck, which accepts syntax Node refuses; not
 *  `check-loads`, which skips it; not the suite, which never mentions it. Two classes once reached
 *  main unable to load at all, which is the whole reason `check-loads` exists.
 *
 *  Booting it is the only honest check, so that is what this does: spawn it with a setting it must
 *  refuse, and read what it says. That proves three things at once — the file and everything it
 *  imports load under Node, a fatal misconfiguration is fatal rather than a service running on a
 *  default, and the message names what to fix. CLAUDE.md calls a boot failure "fatal on purpose":
 *  launchd keeps trying, so the log is the only thing that tells the owner why.
 *
 *  Each case must die BEFORE anything is served. The order in `main.ts` is the port (it is the lock
 *  between two backends, ADR 0021), then settings, then the database, then the vendors, and only
 *  then is the app attached — so a taken port touches nothing, a refused setting never opens a
 *  file, and a refused Provider opens only the throwaway database named here. The environment is
 *  built from nothing rather than inherited: no bot flag and no Telegram token, so a boot cannot
 *  become a second `getUpdates` consumer or send the owner a message (CLAUDE.md), and `PORT=0`
 *  by default, so the port each case takes first is never the live one.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { type Server, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, describe, expect, it } from "vitest";

import { startFakeGateway, type FakeGateway } from "optionality/vendors/ibkr/fake";

import { createSingleMonitor } from "./create-monitor.ts";
import { createDatabase, openDatabase } from "./db/open.ts";
import { insertCombo, insertMonitor } from "../testing/sweep.ts";

const MAIN = join(import.meta.dirname, "main.ts");

/** A port some other process already holds, as a second backend would find it. */
const occupied: Server[] = [];
afterAll(() => { for (const s of occupied) s.close(); });
function occupy(): Promise<number> {
  return new Promise((resolve) => {
    const other = createServer();
    occupied.push(other);
    other.listen(0, "127.0.0.1", () => {
      const address = other.address();
      resolve(typeof address === "object" && address ? address.port : 0);
    });
  });
}

/** Boot it, and give back what it said and how it died. */
function boot(env: Record<string, string>): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [MAIN], {
      stdio: ["ignore", "ignore", "pipe"],
      env: { PATH: process.env.PATH ?? "", PORT: "0", ...env },
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    // it must exit on its own; killing it would make a hung boot look like a refusal
    const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code, stderr }); });
  });
}

describe("booting the service", () => {
  it("refuses a knob it cannot read, and says which one", async () => {
    // the failure this is really for: a renamed or mistyped variable silently reverting a setting
    // the owner has made (env.ts). It dies before the database is opened.
    const { code, stderr } = await boot({ MONITOR_INTERVAL_SECONDS: "every minute" });
    expect(code, "a service that cannot read its settings must not start").not.toBe(0);
    expect(stderr).toMatch(/MONITOR_INTERVAL_SECONDS/);
  }, 30_000);

  it("takes the port before it touches anything, and stops if another backend holds it", async () => {
    // the port is the lock between the two backends (ADR 0021): a second process must die having
    // opened nothing. The database is the witness, because `openDatabase` creates a missing file:
    // if this boot got as far as the database, the file below would exist afterwards.
    const port = await occupy();
    const db = join(mkdtempSync(join(tmpdir(), "boot-")), "never-opened.db");
    const { code, stderr } = await boot({
      PORT: String(port), OPTIONALITY_DB_PATH: db, MOOMOO_WS_PORT: "1",
    });
    expect(code).not.toBe(0);
    expect(stderr).toMatch(new RegExp(`port ${port} on 127\\.0\\.0\\.1 is taken`));
    expect(existsSync(db), "a refused boot must not have opened the database").toBe(false);
  }, 30_000);

  it("refuses a Provider no vendor carries, naming the ones that exist", async () => {
    // past the settings and the migrations, into `openVendors` — so this also proves the database
    // and vendor layers load. The file is STAMPED rather than left empty, because that is what a
    // real one is: `openDatabase` opens an existing database and `main.ts` migrates it, so an
    // empty file fails on migration 0001 with `no such table: positions` instead of reaching the
    // Provider. (Loud and fatal, as CLAUDE.md intends — but it is not what this case is about.)
    const db = join(mkdtempSync(join(tmpdir(), "boot-")), "optionality-ts.db");
    createDatabase(db).close();
    const { code, stderr } = await boot({ OPTIONALITY_PROVIDER: "nope", OPTIONALITY_DB_PATH: db });
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/unknown provider 'nope'/);
    expect(stderr, "the message must offer the names that do exist").toMatch(/moomoo/);
  }, 30_000);
});

/** Boot it and leave it running, with what it has said so far on both streams. The caller stops it. */
function begin(env: Record<string, string>): { child: ChildProcess; log: () => string } {
  const child = spawn(process.execPath, [MAIN], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH ?? "", PORT: "0", ...env },
  });
  let log = "";
  for (const stream of [child.stdout!, child.stderr!]) stream.on("data", (chunk: Buffer) => { log += String(chunk); });
  return { child, log: () => log };
}

/** Boot it to SERVE, and give back the port it took once it says it is up. The caller stops it. */
function serve(env: Record<string, string>): Promise<{ child: ChildProcess; port: number; log: () => string }> {
  return new Promise((resolve, reject) => {
    const { child, log } = begin(env);
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`never came up:\n${log()}`)); }, 20_000);
    child.stdout!.on("data", () => {
      const up = /optionality backend on 127\.0\.0\.1:(\d+)/.exec(log());
      if (up) { clearTimeout(timer); resolve({ child, port: Number(up[1]), log }); }
    });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`exited ${code}:\n${log()}`)); });
  });
}

describe("IB Gateway as the Provider", () => {
  // The descriptor handed the client's own instance on as the Provider, and `main.ts` hands its
  // `fetchQuotes` on DETACHED — to the sweeper, the bot and every route — so every call failed
  // with "this.close is not a function" from inside the client. Only a boot shows it: the
  // harness's Providers are closures, which have no `this` to lose.
  let gateway: FakeGateway;
  let child: ChildProcess | undefined;
  afterAll(async () => {
    child?.kill("SIGTERM");
    await gateway?.close();
  });

  it("sweeps and answers /quotes through the gateway", async () => {
    // the recorded option, moved to 2099 so that no real date ever expires the rule under test:
    // the boot reads the real clock
    const first = await startFakeGateway(0);
    const recorded = first.conversation;
    await first.close();
    const moved = JSON.parse(JSON.stringify(recorded)
      .replaceAll("20261218", "20991218").replaceAll("261218", "991218"));
    gateway = await startFakeGateway(0, { conversation: moved });
    const code = "US.SPXW991218C8100000";

    const path = join(mkdtempSync(join(tmpdir(), "boot-")), "optionality-ts.db");
    const db = createDatabase(path);
    await createSingleMonitor({
      db, now: () => new Date(),
      fetchQuotes: async (codes) => ({ records: codes.map((c) => ({ code: c })), unknown: [] }),
    }, { strike_date: "2099-12-18", option_type: "CALL", strike: 8100, threshold: 0.3 });
    db.close();

    const up = await serve({
      OPTIONALITY_DB_PATH: path, OPTIONALITY_PROVIDER: "ibkr",
      IBKR_HOST: "127.0.0.1", IBKR_PORT: String(gateway.port), IBKR_CLIENT_ID: "31499",
    });
    child = up.child;
    const base = `http://127.0.0.1:${up.port}`;

    // the first sweep runs at boot; wait for it to have been judged
    let health: any;
    for (let i = 0; i < 100; i++) {
      health = await (await fetch(`${base}/health`)).json();
      if (health.monitor?.last_sweep_at) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(health.provider, up.log()).toEqual({
      name: "ibkr", ok: true,
      // IB Gateway grades each request, never the account (#464)
      quote_grade: { us_option: null, realtime: null, read_at: null, reason: "this Provider reports no account grade" },
    });
    expect(health.monitor.last_sweep_ok, up.log()).toBe(true);

    const resp = await fetch(`${base}/quotes`);
    expect(resp.status, up.log()).toBe(200);
    const quotes = await resp.json() as { code: string }[];
    expect(quotes.map((q: { code: string }) => q.code)).toContain(code);
    expect(up.log()).not.toMatch(/is not a function/);
  }, 40_000);
});

describe("the sweep's interval at boot (#442)", () => {
  let child: ChildProcess | undefined;
  afterEach(() => { child?.kill("SIGTERM"); child = undefined; });

  /** An empty watchlist, so the sweep at once asks nobody for anything, and `sweep_interval` as given. */
  function database(seconds: unknown): string {
    const path = join(mkdtempSync(join(tmpdir(), "boot-")), "optionality-ts.db");
    const db = createDatabase(path);
    if (seconds !== null) {
      db.prepare("insert into sweep_interval values (1, ?, '2026-11-17 10:00:00.000000')").run(seconds as number);
    }
    db.close();
    return path;
  }

  it("sweeps at the interval the page chose, and says where it came from", async () => {
    const up = await serve({ OPTIONALITY_DB_PATH: database(30), MONITOR_INTERVAL_SECONDS: "15" });
    child = up.child;
    expect(up.log()).toMatch(/sweeping every 30s \(set from the page\), /);
  }, 30_000);

  it("refuses a stored interval that is not a preset, says so, and sweeps at .env's rather than crashing", async () => {
    const up = await serve({ OPTIONALITY_DB_PATH: database(2), MONITOR_INTERVAL_SECONDS: "15" });
    child = up.child;
    expect(up.log()).toMatch(/sweep_interval in the database is 2, not one of the presets: sweeping every 15s/);
    expect(up.log()).toMatch(/sweeping every 15s \(MONITOR_INTERVAL_SECONDS\), /);
  }, 30_000);
});

/** The log of a process that ran, and the way out of one that owes the owner a message (#576). Telegram is
 *  a `fetch` put in the process's place BEFORE any of the service loads, which refuses every connection:
 *  the real one cannot be reached from here, whatever the code under test does. */
describe("the log, and a stop while a message waits (#576)", () => {
  const TIME = String.raw`\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\+08:00`;
  const NO_NETWORK = "--import=data:text/javascript," + encodeURIComponent(
    'globalThis.fetch = async () => { throw new TypeError("fetch failed"); };',
  );
  const ENV = {
    TZ: "UTC", DISPLAY_TZ: "Asia/Singapore", NODE_OPTIONS: NO_NETWORK, MOOMOO_WS_PORT: "1",
    TELEGRAM_BOT_TOKEN: "not-a-token", TELEGRAM_CHAT_ID: "1",
  };
  /** the lines that begin an entry: all but a stack's, and the rest of an error's fields */
  const entries = (log: string) => log.trimEnd().split("\n").filter((line) => !/^( |\}|$)/.test(line));
  let child: ChildProcess | undefined;
  afterEach(() => { child?.kill("SIGKILL"); child = undefined; });

  /** A watchlist with one rule already past its expiry, so that the sweep at boot has something to say. */
  function expired(): string {
    const path = join(mkdtempSync(join(tmpdir(), "boot-")), "optionality-ts.db");
    const db = createDatabase(path);
    insertCombo(db, { code: "100%s-%d", strike_date: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10) });
    // and one switched off, which asks no Provider for anything and an agent can still edit
    insertMonitor(db, { id: "switched-off", strike_date: "2099-12-18", enabled: 0, disabled_reason: "manual" });
    db.close();
    return path;
  }

  /** Waits as long as `serve` does, because a test that stops the service while it starts begins with this. */
  async function says(log: () => string, what: RegExp): Promise<void> {
    for (let i = 0; i < 400 && !what.test(log()); i++) await new Promise((r) => setTimeout(r, 50));
    expect(log()).toMatch(what);
  }

  it("starts with the time where the port is taken, and on the way out", async () => {
    const port = await occupy();
    const { stderr } = await boot({ ...ENV, PORT: String(port) });
    expect(stderr).toMatch(new RegExp(
      `^${TIME} port ${port} on 127\\.0\\.0\\.1 is taken.*\n${TIME} process exiting with code 1 \\(pid \\d+\\)\n$`,
    ));
  }, 30_000);

  it("starts with the time where a setting is refused, once for the whole entry", async () => {
    const { stderr } = await boot({ ...ENV, MONITOR_INTERVAL_SECONDS: "every minute" });
    expect(stderr).toMatch(new RegExp(`^${TIME} FATAL \\w+ — exiting: .*MONITOR_INTERVAL_SECONDS`));
    for (const entry of entries(stderr)) expect(entry).toMatch(new RegExp(`^${TIME} `));
  }, 30_000);

  it("has one line of messages, the sweep's and an agent's write's, in the order they were made", async () => {
    const up = await serve({ ...ENV, OPTIONALITY_DB_PATH: expired(), MCP_WRITES: "1", API_TOKEN: "tok" });
    child = up.child;
    await says(up.log, /telegram send failed, trying again for up to 10 minutes: .*100%s-%d/);
    const answer = await fetch(`http://127.0.0.1:${up.port}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer tok" },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "edit_monitor", arguments: { id: "switched-off", threshold: 0.7 } },
      }),
    });
    expect((await answer.json() as { result: { isError?: boolean } }).result.isError).not.toBe(true);
    await says(up.log, /telegram message waiting behind 1 more: 🤖 agent/);
    await says(up.log, /mcp edit_monitor .*, its notice failed and is being retried/);
  }, 40_000);

  /** SIGTERM, and how it ended: it must be the process's own exit, and prompt. */
  async function stopped(up: { child: ChildProcess; log: () => string }): Promise<void> {
    const asked = Date.now();
    const code = await new Promise((resolve) => {
      up.child.on("close", resolve);
      up.child.kill("SIGTERM");
    });
    expect(code, up.log()).toBe(0);
    expect(Date.now() - asked, "a deploy waits for this").toBeLessThan(2000);
    expect(up.log()).toMatch(new RegExp(
      `\n${TIME} SIGTERM: stopping\n${TIME} telegram message not delivered before the stop, `
      + `meant for ${TIME}: ℹ️ monitor 100%s-%d .*\n(.*\n)*${TIME} process exiting with code 0 `,
    ));
  }

  it("says it as well at a stop while the bot is still starting, which polls nothing afterwards", async () => {
    // Telegram out of reach as it is in life: a send is refused, and the bot's calls hang until their timeout
    const hanging = "--import=data:text/javascript," + encodeURIComponent(
      'globalThis.fetch = (url) => { const method = String(url).split("/").at(-1); console.log("asked " + method);'
      + ' return method === "sendMessage" ? Promise.reject(new TypeError("fetch failed")) : new Promise(() => {}); };',
    );
    const up = begin({ ...ENV, NODE_OPTIONS: hanging, OPTIONALITY_DB_PATH: expired(), OPTIONALITY_BOT: "1" });
    child = up.child;
    await says(up.log, /telegram send failed, trying again for up to 10 minutes: .*100%s-%d/);
    await says(up.log, /asked setMyCommands/);
    await stopped(up);
    expect(up.log()).not.toMatch(/asked getUpdates|polling/);
  }, 40_000);

  it("says it as well at a stop while the first sweep still waits for the Provider", async () => {
    const silent = createServer(() => {}); // takes the connection, and never says a word
    occupied.push(silent);
    await new Promise<void>((resolve) => { silent.listen(0, "127.0.0.1", resolve); });
    const asked = new Promise((resolve) => { silent.once("connection", resolve); });
    const path = expired();
    const db = openDatabase(path);
    insertMonitor(db, { strike_date: "2099-12-18", threshold: 0.7 });
    db.close();
    const up = begin({
      ...ENV, MOOMOO_WS_PORT: String((silent.address() as { port: number }).port), MOOMOO_WS_KEY: "not-a-key",
      OPTIONALITY_DB_PATH: path,
    });
    child = up.child;
    await says(up.log, /telegram send failed, trying again for up to 10 minutes: .*100%s-%d/);
    await asked;
    await stopped(up);
  }, 40_000);

  it("says what was still waiting at a stop, a percent sign in it as it is, and stops at once", async () => {
    const up = await serve({ ...ENV, OPTIONALITY_DB_PATH: expired() });
    child = up.child;
    await says(up.log, /telegram send failed, trying again for up to 10 minutes: .*100%s-%d/);
    await stopped(up);
    expect(entries(up.log()).length).toBeGreaterThan(4);
    for (const entry of entries(up.log())) expect(entry).toMatch(new RegExp(`^${TIME} `));
  }, 40_000);
});
