/** `make deploy-check` (#488): the live dashboard checked after `make deploy`, read-only, in one
 *  command — what each session used to do by hand from CLAUDE.md's Deploy list. It has two tiers.
 *
 *    make deploy-check [SINCE="2026-11-30 10:00:00"]              HTTP only, no browser (a couple of s)
 *    make deploy-check SINCE="…" BROWSER=1                         and the pages in Chromium
 *
 *  One line per check, `PASS`, `FAIL` (or `INFO`, for what is printed and not judged) with what it
 *  saw; non-zero when any check fails. A separate target, never a step of `make deploy`: by now the
 *  deploy has moved the tree, and a failed check must not look like a failed deploy.
 *
 *  The default tier, plain HTTP:
 *  1. `/health`, one GET to the API: the database, the provider, the last sweep, and the golden
 *     stamp against this tree's `typescript/src/golden.ts`.
 *  2. The API's start time — the process listening on its port — later than `SINCE`, when given.
 *  3. The newest deploy backup, `data/optionality-ts.db.bak-<stamp>`, against `SINCE` when given.
 *  4. On the tailnet URL: each page `no-store`, every asset the pages name `immutable`, each asset
 *     zstd when zstd is asked for and gzip when gzip is, and — the two decoded byte for byte, the
 *     pages included — every one of them the file this tree built in `frontend/dist`, so what is
 *     live is the build the suites passed on.
 *  5. The API answers the pages' GETs 2xx (`/monitors`, `/monitors/closes`, `/quotes`,
 *     `/positions/values`, `/references`, `/positions`), and `/account/ibkr` twice a second apart.
 *
 *  With `BROWSER=1`, the rendering tier (Playwright's Chromium, every non-GET request aborted):
 *  each page at desk 1440 and on the iPhone 13 profile, the account page at desk 900 too — ONE
 *  verdict a run: no console error, failed request, aborted non-GET or API answer outside 2xx, no
 *  sideways overflow, the book downloading none of the account page's code and it none of the
 *  book's, and the account page drawing its sections in order and its live line; the account page
 *  reads `/account/ibkr` at least 4 times in 6 s at the default cadence ONCE, on the iPhone run;
 *  and a full-page screenshot of each run in a new temporary directory outside the repository,
 *  whose path is printed last.
 *
 *  What a live run does to the service is what a person opening the two pages does, and no more:
 *  each `/account/ibkr` read holds the IB account watch (released 90 s after the last read, ADR
 *  0031), and the book's `/quotes` shares the moomoo budget the sweep does. It writes nothing, and
 *  never installs anything: with `BROWSER=1` and no Chromium, that tier FAILs saying to run
 *  `make playwright-chromium`.
 *
 *  The tailnet's name is read at run time from `tailscale status --json` and never printed, nor is
 *  the home directory (written `~`), since a report of this run may be pasted where the public
 *  repository is read. `HOST` (a name, or an origin such as `http://127.0.0.1:8080`), `API_PORT`,
 *  `DATA_DIR` and `DIST_DIR` point it elsewhere: its test points all of them at a local fixture. */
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

