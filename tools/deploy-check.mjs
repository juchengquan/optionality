/** `make deploy-check` (#488): the live dashboard checked after `make deploy`, read-only, in one
 *  command — what each session used to do by hand from CLAUDE.md's Deploy list, with a Playwright
 *  script copied into `frontend/` and deleted afterwards, so the checks drifted from one deploy to
 *  the next.
 *
 *    make deploy-check [SINCE="2026-11-30 10:00:00"]       from the live tree, after `make deploy`
 *
 *  One line per check, `PASS`, `FAIL` (or `INFO`, for what is printed and not judged) with what it
 *  saw; non-zero when any check fails. A separate target, never a step of `make deploy`: by now the
 *  deploy has moved the tree, and a failed screenshot check must not look like a failed deploy.
 *
 *  1. `/health`, one GET to the API: the database, the provider, the last sweep, and the golden
 *     stamp against this tree's `typescript/src/golden.ts`.
 *  2. The API's start time — the process listening on its port — later than `SINCE`, when given.
 *  3. The newest deploy backup, `data/optionality-ts.db.bak-<stamp>`, against `SINCE` when given.
 *  4. On the tailnet URL: each page `no-store`, every asset the pages name `immutable`, and each
 *     asset zstd when zstd is asked for and gzip when gzip is.
 *  5. In Playwright's Chromium, every non-GET request aborted: each page at desk 1440 and on the
 *     iPhone 13 profile, the account page at desk 900 too — no console error, failed request,
 *     aborted non-GET, API answer outside 2xx or sideways overflow; the book downloads none of the
 *     account page's code and the account page none of the book's; the account page draws its
 *     sections in order and its live line, and reads `/account/ibkr` at least 4 times in 6 s at the
 *     default cadence.
 *  6. A full-page screenshot of each, in a new temporary directory outside the repository, whose
 *     path is printed last.
 *
 *  What a live run does to the service is what a person opening the two pages does, and no more:
 *  each account-page run holds the IB account watch while it reads (released 90 s after the last
 *  read, ADR 0031), and each book run polls `/quotes` against the moomoo budget the sweep shares.
 *  It writes nothing, and never installs anything: no Chromium is a FAIL saying to run
 *  `make playwright-chromium`.
 *
 *  The tailnet's name is read at run time from `tailscale status --json` and never printed, nor is
 *  the home directory (written `~`), since a report of this run may be pasted where the public
 *  repository is read. `HOST` (a name, or an
 *  origin such as `http://127.0.0.1:8080`), `API_PORT` and `DATA_DIR` point it elsewhere: its test
 *  points all three at a local fixture. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { gunzipSync, zstdDecompressSync } from "node:zlib";

import { chromium, devices } from "playwright";

import { PORT } from "./use-backend.mjs";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
/** Where the dashboard is mounted on the tailnet: the Makefile's `UI_BASE`. */
const BASE = "/opt/";
const PAGES = { book: BASE, account: `${BASE}account` };
/** Chromium's iPhone 13 rather than the profile's WebKit, because Chromium is what the suites install. */
const { defaultBrowserType: _, ...IPHONE } = devices["iPhone 13"];
const SIZES = {
  "desk 1440": { viewport: { width: 1440, height: 900 } },
  "iPhone 13": IPHONE,
  "desk 900": { viewport: { width: 900, height: 900 } },
};
const RUNS = [["book", "desk 1440"], ["book", "iPhone 13"], ["account", "desk 1440"], ["account", "iPhone 13"], ["account", "desk 900"]];
/** The account page's sections, in the order it draws them (#487). */
const SECTIONS = ["options", "stocks", "other"];
/** How long the account page is watched, and how many reads of `/account/ibkr` the default cadence (1 s,
 *  #478) owes it in that time — four, not six, for a slow read or a slow tick. */
const CADENCE_MS = 6000;
const CADENCE_READS = 4;
const BACKUP = /^optionality-ts\.db\.bak-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// --- the judgments, exported for the test -----------------------------------------------------------

