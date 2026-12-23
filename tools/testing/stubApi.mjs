/** The stub API the page tests' own made-up book and account are served from: every read the page
 *  makes, answered from `frontend/src/testing/`'s fixtures, a 404 for any other, and no write but the
 *  draft payoff, which is a read sent as a POST.
 *
 *  Shared by the fast track's smoke check (`ui-smoke.mjs`) and the demo page's API (`demo-api.mjs`),
 *  because both are the page on made-up data and neither may reach the service: this file is under
 *  `testing/`, which `check-test-support` keeps out of everything the service runs.
 *
 *  `now`: a Date, or a function of none returning one, stamps every time the page prints (`fetched_at`,
 *  `last_sweep_at`, `read_at`, `updated_at`) with that instant, so a demo left running for days reads
 *  as live rather than as weeks stale. Left out, the fixtures' own times stand, as a test wants them.
 */
import { createServer } from "node:http";

import { ACCOUNT } from "../../frontend/src/testing/account.ts";
import { HOLDINGS, MONITORS, payoffAnswer, QUOTES, samplesAnswer, volAnswer, watchSamplesAnswer } from "../../frontend/src/testing/ownerBook.ts";

const SWEPT = "2026-11-10 23:14:05+08:00";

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

/** A time as the service writes it in its display zone (Asia/Singapore, `+08:00`): no zone database
 *  needed for a fixed offset, and the page parses what it always gets. */
function stamp(at) {
  const local = new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
  return `${local}+08:00`;
}

/** Every string the page prints as a time, set to `at`; everything else as it is. */
const TIMES = new Set(["fetched_at", "last_sweep_at", "read_at", "updated_at"]);
function restamp(body, at) {
  if (Array.isArray(body)) return body.map((b) => restamp(b, at));
  if (body && typeof body === "object") {
    return Object.fromEntries(Object.entries(body).map(([k, v]) =>
      [k, TIMES.has(k) && typeof v === "string" ? at : restamp(v, at)]));
  }
  return body;
}

/** The stub API listening on `port` (0: any free one), on loopback only. Resolves with its `port`
 *  and `close()`, which ends it. */
export async function stubApi({ now = null, port = 0 } = {}) {
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0];
    const read = payoffAnswer(path) ?? (req.method === "GET"
      ? samplesAnswer(path) ?? volAnswer(path) ?? watchSamplesAnswer(path) ?? LISTS[path] ?? null : null);
    const at = now === null ? null : stamp(typeof now === "function" ? now() : now);
    res.writeHead(read === null ? 404 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(read === null
      ? { detail: `the stub API serves no ${req.method} ${path}` }
      : at === null ? read : restamp(read, at)));
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}
