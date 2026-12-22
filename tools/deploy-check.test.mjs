/** `make deploy-check` (#488), run against a LOCAL fixture and nothing else: the committed bundle
 *  served by the real `deploy/Caddyfile` on free ports (`testing/dashboard.mjs`, as
 *  `first-load.test.mjs` serves it), a stub API answering `/health`, `/account/ibkr` and the book's GETs
 *  with the door scenarios' own bodies, and a data directory holding one deploy backup. The tool is
 *  run as the owner runs it — `node tools/deploy-check.mjs`, its exit status read — with `HOST`,
 *  `API_PORT`, `DATA_DIR` and `DIST_DIR` pointing at the fixture, so it never reads the tailnet's
 *  name, never asks the live API and never reads the live tree's backups.
 *
 *  The default tier needs no browser: the fixture as it is passes every check and exits 0, and each
 *  broken fixture fails exactly the checks that guard what was broken. `BROWSER=1` adds the
 *  Chromium tier, one verdict for each page and size: the passing fixture runs with it too, and the
 *  fixtures broken in what only a page can show — a console error and overflow, a non-GET — run in
 *  that tier alone. Run three at a time. */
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
 *  history, whatever New York's hour; references and an account with options, stocks and other.
 *  No `/positions` body: an empty list, as the API serves an empty book. */