async function checkHeaders(report, origin, distDir) {
  const named = new Set();
  const notDist = [];
  const built = (path) => {
    try { return readFileSync(join(distDir, path)); } catch { return null; }
  };
  for (const path of Object.values(PAGES)) {
    try {
      const res = await fetchRaw(origin + path);
      report.pass(res.status === 200 && /\bno-store\b/.test(res.cache ?? ""), `${path} cache`, `${res.status}, Cache-Control ${res.cache}`);
      for (const m of res.body.toString("utf8").matchAll(new RegExp(`${BASE}assets/[^"'\\s)]+`, "g"))) named.add(m[0]);
      // both paths serve the one built index.html
      const page = built("index.html");
      if (!page || !res.body.equals(page)) notDist.push(`${path}: not frontend/dist/index.html`);
    } catch (err) {
      report("FAIL", `${path} cache`, err.message);
    }
  }
  const assets = [...named].sort();
  if (assets.length === 0) {
    for (const name of ["assets immutable", "assets zstd", "assets gzip", "bundle matches dist"]) report("FAIL", name, "the pages name no asset");
    return;
  }
  const short = (path) => path.slice(`${BASE}assets/`.length);
  const notImmutable = [], wrong = { zstd: [], gzip: [] };
  // in parallel: 18 round trips one after another were most of this tier's seconds
  const fetched = await Promise.all(assets.map(async (path) => {
    const out = {};
    for (const encoding of ["zstd", "gzip"]) {
      try {
        const res = await fetchRaw(origin + path, encoding);
        if (!/\bimmutable\b/.test(res.cache ?? "")) out.immutable = `Cache-Control ${res.cache}`;
        if (res.status !== 200 || res.encoding !== encoding) {
          out[encoding] = { bad: `${res.status}, ${res.encoding ?? "no encoding"}` };
          continue;
        }
        out[encoding] = { body: decode[encoding](res.body) };
      } catch (err) {
        out[encoding] = { bad: err.message };
      }
    }
    return { path, out };
  }));
  for (const { path, out } of fetched) {
    const name = short(path);
    if (out.immutable) notImmutable.push(`${name}: ${out.immutable}`);
    for (const encoding of ["zstd", "gzip"]) if (out[encoding].bad) wrong[encoding].push(`${name}: ${out[encoding].bad}`);
    const z = out.zstd.body, g = out.gzip.body;
    if (z && g && !z.equals(g)) wrong.zstd.push(`${name}: zstd and gzip decode to different files`);
    // the served file, decoded, is the file this tree built (either encoding; both are served)
    const file = built(join("assets", name));
    const same = file !== null && ((z && z.equals(file)) || (g && g.equals(file)));
    if (!same) notDist.push(`${name}: ${file === null ? "not in frontend/dist" : "differs from frontend/dist"}`);
  }
  const seen = (bad, words) => (bad.length === 0 ? `${assets.length} of ${assets.length} ${words}` : `${bad.length} of ${assets.length} not: ${bad.join("; ")}`);
  report.pass(notImmutable.length === 0, "assets immutable", seen(notImmutable, "assets immutable"));
  report.pass(wrong.zstd.length === 0, "assets zstd", seen(wrong.zstd, "zstd when zstd is asked for"));
  report.pass(wrong.gzip.length === 0, "assets gzip", seen(wrong.gzip, "gzip when gzip is asked for"));
  report.pass(notDist.length === 0, "bundle matches dist",
    notDist.length === 0 ? `2 pages and ${assets.length} assets are frontend/dist's own bytes` : `${notDist.length} differ: ${notDist.join("; ")}`);
}

/** The GETs the pages make to the API: the book's, then the account's own. */
const API_GETS = ["/monitors", "/monitors/closes", "/quotes", "/positions/values", "/references", "/positions"];
const ACCOUNT_PATH = "/account/ibkr";

/** The default tier's API checks: every GET the pages make answers 2xx, and the account read
 *  answers twice a second apart. Plain fetch to the API's own port, as `/health` is read. */
async function checkApi(report, apiPort) {
  const base = `http://127.0.0.1:${apiPort}`;
  const get = async (path) => {
    const res = await fetch(base + path, { signal: AbortSignal.timeout(20_000) });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  };
  const bad = [];
  let ok = 0;
  for (const path of API_GETS) {
    try {
      const { status } = await get(path);
      if (status >= 200 && status < 300) ok++;
      else bad.push(`${status} ${path}`);
    } catch (err) {
      bad.push(`${path}: ${err.message}`);
    }
  }
  report.pass(bad.length === 0, "api GETs", bad.length === 0 ? `${API_GETS.length} of ${API_GETS.length} answered 2xx` : listed(bad));
  const reads = [];
  for (let i = 0; i < 2; i++) {
    try {
      const { status, body } = await get(ACCOUNT_PATH);
      reads.push(status >= 200 && status < 300 && body?.account ? status : `${status} ${ACCOUNT_PATH}${body?.detail ? `: ${body.detail}` : ""}`);
    } catch (err) {
      reads.push(`${ACCOUNT_PATH}: ${err.message}`);
    }
    if (i === 0) await new Promise((r) => setTimeout(r, 1100));
  }
  const good = reads.filter((r) => typeof r === "number").length;
  report.pass(good === 2, "account read", good === 2 ? `200, 200 in 1 s` : reads.join("; "));
}

const listed = (items) => (items.length === 0 ? "none" : `${items.length}: ${items.slice(0, 5).join(" | ")}${items.length > 5 ? " | …" : ""}`);
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** One page at one size, in a fresh context: what it logged, failed, aborted and was answered, its
 *  width and the code it downloaded, as ONE verdict; the account page's sections and live line are
 *  folded into it, its cadence is its own check on the one run that times it; then its screenshot. */
