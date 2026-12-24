/** The fast track's smoke check (`iterate-live`): one built page, opened before it goes live.
 *
 *    node tools/testing/ui-smoke.mjs [<build folder>]        frontend/dist unless said
 *
 *  The build is served as the live one is (`dashboard.mjs`: the real Caddyfile under `/opt`), over a
 *  stub API holding the page tests' own made-up book and account, and opened in Chromium: the book
 *  and the account page, on the desk and on the iPhone 13 profile, light and dark. ONE verdict a run:
 *  no console error, no failed request, no API answer outside 2xx, nothing asked for outside
 *  `/opt/`, nothing sideways, and the page's own content drawn — on the book, a holding opened with its payoff too.
 *  Non-zero when any run fails; the screenshots' folder is printed last.
 *
 *  It never reaches the service: every request goes to the two servers started here, and any other
 *  is refused and said. The browser's clock starts inside a regular session (`NOW`), so what is drawn
 *  is the live page whatever the hour here.
 *
 *  In `testing/` because it reads test support (`check-test-support`). It is no substitute for the
 *  suites: those are what a round owes. */
import { existsSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { chromium, devices } from "playwright";

import { ACCOUNT } from "../../frontend/src/testing/account.ts";
import { HOLDINGS, MONITORS, payoffAnswer, QUOTES, samplesAnswer, volAnswer, watchSamplesAnswer } from "../../frontend/src/testing/ownerBook.ts";
import { DIST, serveDashboard } from "./dashboard.mjs";

const BASE = "/opt/";
/** 10:14 in New York on a Tuesday: the instant the stub's last sweep ran. */
export const NOW = "2026-11-10T15:14:06Z";
const SWEPT = "2026-11-10 23:14:05+08:00";
const { defaultBrowserType: _, ...IPHONE } = devices["iPhone 13"];
const SIZES = { desk: { viewport: { width: 1440, height: 900 } }, iphone: IPHONE };
const PAGES = { book: BASE, account: `${BASE}account` };
const SCHEMES = ["light", "dark"];

const HEALTH = {
  db: true, provider: { name: "moomoo", ok: true },
  monitor: { last_sweep_at: SWEPT, last_sweep_ok: true, consecutive_failures: 0,
    alarms: { label: "active", bad: false }, fetched_at: SWEPT },
  settings: { sweep_seconds: 15, expired_retention_days: 7, manage_by_dte: 21, display_tz: "Asia/Singapore",
    sweep_source: "env", sweep_default_seconds: 15, sweep_presets: [5, 10, 15, 30, 60], sweep_refused: null },
};
const LISTS = {
  "/health": HEALTH, "/quotes": QUOTES, "/monitors": MONITORS, "/monitors/closes": [],
  "/positions/values": HOLDINGS, "/positions": [], "/references": [], "/account/ibkr": ACCOUNT,
};

/** The stub API on a free port: the reads above, a 404 for any other, and no write but the draft
 *  payoff, which is a read sent as a POST. */
export function stubApi() {
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0];
    const read = payoffAnswer(path) ?? (req.method === "GET"
      ? samplesAnswer(path) ?? volAnswer(path) ?? watchSamplesAnswer(path) ?? LISTS[path] ?? null : null);
    res.writeHead(read === null ? 404 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(read ?? { detail: `the smoke check serves no ${req.method} ${path}` }));
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({
    port: server.address().port, close: () => { server.closeAllConnections(); server.close(); },
  })));
}

const listed = (items) => `${items.slice(0, 5).join(" | ")}${items.length > 5 ? ` | … (${items.length})` : ""}`;