function answers() {
  return {
    "/health": { ...scenario("get-health-after-a-sweep-that-worked"), golden_cases: GOLDEN },
    "/monitors": [],
    "/monitors/closes": [],
    "/quotes": scenario("get-quotes-on-an-empty-watchlist-asks-the-provider-nothing"),
    "/positions/values": scenario("get-positions-values-with-nothing-held-asks-the-provider-nothing"),
    "/references": scenario("get-references-reads-each-reference-from-its-own-source"),
    "/positions": [],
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
 *  the page's head, in a copy of the bundle), `front` (Caddyfile text for the front site), `drop`
 *  (paths the stub API refuses, 404), `stale` (an asset served that is not the built one),
 *  `stalePage` (a page served that is not the built one) or `browser` (`BROWSER=1`); `extra` at
 *  the environment. */
async function run({ health = (h) => h, html = "", front = "", drop = [], stale = false, stalePage = false, browser = false, extra = {} } = {}) {
  const body = answers();
  body["/health"] = health(body["/health"]);
  for (const path of drop) delete body[path];
  const api = await stubApi(body);
  let root = DIST, distDir = DIST, copy = null, built = null;
  if (html || stale || stalePage) {
    copy = mkdtempSync(join(tmpdir(), "deploy-check-dist-"));
    cpSync(DIST, copy, { recursive: true });
    if (html) {
      const page = join(copy, "index.html");
      writeFileSync(page, readFileSync(page, "utf8").replace("</head>", `${html}\n</head>`));
    }
    if (stale || stalePage) {
      built = mkdtempSync(join(tmpdir(), "deploy-check-built-"));
      cpSync(DIST, built, { recursive: true });
      // what Caddy serves is not what this tree built: an asset, or the page, altered in the copy served
      if (stale) {
        const asset = readdirSync(join(copy, "assets")).find((f) => f.endsWith(".js"));
        writeFileSync(join(copy, "assets", asset), readFileSync(join(copy, "assets", asset), "utf8") + "\n// not the built file\n");
      } else {
        const page = join(copy, "index.html");
        writeFileSync(page, readFileSync(page, "utf8").replace("</body>", "<!-- not the built page --></body>"));
      }
    }
    root = copy;
    distDir = stale || stalePage ? built : copy;
  }
  const served = await serveDashboard({ root, api: api.port, front });
  const data = mkdtempSync(join(tmpdir(), "deploy-check-data-"));
  const backup = `optionality-ts.db.bak-${localStamp(new Date())}`;
  writeFileSync(join(data, backup), "");
  // a renamed backup is kept for good and is no deploy's: never the newest, whatever its stamp
  writeFileSync(join(data, "optionality-ts.db.bak-pre-thing-99991231-000000"), "");
  writeFileSync(join(data, "optionality-ts.db"), "");
  try {
    const env = {
      HOST: `http://127.0.0.1:${served.port}`, API_PORT: String(api.port), DATA_DIR: data, DIST_DIR: distDir,
      SINCE: "2000-01-01 00:00:00", BROWSER: browser ? "1" : "", ...extra,
    };
    return { ...(await cli(env)), backup, methods: api.methods };
  } finally {
    served.stop();
    await api.close();
    rmSync(data, { recursive: true, force: true });
    if (copy) rmSync(copy, { recursive: true, force: true });
    if (built) rmSync(built, { recursive: true, force: true });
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
  // the summary is the last line, or the one before the screenshots' directory when there is one
  return { out, code, verdicts, shots, lines };
}

const FIXTURES = {
  passing: {},
  "passing, in Chromium": { browser: true },
  "a server whose last sweep failed, with a wrong golden stamp and an asset served without immutable": {
    health: (h) => ({ ...h, monitor: { ...h.monitor, last_sweep_ok: false }, golden_cases: "000000000000" }),
    front: "\theader /opt/assets/main-* {\n\t\tCache-Control \"public, max-age=60\"\n\t\tdefer\n\t}\n",
  },
  "an asset served that is not the built one": { stale: true },
  "a page served that is not the built one": { stalePage: true },
  "an API that refuses /quotes": { drop: ["/quotes"] },
  "an API that refuses the account": { drop: ["/account/ibkr"] },
  "a page that logs a console error and is wider than its viewport, in Chromium": {
    browser: true,
    html: "<script>console.error(\"planted by the test\")</script>"
      + "<style>body::after { content: \"\"; display: block; width: 3000px; height: 1px; }</style>",
  },
  // what the tool must never let through: a write, and a beacon, which a page sends on its own
  "a page that sends a non-GET, in Chromium": {
    browser: true,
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
const HTTP_CHECKS = [
  "health db", "health provider", "health last sweep", "health golden_cases", "api start", "deploy backup",
  "/opt/ cache", "/opt/account cache", "assets immutable", "assets zstd", "assets gzip",
  "bundle matches dist", "api GETs", "account read",
];

describe("the passing fixture, without a browser", () => {
  it("passes every check and exits 0", () => {
    const r = results.passing;
    expect(failing(r), r.out).toEqual([]);
    expect(r.code, r.out).toBe(0);
  });

  it("runs the HTTP checks and none of the browser's, and prints no screenshots", () => {
    const r = results.passing;
    expect(r.verdicts.map((v) => v.name)).toEqual(HTTP_CHECKS);
    expect(r.shots).toBeNull();
    expect(r.lines[0]).not.toContain("pages in Chromium");
    expect(r.lines.at(-1)).toBe(`${HTTP_CHECKS.length} checks: ${HTTP_CHECKS.length} PASS, 0 FAIL, 0 INFO`);
  });

  it("judges the API's start and the backup against SINCE, and picks the deploy's backup, not a renamed one", () => {
    const r = results.passing;
    const seen = (name) => r.verdicts.find((v) => v.name === name).seen;
    expect(seen("api start")).toMatch(/after SINCE 2000-01-01 00:00:00/);
    expect(seen("deploy backup")).toContain(r.backup);
  });

  it("checks the served bytes are the built ones and the API answers the pages' GETs, the account twice", () => {
    const seen = (name) => results.passing.verdicts.find((v) => v.name === name).seen;
    expect(seen("bundle matches dist")).toMatch(/^2 pages and \d+ assets are frontend\/dist's own bytes$/);
    expect(seen("api GETs")).toBe("6 of 6 answered 2xx");
    expect(seen("account read")).toBe("200, 200 in 1 s");
  });

  it("prints the home directory nowhere", () => {
    for (const [name, r] of Object.entries(results)) expect(r.out, name).not.toContain(homedir());
  });

  it("sends nothing but GETs to the API, a page that sends a non-GET included", () => {
    for (const [name, r] of Object.entries(results)) expect(new Set(r.methods), name).toEqual(new Set(["GET"]));
  });
});

describe("the passing fixture, in Chromium", () => {
  it("passes every check and exits 0", () => {
    const r = results["passing, in Chromium"];
    expect(failing(r), r.out).toEqual([]);
    expect(r.code, r.out).toBe(0);
  });

  it("says each HTTP check, one verdict a page and size, and the account cadence once", () => {
    const r = results["passing, in Chromium"];
    const names = r.verdicts.map((v) => v.name);
    // the cadence is timed on the iPhone run and said beside it, before the desk 900 run
    expect(names).toEqual([
      ...HTTP_CHECKS, "book @ desk 1440", "book @ iPhone 13", "account @ desk 1440", "account @ iPhone 13",
      "account @ iPhone 13 · cadence", "account @ desk 900",
    ]);
    expect(r.lines[0]).toContain(", pages in Chromium");
    expect(r.lines.at(-2)).toBe(`${names.length} checks: ${names.length} PASS, 0 FAIL, 0 INFO`);
  });

  it("sees the account page's sections in order and its live line in the run's own verdict", () => {
    const seen = (name) => results["passing, in Chromium"].verdicts.find((v) => v.name === name).seen;
    expect(seen("account @ desk 1440")).toMatch(/^clean, fits 1440px, sections options, stocks, other, live · updated /);
    expect(seen("book @ iPhone 13")).toMatch(/^clean, fits 390px$/);
    expect(seen("account @ iPhone 13 · cadence")).toBe("6 reads of /account/ibkr in 6 s, 4 wanted");
  });

  it("saves a full-page screenshot of each page and size, outside the repository, and prints the directory last", () => {
    const { shots } = results["passing, in Chromium"];
    expect(shots).not.toBeNull();
    expect(shots.startsWith(ROOT)).toBe(false);
    expect(existsSync(shots)).toBe(true);
    expect(readdirSync(shots).sort()).toEqual([
      "account-desk-1440.png", "account-desk-900.png", "account-iphone-13.png", "book-desk-1440.png", "book-iphone-13.png",
    ]);
  });
});

describe("each broken fixture fails exactly the checks that guard what was broken, and the tool exits non-zero", () => {
  const cases = {
    "a server whose last sweep failed, with a wrong golden stamp and an asset served without immutable":
      ["health last sweep", "health golden_cases", "assets immutable"],
    "an asset served that is not the built one": ["bundle matches dist"],
    "a page served that is not the built one": ["bundle matches dist"],
    "an API that refuses /quotes": ["api GETs"],
    "an API that refuses the account": ["account read"],
    "a page that logs a console error and is wider than its viewport, in Chromium": RUNS,
    // the aborted write is logged by the page as a console error, never as a failed request
    "a page that sends a non-GET, in Chromium": RUNS,
  };
  for (const [name, checks] of Object.entries(cases)) {
    it(name, () => {
      const r = results[name];
      expect(failing(r), r.out).toEqual(checks);
      expect(r.code, r.out).not.toBe(0);
    });
  }

  it("names what a Chromium run saw wrong, each fault apart and every run", () => {
    const r = results["a page that logs a console error and is wider than its viewport, in Chromium"];
    for (const name of RUNS) {
      const { seen } = r.verdicts.find((v) => v.name === name);
      expect(seen, name).toContain("console errors:");
      expect(seen, name).toContain("overflow: 3000px wide in");
    }
    const w = results["a page that sends a non-GET, in Chromium"];
    for (const name of RUNS) {
      const { seen } = w.verdicts.find((v) => v.name === name);
      // both, in whichever order Chromium sent them: a fetch and a beacon race
      const aborted = /non-GET aborted: 2: ([^|;]+) \| ([^|;]+)/.exec(seen);
      expect(aborted?.slice(1).sort(), `${name}: ${seen}`)
        .toEqual(["POST /opt/api/monitors", "POST /opt/api/positions"]);
    }
  });
});

describe("with no Chromium to launch", () => {
  it("does not need one for the default tier", async () => {
    const empty = mkdtempSync(join(tmpdir(), "deploy-check-nobrowser-"));
    try {
      const r = await run({ extra: { PLAYWRIGHT_BROWSERS_PATH: empty } });
      expect(failing(r), r.out).toEqual([]);
      expect(r.code, r.out).toBe(0);
      expect(readdirSync(empty)).toEqual([]);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it("fails the browser check saying how to install it, and installs nothing", async () => {
    const empty = mkdtempSync(join(tmpdir(), "deploy-check-nobrowser-"));
    const closed = String(await freePort());
    let shots;
    try {
      // this checkout's own data/, so the header shows a data directory inside the repository by
      // its relative name; nothing here is the live tree's
      const r = await cli({
        PLAYWRIGHT_BROWSERS_PATH: empty, BROWSER: "1", HOST: `http://127.0.0.1:${closed}`, API_PORT: closed,
        DATA_DIR: join(ROOT, "data"),
      });
      shots = r.shots;
      expect(r.lines[0]).toMatch(/, backups in data, pages in Chromium$/);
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