/** The tailnet's name, from `tailscale status --json`: `Self.DNSName` without its trailing dot. */
export function hostOf(status) {
  const name = status?.Self?.DNSName;
  if (!name) throw new Error("tailscale status --json has no Self.DNSName");
  return name.replace(/\.$/, "");
}

/** `SINCE`, as the machine's local time: `2026-11-30 10:00:00`, seconds optional. */
export function parseSince(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
  if (!m) throw new Error(`SINCE must be a local time such as "2026-11-30 10:00:00", not "${text}"`);
  return new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
}

/** `ps -o lstart=` under the C locale, `Mon Nov 30 10:00:05 2026`, as a local time. */
export function parseLstart(text) {
  const m = /^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})$/.exec(text.trim());
  if (!m || !MONTHS.includes(m[1])) throw new Error(`ps's start time "${text.trim()}" is not one this reads`);
  return new Date(+m[6], MONTHS.indexOf(m[1]), +m[2], +m[3], +m[4], +m[5]);
}

/** When a deploy backup was taken: its stamp, `date +%Y%m%d-%H%M%S` in the Makefile, local time. */
export function backupTime(name) {
  const m = BACKUP.exec(name);
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

/** The newest deploy backup among `names`, by its stamp — never a renamed `bak-pre-<what>-…`, which
 *  is kept for good and is no deploy's. */
export function newestBackup(names) {
  return names.filter((n) => BACKUP.test(n)).sort().at(-1) ?? null;
}

/** A time judged against `SINCE`: later passes, not later fails, no `SINCE` is printed unjudged. */
export function judgeSince(time, since) {
  if (since === null) return { verdict: "INFO", words: "not judged: no SINCE given" };
  return time > since
    ? { verdict: "PASS", words: `after SINCE ${local(since)}` }
    : { verdict: "FAIL", words: `NOT after SINCE ${local(since)}` };
}

const pad = (n) => String(n).padStart(2, "0");
function local(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// --- the checks ---------------------------------------------------------------------------------------

/** `text` as it may be printed: the dashboard's host written `<host>` and the home directory `~`,
 *  wherever either appears — a refused connection, a page that did not load, a path, a browser that
 *  would not launch — so no line names the tailnet or the machine's user. A run's output is pasted
 *  into pull requests and deploy reports, and the repository is public. */
export function scrubber(host = null, home = homedir()) {
  return (text) => {
    let out = String(text);
    if (host) out = out.replaceAll(host, "<host>");
    if (home && home !== "/") out = out.replaceAll(home, "~");
    return out;
  };
}

/** The checks' tally, by verdict, and the one line each prints, scrubbed. */
export function reporter(say, scrub = scrubber()) {
  const tally = { PASS: 0, FAIL: 0, INFO: 0 };
  const report = (verdict, name, seen) => {
    tally[verdict]++;
    say(scrub(`${verdict}  ${name}: ${seen}`));
  };
  report.pass = (ok, name, seen) => report(ok ? "PASS" : "FAIL", name, seen);
  return { report, tally };
}

/** The last line but one: how many checks said what. */
export const summary = (tally) =>
  `${tally.PASS + tally.FAIL + tally.INFO} checks: ${tally.PASS} PASS, ${tally.FAIL} FAIL, ${tally.INFO} INFO`;

const golden = () => /GOLDEN_CASES = "([0-9a-f]+)"/.exec(readFileSync(join(ROOT, "typescript/src/golden.ts"), "utf8"))?.[1] ?? null;

async function checkHealth(report, apiPort) {
  const names = ["health db", "health provider", "health last sweep", "health golden_cases"];
  let body;
  try {
    const res = await fetch(`http://127.0.0.1:${apiPort}/health`, { signal: AbortSignal.timeout(5000) });
    if (res.status !== 200) throw new Error(`it answered ${res.status}`);
    body = await res.json();
  } catch (err) {
    for (const name of names) report("FAIL", name, `no /health from port ${apiPort}: ${err.message}`);
    return;
  }
  const { provider = {}, monitor = {} } = body;
  report.pass(body.db === true, "health db", String(body.db));
  report.pass(provider.ok === true, "health provider", `${provider.name} ok=${provider.ok}`);
  report.pass(monitor.last_sweep_ok === true, "health last sweep",
    `ok=${monitor.last_sweep_ok} at ${monitor.last_sweep_at}, ${monitor.consecutive_failures} consecutive failures`);
  const stamp = golden();
  report.pass(stamp !== null && body.golden_cases === stamp, "health golden_cases",
    `${body.golden_cases}; typescript/src/golden.ts says ${stamp}`);
}

function checkApiStart(report, apiPort, since) {
  const lsof = spawnSync("lsof", ["-nP", "-t", `-iTCP:${apiPort}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  const pid = (lsof.stdout ?? "").split("\n").find(Boolean);
  if (!pid) return report("FAIL", "api start", `nothing listens on port ${apiPort}`);
  const ps = spawnSync("ps", ["-o", "lstart=", "-p", pid], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
  let started;
  try { started = parseLstart(ps.stdout ?? ""); } catch (err) { return report("FAIL", "api start", `pid ${pid}: ${err.message}`); }
  const { verdict, words } = judgeSince(started, since);
  report(verdict, "api start", `pid ${pid} on port ${apiPort} started ${local(started)}, ${words}`);
}

function checkBackup(report, dataDir, shown, since) {
  let names;
  try { names = readdirSync(dataDir); } catch (err) { return report("FAIL", "deploy backup", `cannot read ${shown}: ${err.code ?? err.message}`); }
  const name = newestBackup(names);
  if (name === null) return report("FAIL", "deploy backup", `no optionality-ts.db.bak-<stamp> in ${shown}`);
  const taken = backupTime(name);
  const { verdict, words } = judgeSince(taken, since);
  report(verdict, "deploy backup", `${name}, taken ${local(taken)}, ${words}`);
}

/** One GET of `url`, offering `encoding` (none when null): status, encoding, Cache-Control, body. */
function fetchRaw(url, encoding = null) {
  const client = url.startsWith("https:") ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.get(url, { headers: encoding === null ? {} : { "Accept-Encoding": encoding } }, (res) => {
      const parts = [];
      res.on("data", (b) => parts.push(b));
      res.on("end", () => resolve({
        status: res.statusCode, encoding: res.headers["content-encoding"] ?? null,
        cache: res.headers["cache-control"] ?? null, body: Buffer.concat(parts),
      }));
    });
    req.setTimeout(10_000, () => req.destroy(new Error("no answer in 10 s")));
    req.on("error", reject);
  });
}

const decode = { zstd: zstdDecompressSync, gzip: gunzipSync };

async function checkHeaders(report, origin) {
  const named = new Set();
  for (const path of Object.values(PAGES)) {
    try {
      const res = await fetchRaw(origin + path);
      report.pass(res.status === 200 && /\bno-store\b/.test(res.cache ?? ""), `${path} cache`, `${res.status}, Cache-Control ${res.cache}`);
      for (const m of res.body.toString("utf8").matchAll(new RegExp(`${BASE}assets/[^"'\\s)]+`, "g"))) named.add(m[0]);
    } catch (err) {
      report("FAIL", `${path} cache`, err.message);
    }
  }
  const assets = [...named].sort();
  if (assets.length === 0) {
    for (const name of ["assets immutable", "assets zstd", "assets gzip"]) report("FAIL", name, "the pages name no asset");
    return;
  }
  const short = (path) => path.slice(`${BASE}assets/`.length);
  const notImmutable = [], wrong = { zstd: [], gzip: [] };
  for (const path of assets) {
    const bodies = {};
    for (const encoding of ["zstd", "gzip"]) {
      try {
        const res = await fetchRaw(origin + path, encoding);
        if (!/\bimmutable\b/.test(res.cache ?? "") && !notImmutable.some((s) => s.startsWith(`${short(path)}:`))) {
          notImmutable.push(`${short(path)}: Cache-Control ${res.cache}`);
        }
        if (res.status !== 200 || res.encoding !== encoding) {
          wrong[encoding].push(`${short(path)}: ${res.status}, ${res.encoding ?? "no encoding"}`);
          continue;
        }
        bodies[encoding] = decode[encoding](res.body);
      } catch (err) {
        wrong[encoding].push(`${short(path)}: ${err.message}`);
      }
    }
    if (bodies.zstd && bodies.gzip && !bodies.zstd.equals(bodies.gzip)) wrong.zstd.push(`${short(path)}: zstd and gzip decode to different files`);
  }
  const seen = (bad, words) => (bad.length === 0 ? `${assets.length} of ${assets.length} ${words}` : `${bad.length} of ${assets.length} not: ${bad.join("; ")}`);
  report.pass(notImmutable.length === 0, "assets immutable", seen(notImmutable, "assets immutable"));
  report.pass(wrong.zstd.length === 0, "assets zstd", seen(wrong.zstd, "zstd when zstd is asked for"));
  report.pass(wrong.gzip.length === 0, "assets gzip", seen(wrong.gzip, "gzip when gzip is asked for"));
}

const listed = (items) => (items.length === 0 ? "none" : `${items.length}: ${items.slice(0, 5).join(" | ")}${items.length > 5 ? " | …" : ""}`);
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** One page at one size, in a fresh context: what it logged, failed, aborted and was answered, its
 *  width, the code it downloaded, and the account page's own checks; then its screenshot. */
async function browse(report, browser, origin, page, size, shots) {
  const label = `${page} @ ${size}`;
  const context = await browser.newContext(SIZES[size]);
  const tab = await context.newPage();
  const errors = [], failed = [], aborted = [], badApi = [], assets = [], accountReads = [];
  const abortedRequests = new Set();
  let watching = true;
  const pathOf = (url) => new URL(url).pathname;
  // read-only: nothing this tool opens may change data, whatever a page does on its own
  await context.route("**/*", (route) => {
    const r = route.request();
    if (r.method() === "GET") return route.continue();
    abortedRequests.add(r);
    if (watching) aborted.push(`${r.method()} ${pathOf(r.url())}`);
    return route.abort();
  });
  tab.on("console", (m) => { if (watching && m.type() === "error") errors.push(m.text()); });
  tab.on("pageerror", (e) => { if (watching) errors.push(`uncaught: ${e.message}`); });
  tab.on("requestfailed", (r) => {
    if (watching && !abortedRequests.has(r)) failed.push(`${r.method()} ${pathOf(r.url())}: ${r.failure()?.errorText}`);
  });
  tab.on("request", (r) => {
    const path = pathOf(r.url());
    if (path.startsWith(`${BASE}assets/`)) assets.push(path.slice(`${BASE}assets/`.length));
    if (path === `${BASE}api/account/ibkr` && r.method() === "GET") accountReads.push(Date.now());
  });
  tab.on("response", (res) => {
    const path = pathOf(res.url());
    if (watching && path.startsWith(`${BASE}api/`) && (res.status() < 200 || res.status() >= 300)) badApi.push(`${res.status()} ${path}`);
  });

  try {
    await tab.goto(origin + PAGES[page], { waitUntil: "load", timeout: 30_000 });
    await tab.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => { /* a page that polls fast */ });
  } catch (err) {
    failed.push(`${PAGES[page]}: ${err.message.split("\n")[0]}`);
  }
  let live = null, sections = [], reads = 0;
  if (page === "account") {
    const line = tab.getByText(/^(live · updated|read at) /).first();
    await line.waitFor({ timeout: 10_000 }).catch(() => { /* said below */ });
    live = (await line.count()) > 0 ? (await line.textContent()).trim() : null;
    sections = await tab.$$eval("[data-section]", (els) => els.map((e) => e.getAttribute("data-section")));
    const from = Date.now();
    await tab.waitForTimeout(CADENCE_MS);
    reads = accountReads.filter((t) => t >= from && t <= from + CADENCE_MS).length;
  } else {
    await tab.waitForTimeout(1000);
  }
  const width = await tab.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  await tab.screenshot({ path: join(shots, `${page}-${slug(size)}.png`), fullPage: true });
  watching = false;
  await context.close();

  report.pass(errors.length === 0, `${label} · console errors`, listed(errors));
  report.pass(failed.length === 0, `${label} · failed requests`, listed(failed));
  report.pass(aborted.length === 0, `${label} · non-GET aborted`, listed(aborted));
  report.pass(badApi.length === 0, `${label} · API answers`, badApi.length === 0 ? "every one 2xx" : listed(badApi));
  report.pass(width.scroll <= width.client, `${label} · overflow`, `${width.scroll}px wide in ${width.client}px`);
  const code = (prefix) => [...new Set(assets.filter((f) => f.startsWith(`${prefix}-`) && f.endsWith(".js")))];
  if (page === "book") {
    report.pass(code("Account").length === 0, `${label} · no Account code`, listed(code("Account")));
  } else {
    report.pass(code("Next").length === 0, `${label} · no Next code`, listed(code("Next")));
    const order = sections.map((s) => SECTIONS.indexOf(s));
    const inOrder = order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1]));
    report.pass(inOrder, `${label} · sections`, sections.length === 0 ? "none drawn" : sections.join(", "));
    report.pass(live !== null, `${label} · live line`, live ?? "not drawn");
    report.pass(reads >= CADENCE_READS, `${label} · cadence`, `${reads} reads of /account/ibkr in ${CADENCE_MS / 1000} s, ${CADENCE_READS} wanted`);
  }
}