/** One page at one size in one scheme: what was wrong with it, and the colour it is drawn on. */
async function look(browser, origin, page, size, scheme, shots) {
  const context = await browser.newContext({ ...SIZES[size], colorScheme: scheme });
  const tab = await context.newPage();
  await tab.clock.install({ time: new Date(NOW) });
  const errors = [], requests = [], outside = [];
  let watching = true;
  const on = (list, words) => { if (watching && !list.includes(words)) list.push(words); };
  // the tailnet sends only /opt/ here, while the test's front site answers any path: a build made for
  // another base would draw perfectly in this browser and be blank at the live address
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname.startsWith(BASE)) return route.continue();
    on(outside, url.origin === origin ? url.pathname : url.origin);
    return route.abort();
  });
  tab.on("console", (m) => { if (m.type() === "error") on(errors, m.text()); });
  tab.on("pageerror", (e) => on(errors, `uncaught: ${e.message}`));
  tab.on("requestfailed", (r) => on(requests, `${r.method()} ${new URL(r.url()).pathname}: ${r.failure()?.errorText}`));
  tab.on("response", (r) => { if (r.status() >= 400) on(requests, `${r.status()} ${new URL(r.url()).pathname}`); });

  const problems = [];
  const sideways = async (when) => {
    const w = await tab.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    if (w[0] > w[1]) problems.push(`sideways ${when}: ${w[0]}px wide in ${w[1]}px`);
  };
  // the whole page as opened; an opened holding as the screen shows it, since a full-page picture
  // resizes the window and draws the panel over the wrong part of the page, or not at all
  const shot = (what, fullPage) => tab.screenshot({ path: join(shots, `${page}-${size}-${scheme}${what}.png`), fullPage });
  let ground = null;
  try {
    await tab.goto(origin + PAGES[page], { waitUntil: "load", timeout: 15_000 });
    // what only the stub's own data draws: a page with nothing on it logs no error either
    const drawn = page === "book"
      ? tab.getByRole("button", { name: size === "desk" ? /^1218_C7300/ : "details of 1218_C7300" }).first()
      : tab.getByText(/^live · updated /).first();
    await drawn.waitFor({ timeout: 10_000 }).catch(() => problems.push(`the ${page}'s own content was not drawn`));
    if (page === "account") {
      const sections = await tab.$$eval("[data-section]", (els) => els.map((e) => e.getAttribute("data-section")).join(", "));
      if (sections !== "options, stocks, other") problems.push(`sections: ${sections || "none"}`);
    }
    await tab.waitForTimeout(500);
    await sideways("as opened");
    await shot("", true);
    if (page === "book" && problems.length === 0) {
      if (await drawn.getAttribute("aria-expanded") !== "true") await drawn.click({ timeout: 5000 });
      // the phone folds the chart away behind a button
      if (size !== "desk") await tab.getByRole("button", { name: "payoff chart", exact: true }).click({ timeout: 5000 }).catch(() => {});
      await tab.getByLabel(/^payoff at expiry by SPX price/).first().waitFor({ timeout: 5000 })
        .catch(() => problems.push("the holding did not open with its payoff"));
      await tab.waitForTimeout(700);
      await sideways("with a holding open");
      await shot("-open", false);
    }
    ground = await tab.evaluate(() => getComputedStyle(document.body).backgroundColor);
  } catch (err) {
    problems.push(err.message.split("\n")[0]);
  }
  watching = false;
  await context.close();
  if (errors.length) problems.push(`console: ${listed(errors)}`);
  if (requests.length) problems.push(`requests: ${listed(requests)}`);
  if (outside.length) problems.push(`asked for outside ${BASE}: ${listed(outside)}`);
  return { problems, ground };
}

/** Every run of `pages` over the build in `root`, a line each through `say`; how many failed. */
export async function smoke(root = DIST, say = console.log, pages = Object.keys(PAGES)) {
  if (!existsSync(join(root, "index.html"))) throw new Error("no index.html in the build folder");
  const shots = mkdtempSync(join(tmpdir(), "ui-smoke-"));
  const api = await stubApi();
  let served = null, browser = null, failed = 0, runs = 0;
  try {
    served = await serveDashboard({ root, api: api.port });
    browser = await chromium.launch();
    for (const page of pages) for (const size of Object.keys(SIZES)) {
      const grounds = [];
      for (const scheme of SCHEMES) {
        const { problems, ground } = await look(browser, `http://127.0.0.1:${served.port}`, page, size, scheme, shots);
        if (ground !== null && grounds.includes(ground)) problems.push(`drawn on ${ground} in light and dark alike`);
        grounds.push(ground);
        runs++;
        if (problems.length) failed++;
        say(`${problems.length ? "FAIL" : "PASS"}  ${page} @ ${size}, ${scheme}: ${problems.join("; ") || "clean"}`);
      }
    }
  } finally {
    await browser?.close();
    served?.stop();
    api.close();
  }
  say(`${runs - failed} of ${runs} PASS`);
  say(`screenshots: ${shots}`);
  return failed;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  smoke(process.argv[2] ? resolve(process.argv[2]) : DIST).then(
    (failed) => { process.exitCode = failed === 0 ? 0 : 1; },
    (err) => { console.error(`ui-smoke: ${err.message}`); process.exitCode = 2; },
  );
}
