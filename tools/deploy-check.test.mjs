/** `make deploy-check` (#488), run against a LOCAL fixture and nothing else: the committed bundle
 *  served by the real `deploy/Caddyfile` on free ports (`testing/dashboard.mjs`, as
 *  `first-load.test.mjs` serves it), a stub API answering `/health`, `/account/ibkr` and the book's GETs
 *  with the door scenarios' own bodies, and a data directory holding one deploy backup. The tool is
 *  run as the owner runs it — `node tools/deploy-check.mjs`, its exit status read — with `HOST`,
 *  `API_PORT` and `DATA_DIR` pointing at the fixture, so it never reads the tailnet's name, never
 *  asks the live API and never reads the live tree's backups.
 *
 *  Four runs: the fixture as it is, where every check passes, and three broken fixtures, where
 *  exactly the checks that guard what was broken fail and the tool exits non-zero. One carries the
 *  three server faults (a failed last sweep, a wrong golden stamp, an asset without immutable), one
 *  the page's console error and overflow, and one a write the page sends, kept apart because it
 *  makes console errors of its own. So each check is shown failing, though no longer with no other
 *  fault beside it: a run opens Chromium for five
 *  pages and waits six seconds on each account page, and seven of them were most of `test-tools`.
 *  Run three at a time. */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { backupTime, hostOf, judgeSince, newestBackup, parseLstart, parseSince, reporter, scrubber, summary } from "./deploy-check.mjs";
import { freePort } from "./testing/dashboard.mjs";
import { DIST, ROOT, serveDashboard } from "./testing/dashboard.mjs";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 300_000 });

const GOLDEN = /GOLDEN_CASES = "([0-9a-f]+)"/.exec(readFileSync(join(ROOT, "typescript/src/golden.ts"), "utf8"))[1];
const scenario = (name) =>
  JSON.parse(readFileSync(join(ROOT, "testdata/scenarios/http", `${name}.json`), "utf8")).expect.response.body;

/** What the stub API answers: the door scenarios' bodies, so the page draws what the real API
 *  serves. An empty book — no rule and no holding — so no page asks for a rule's or a holding's
 *  history, whatever New York's hour; references and an account with options, stocks and other. */
function answers() {
  return {
    "/health": { ...scenario("get-health-after-a-sweep-that-worked"), golden_cases: GOLDEN },
    "/monitors": [],
    "/monitors/closes": [],
    "/quotes": scenario("get-quotes-on-an-empty-watchlist-asks-the-provider-nothing"),
    "/positions/values": scenario("get-positions-values-with-nothing-held-asks-the-provider-nothing"),
    "/references": scenario("get-references-reads-each-reference-from-its-own-source"),
    "/account/ibkr": scenario("get-account-ibkr-answers-the-account-stocks-and-options-apart-and-the-rest-under-other"),
  };
}

/** The stub API on a free port: every request's method kept, an unknown path a 404. */
function stubApi(body) {
  const methods = [];
  const server = createServer((req, res) => {
    methods.push(req.method);
    const path = req.url.split("?")[0];
    const found = req.method === "GET" && Object.hasOwn(body, path);
    res.writeHead(found ? 200 : 404, { "Content-Type": "application/json" });
    res.end(JSON.stringify(found ? body[path] : { detail: "Not Found" }));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    port: server.address().port, methods, close: () => new Promise((r) => server.close(r)),
  })));
}

const stamp = (d) => d.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
const localStamp = (d) => stamp(new Date(d.getTime() - d.getTimezoneOffset() * 60_000));

/** One run of the tool against a fixture broken by `health` (the stub's /health), `html` (put in
 *  the page's head, in a copy of the bundle) or `front` (Caddyfile text for the front site). */