async function browse(report, browser, origin, page, size, shots, cadenceHere) {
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
    if (path === `${BASE}api${ACCOUNT_PATH}` && r.method() === "GET") accountReads.push(Date.now());
  });
  tab.on("response", (res) => {
    const path = pathOf(res.url());
    if (watching && path.startsWith(`${BASE}api/`) && (res.status() < 200 || res.status() >= 300)) badApi.push(`${res.status()} ${path}`);
  });

  try {
    await tab.goto(origin + PAGES[page], { waitUntil: "load", timeout: 30_000 });
    // the book's poll is slow enough for the network to go quiet; the account page polls every
    // second, so waiting for that would always burn the whole timeout — it waits for its line below
    if (page === "book") await tab.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => { /* a page that polls fast */ });
  } catch (err) {
    failed.push(`${PAGES[page]}: ${err.message.split("\n")[0]}`);
  }
  let live = null, sections = [], reads = 0;
  if (page === "account") {
    const line = tab.getByText(/^(live · updated|read at) /).first();
    await line.waitFor({ timeout: 10_000 }).catch(() => { /* said below */ });
    live = (await line.count()) > 0 ? (await line.textContent()).trim() : null;
    sections = await tab.$$eval("[data-section]", (els) => els.map((e) => e.getAttribute("data-section")));
    if (cadenceHere) {
      const from = Date.now();
      await tab.waitForTimeout(CADENCE_MS);
      reads = accountReads.filter((t) => t >= from && t <= from + CADENCE_MS).length;
    } else {
      await tab.waitForTimeout(1000);
    }
  } else {
    await tab.waitForTimeout(1000);
  }
  const width = await tab.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  await tab.screenshot({ path: join(shots, `${page}-${slug(size)}.png`), fullPage: true });
  watching = false;
  await context.close();

  const problems = [];
  if (errors.length) problems.push(`console errors: ${listed(errors)}`);
  if (failed.length) problems.push(`failed requests: ${listed(failed)}`);
  if (aborted.length) problems.push(`non-GET aborted: ${listed(aborted)}`);
  if (badApi.length) problems.push(`API answers: ${listed(badApi)}`);
  if (width.scroll > width.client) problems.push(`overflow: ${width.scroll}px wide in ${width.client}px`);
  const code = (prefix) => [...new Set(assets.filter((f) => f.startsWith(`${prefix}-`) && f.endsWith(".js")))];
  if (page === "book") {
    const other = code("Account");
    if (other.length) problems.push(`Account code loaded: ${listed(other)}`);
  } else {
    const other = code("Next");
    if (other.length) problems.push(`Next code loaded: ${listed(other)}`);
    const order = sections.map((s) => SECTIONS.indexOf(s));
    const inOrder = order.length > 0 && order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1]));
    if (!inOrder) problems.push(`sections: ${sections.length === 0 ? "none drawn" : sections.join(", ")}`);
    if (live === null) problems.push("live line: not drawn");
  }
  report.pass(problems.length === 0, label, problems.length === 0
    ? `clean, fits ${width.client}px${page === "account" ? `, sections ${sections.join(", ")}, ${live}` : ""}`
    : problems.join("; "));
  if (cadenceHere) {
    report.pass(reads >= CADENCE_READS, `${label} · cadence`,
      `${reads} reads of ${ACCOUNT_PATH} in ${CADENCE_MS / 1000} s, ${CADENCE_READS} wanted`);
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
    for (const [page, size] of RUNS) {
      await browse(report, browser, origin, page, size, shots, page === "account" && size === "iPhone 13");
    }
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
  const distDir = env.DIST_DIR || join(ROOT, "frontend/dist");
  const withBrowser = /^(1|true|yes)$/i.test(env.BROWSER ?? "");
  const origin = originFrom(env);
  const scrub = scrubber(new URL(origin).hostname);
  const shown = relative(ROOT, dataDir).startsWith("..") ? dataDir : relative(ROOT, dataDir) || ".";
  say(scrub(`checking the dashboard at ${env.HOST ? "HOST" : "the tailnet's name (tailscale status)"}${BASE}, the API on port ${apiPort}, backups in ${shown}${withBrowser ? ", pages in Chromium" : ""}`));
  const { report, tally } = reporter(say, scrub);
  await checkHealth(report, apiPort);
  checkApiStart(report, apiPort, since);
  checkBackup(report, dataDir, shown, since);
  await checkHeaders(report, origin, distDir);
  await checkApi(report, apiPort);
  if (withBrowser) {
    const shots = mkdtempSync(join(tmpdir(), "deploy-check-"));
    try {
      await checkBrowser(report, origin, shots);
    } catch (err) {
      report("FAIL", "browser", err.message.split("\n")[0]);
    }
    say(summary(tally));
    say(scrub(`screenshots: ${shots}`));
  } else {
    say(summary(tally));
  }
  return tally.FAIL;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  deployCheck().then(
    (failed) => { process.exitCode = failed === 0 ? 0 : 1; },
    (err) => { console.error(scrubber()(`deploy-check: ${err.message}`)); process.exitCode = 2; },
  );
}