async function checkBrowser(report, origin, shots) {
  let browser;
  try {
    browser = await chromium.launch();
  } catch (err) {
    // never installed here: `make deploy-check` does not install it, since that runs `bun install`
    // in the live tree, which only `make deploy` may touch
    return report("FAIL", "browser", `Playwright's Chromium would not launch; run \`make playwright-chromium\` and check again (${err.message.split("\n")[0]})`);
  }
  try {
    for (const [page, size] of RUNS) await browse(report, browser, origin, page, size, shots);
  } finally {
    await browser.close();
  }
}

/** Where the dashboard is: `HOST`, or the tailnet's name from `tailscale status --json`. */
function originFrom(env) {
  if (env.HOST) return /^https?:\/\//.test(env.HOST) ? env.HOST.replace(/\/+$/, "") : `https://${env.HOST}`;
  const r = spawnSync("tailscale", ["status", "--json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`tailscale status --json failed: ${(r.stderr || r.error?.message || "").trim()}`);
  return `https://${hostOf(JSON.parse(r.stdout))}`;
}

export async function deployCheck(env = process.env, say = console.log) {
  const since = env.SINCE ? parseSince(env.SINCE) : null;
  const apiPort = Number(env.API_PORT || PORT);
  const dataDir = env.DATA_DIR || join(ROOT, "data");
  const origin = originFrom(env);
  const scrub = scrubber(new URL(origin).hostname);
  const shown = relative(ROOT, dataDir).startsWith("..") ? dataDir : relative(ROOT, dataDir) || ".";
  say(scrub(`checking the dashboard at ${env.HOST ? "HOST" : "the tailnet's name (tailscale status)"}${BASE}, the API on port ${apiPort}, backups in ${shown}`));
  const { report, tally } = reporter(say, scrub);
  await checkHealth(report, apiPort);
  checkApiStart(report, apiPort, since);
  checkBackup(report, dataDir, shown, since);
  await checkHeaders(report, origin);
  const shots = mkdtempSync(join(tmpdir(), "deploy-check-"));
  try {
    await checkBrowser(report, origin, shots);
  } catch (err) {
    report("FAIL", "browser", err.message.split("\n")[0]);
  }
  say(summary(tally));
  say(scrub(`screenshots: ${shots}`));
  return tally.FAIL;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  deployCheck().then(
    (failed) => { process.exitCode = failed === 0 ? 0 : 1; },
    (err) => { console.error(scrubber()(`deploy-check: ${err.message}`)); process.exitCode = 2; },
  );
}