async function run({ health = (h) => h, html = "", front = "" } = {}) {
  const body = answers();
  body["/health"] = health(body["/health"]);
  const api = await stubApi(body);
  let root = DIST, copy = null;
  if (html) {
    copy = mkdtempSync(join(tmpdir(), "deploy-check-dist-"));
    cpSync(DIST, copy, { recursive: true });
    const page = join(copy, "index.html");
    writeFileSync(page, readFileSync(page, "utf8").replace("</head>", `${html}\n</head>`));
    root = copy;
  }
  const served = await serveDashboard({ root, api: api.port, front });
  const data = mkdtempSync(join(tmpdir(), "deploy-check-data-"));
  const backup = `optionality-ts.db.bak-${localStamp(new Date())}`;
  writeFileSync(join(data, backup), "");
  // a renamed backup is kept for good and is no deploy's: never the newest, whatever its stamp
  writeFileSync(join(data, "optionality-ts.db.bak-pre-thing-99991231-000000"), "");
  writeFileSync(join(data, "optionality-ts.db"), "");
  try {
    const env = { HOST: `http://127.0.0.1:${served.port}`, API_PORT: String(api.port), DATA_DIR: data, SINCE: "2000-01-01 00:00:00" };
    return { ...(await cli(env)), backup, methods: api.methods };
  } finally {
    served.stop();
    await api.close();
    rmSync(data, { recursive: true, force: true });
    if (copy) rmSync(copy, { recursive: true, force: true });
  }
}

/** `node tools/deploy-check.mjs` with `env` added: what it printed, its exit status, its verdicts,
 *  and its screenshots' directory (printed with the home directory as `~`). */
async function cli(env) {
  const child = spawn(process.execPath, [join(ROOT, "tools/deploy-check.mjs")], {
    env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (b) => { out += b; });
  child.stderr.on("data", (b) => { out += b; });
  const code = await new Promise((resolve) => child.on("close", resolve));
  const lines = out.trim().split("\n");
  const verdicts = lines.map((l) => /^(PASS|FAIL|INFO)  (.+?): (.*)$/.exec(l)).filter(Boolean)
    .map(([, verdict, name, seen]) => ({ verdict, name, seen }));
  const shots = /^screenshots: (.+)$/.exec(lines.at(-1))?.[1]?.replace(/^~(?=\/)/, homedir()) ?? null;
  return { out, code, verdicts, shots, lines };
}

const FIXTURES = {
  passing: {},
  "a server whose last sweep failed, with a wrong golden stamp and an asset served without immutable": {
    health: (h) => ({ ...h, monitor: { ...h.monitor, last_sweep_ok: false }, golden_cases: "000000000000" }),
    front: "\theader /opt/assets/main-* {\n\t\tCache-Control \"public, max-age=60\"\n\t\tdefer\n\t}\n",
  },
  "a page that logs a console error and is wider than its viewport": {
    html: "<script>console.error(\"planted by the test\")</script>"
      + "<style>body::after { content: \"\"; display: block; width: 3000px; height: 1px; }</style>",
  },
  // what the tool must never let through: a write, and a beacon, which a page sends on its own
  "a page that sends a non-GET": {
    html: "<script>fetch(\"/opt/api/monitors\", { method: \"POST\", body: \"{}\" }).catch(() => {});"
      + " navigator.sendBeacon(\"/opt/api/positions\", \"{}\");</script>",
  },
};

const results = {};

beforeAll(async () => {
  const queue = Object.entries(FIXTURES);
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await run(next[1]);
  };
  await Promise.all([worker(), worker(), worker()]);
});

afterAll(() => {
  for (const r of Object.values(results)) if (r.shots?.startsWith(tmpdir())) rmSync(r.shots, { recursive: true, force: true });
});

const failing = (r) => r.verdicts.filter((v) => v.verdict === "FAIL").map((v) => v.name);
const RUNS = ["book @ desk 1440", "book @ iPhone 13", "account @ desk 1440", "account @ iPhone 13", "account @ desk 900"];

describe("the passing fixture", () => {
  it("passes every check and exits 0", () => {
    const r = results.passing;
    expect(failing(r), r.out).toEqual([]);
    expect(r.code, r.out).toBe(0);
  });

  it("says every check the issue lists", () => {
    const names = results.passing.verdicts.map((v) => v.name);
    expect(names).toEqual(expect.arrayContaining([
      "health db", "health provider", "health last sweep", "health golden_cases", "api start", "deploy backup",
      "/opt/ cache", "/opt/account cache", "assets immutable", "assets zstd", "assets gzip",
    ]));
    for (const run of RUNS) {
      for (const check of ["console errors", "failed requests", "non-GET aborted", "API answers", "overflow"]) {
        expect(names, `${run} · ${check}`).toContain(`${run} · ${check}`);
      }
    }
    for (const run of RUNS.filter((r) => r.startsWith("book"))) expect(names).toContain(`${run} · no Account code`);
    for (const run of RUNS.filter((r) => r.startsWith("account"))) {
      for (const check of ["no Next code", "sections", "live line", "cadence"]) expect(names).toContain(`${run} · ${check}`);
    }
  });

  it("judges the API's start and the backup against SINCE, and picks the deploy's backup, not a renamed one", () => {
    const r = results.passing;
    const seen = (name) => r.verdicts.find((v) => v.name === name).seen;
    expect(seen("api start")).toMatch(/after SINCE 2000-01-01 00:00:00/);
    expect(seen("deploy backup")).toContain(r.backup);
  });

  it("sees the account page's sections in order and its live line", () => {
    const seen = (name) => results.passing.verdicts.find((v) => v.name === name).seen;
    expect(seen("account @ desk 1440 · sections")).toBe("options, stocks, other");
    expect(seen("account @ desk 1440 · live line")).toMatch(/^live · updated /);
  });

  it("saves a full-page screenshot of each page and size, outside the repository, and prints the directory last", () => {
    const { shots } = results.passing;
    expect(shots).not.toBeNull();
    expect(shots.startsWith(ROOT)).toBe(false);
    expect(existsSync(shots)).toBe(true);
    expect(readdirSync(shots).sort()).toEqual([
      "account-desk-1440.png", "account-desk-900.png", "account-iphone-13.png", "book-desk-1440.png", "book-iphone-13.png",
    ]);
  });

  it("ends by counting each verdict apart", () => {
    expect(results.passing.lines.at(-2)).toBe("50 checks: 50 PASS, 0 FAIL, 0 INFO");
  });

  it("prints the home directory nowhere", () => {
    for (const [name, r] of Object.entries(results)) expect(r.out, name).not.toContain(homedir());
  });

  it("sends nothing but GETs to the API, a page that sends a non-GET included", () => {
    for (const [name, r] of Object.entries(results)) expect(new Set(r.methods), name).toEqual(new Set(["GET"]));
  });
});

describe("each broken fixture fails exactly the checks that guard what was broken, and the tool exits non-zero", () => {
  const cases = {
    "a server whose last sweep failed, with a wrong golden stamp and an asset served without immutable":
      ["health last sweep", "health golden_cases", "assets immutable"],
    "a page that logs a console error and is wider than its viewport": RUNS.flatMap((r) => [`${r} · console errors`, `${r} · overflow`]),
    // the aborted write is logged by the page as a failed load: a console error, never a failed request
    "a page that sends a non-GET": RUNS.flatMap((r) => [`${r} · console errors`, `${r} · non-GET aborted`]),
  };
  for (const [name, checks] of Object.entries(cases)) {
    it(name, () => {
      const r = results[name];
      expect(failing(r), r.out).toEqual(checks);
      expect(r.code, r.out).not.toBe(0);
    });
  }
});

describe("with no Chromium to launch", () => {
  it("fails the browser check saying how to install it, and installs nothing", async () => {
    const empty = mkdtempSync(join(tmpdir(), "deploy-check-nobrowser-"));
    const closed = String(await freePort());
    let shots;
    try {
      // this checkout's own data/, so the header shows a data directory inside the repository by
      // its relative name; nothing here is the live tree's
      const r = await cli({ PLAYWRIGHT_BROWSERS_PATH: empty, HOST: `http://127.0.0.1:${closed}`, API_PORT: closed, DATA_DIR: join(ROOT, "data") });
      shots = r.shots;
      expect(r.lines[0]).toMatch(/, backups in data$/);
      expect(r.out).not.toContain(homedir());
      expect(r.verdicts.find((v) => v.name === "browser")?.seen, r.out).toMatch(/^Playwright's Chromium would not launch; run `make playwright-chromium`/);
      expect(r.code).toBe(1);
      expect(readdirSync(empty)).toEqual([]);
    } finally {
      // in the finally, so a failed assertion leaves no screenshot directory behind either
      if (shots?.startsWith(tmpdir())) rmSync(shots, { recursive: true, force: true });
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("the judgments, without a fixture", () => {
  it("reads the tailnet's name from `tailscale status --json`, without the trailing dot", () => {
    expect(hostOf({ Self: { DNSName: "box.example-tailnet.ts.net." } })).toBe("box.example-tailnet.ts.net");
    expect(() => hostOf({ Self: {} })).toThrow(/DNSName/);
  });

  it("never prints the dashboard's host or the home directory, whatever an error says, and counts each verdict", () => {
    const lines = [];
    const { report, tally } = reporter((l) => lines.push(l), scrubber("box.example-tailnet.ts.net", "/Users/someone"));
    report("FAIL", "book @ desk 1440 · failed requests", "page.goto: net::ERR_FAILED at https://box.example-tailnet.ts.net/opt/");
    report("FAIL", "browser", "Executable doesn't exist at /Users/someone/Library/Caches/ms-playwright/chromium");
    report.pass(true, "assets zstd", "9 of 9");
    report("INFO", "api start", "not judged");
    expect(lines).toEqual([
      "FAIL  book @ desk 1440 · failed requests: page.goto: net::ERR_FAILED at https://<host>/opt/",
      "FAIL  browser: Executable doesn't exist at ~/Library/Caches/ms-playwright/chromium",
      "PASS  assets zstd: 9 of 9",
      "INFO  api start: not judged",
    ]);
    expect(tally).toEqual({ PASS: 1, FAIL: 2, INFO: 1 });
    expect(summary(tally)).toBe("4 checks: 1 PASS, 2 FAIL, 1 INFO");
  });

  it("reads SINCE as the machine's local time, and refuses what is not one", () => {
    expect(parseSince("2026-11-30 10:00:00").getTime()).toBe(new Date(2026, 10, 30, 10, 0, 0).getTime());
    expect(parseSince("2026-11-30 10:00").getTime()).toBe(new Date(2026, 10, 30, 10, 0, 0).getTime());
    expect(() => parseSince("yesterday")).toThrow(/SINCE/);
  });

  it("reads ps's lstart and a backup's stamp as local times", () => {
    expect(parseLstart("Mon Nov 30 10:00:05 2026").getTime()).toBe(new Date(2026, 10, 30, 10, 0, 5).getTime());
    expect(parseLstart("Mon Nov  2 09:01:00 2026").getTime()).toBe(new Date(2026, 10, 2, 9, 1, 0).getTime());
    expect(backupTime("optionality-ts.db.bak-20261130-100005").getTime()).toBe(new Date(2026, 10, 30, 10, 0, 5).getTime());
  });

  it("judges a time against SINCE only when SINCE is given, and fails one before it", () => {
    const since = new Date(2026, 10, 30, 10, 0, 0);
    expect(judgeSince(new Date(2026, 10, 30, 10, 0, 1), since).verdict).toBe("PASS");
    expect(judgeSince(new Date(2026, 10, 30, 9, 59, 59), since).verdict).toBe("FAIL");
    expect(judgeSince(new Date(2026, 10, 30, 9, 0, 0), null).verdict).toBe("INFO");
  });

  it("takes the newest deploy backup by its stamp, never a renamed one", () => {
    expect(newestBackup([
      "optionality-ts.db", "optionality-ts.db.bak-20261129-100000", "optionality-ts.db.bak-20261130-090000",
      "optionality-ts.db.bak-pre-thing-20261201-000000", "optionality-ts.db.bak-20261128-235959",
    ])).toBe("optionality-ts.db.bak-20261130-090000");
    expect(newestBackup(["optionality-ts.db"])).toBeNull();
  });
});
