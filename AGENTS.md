# AGENTS.md

SPX options monitoring service: a JSON API, an alarm engine, a Telegram bot, a React dashboard and
an MCP server for agents (ADR 0026) — read-only unless `MCP_WRITES` lets agents add and edit alarm
rules (ADR 0028), and `MCP_WRITES_POSITIONS` beside it lets them record a holding, correct a close
and correct a holding's quantity (ADR 0029).
**Two launchd agents** serve it, and a third takes its nightly backup, on the owner's
always-on machine, behind one tailnet hostname (ADR 0006):
the API on 127.0.0.1:31415 (`/opt/api`) and `com.optionality.ui` (Caddy serving `frontend/dist`, `/opt`).
Same origin, so no CORS. The machine's bootstrap, reveille (the owner's own repo, run as `rv`; it
replaced `~/recovery.sh`), restores the tailscale serve routes and restarts both agents and the watchers.

**The service is TypeScript (ADR 0009):** `com.optionality.api` runs `backend/src/main.ts` under node,
on `data/optionality-ts.db` — and only it, until the owner switches it: since 2026-11-10 every door
scenario passes and every backend module is ported, so `make use BACKEND=python` passes its guard,
and running it is a drill (`.claude/rules/deploy.md`), the owner's call. Node runs the TypeScript directly, so what is
in the working tree is what runs. The Python
service it replaced, and the run pipeline (strategy and holdings scans), were deleted in
phase 10 (ADR 0014); the `python-before-phase-10` tag keeps them. The Python's own database,
`data/optionality.db`, was frozen at the 2026-10-02 cutover and never opened again — and no longer
sits in `data/` at all: it went into `archive/python-era-20261017.tar.gz` in `BACKUP_DIR` on
2026-10-17, as `pyarch/optionality.db`. There is no rollback.

**The TypeScript domain is canonical** (`typescript/src/domain/`). A Python package, `optionality` in
`python/`, is ported FROM it for notebook use (ADR 0014) and held to it by the golden cases in `testdata/golden/`,
compared exactly. A TypeScript domain fix therefore makes `make test` red until the Python is ported.

**ADR 0021 (accepted 2026-11-09) took the Python to the whole service**: a second backend,
`python-backend/`, that can run the sweep, the alarms, the database, the API and the bot, one backend
at a time, ported module for module and held to the TypeScript at its three doors. Every module has
been ported since 2026-11-10; the TypeScript is the one that runs until the owner switches it, and
neither can place an order.

**Each language has a library and a backend (ADR 0021).** The TypeScript library is `typescript/`,
npm package `optionality` — everything callable with NO service running: the domain, `quotes.ts`, the
vendor clients and their field mappings, the fake IB Gateway, the case builder and the golden stamp.
The backend, `backend/`, is everything that needs Settings, the database, the sweep loop or a way to
deliver, and it reaches the library only by name (`optionality/domain/alarm`, `optionality/quotes`, …),
through `typescript/package.json`'s `exports`. The library imports nothing from the backend, and
`check-boundaries` holds that direction.

## Commands

The detail of each, and why, is in the rule files of the map below.

- **`make check` before every commit**: everything, in one target, about 10 minutes, under the lock of
  **Building issues**. A subset is how a commit passes while something it touched is broken. The browser
  suite is skipped where the page could not have changed; `make check FULL=1` runs it whatever changed.
- One part while working: `make lint`, `make typecheck`, `make check-api`, `make test-lib` (the
  library), `make test-api` (the backend), `make test-ui` (the page), `make test` (the Python only).
- **`make deploy` is the only correct way to land a merge.** The agents run the live tree and Caddy
  serves its `frontend/dist`, so pulling or building there by hand changes the live service.
- `make use BACKEND=ts|python` switches the live backend. Never run it to "try" the Python: a drill is
  the owner's call.
- `make serve` runs the API locally, on a snapshot of the live database with the bot off. Never start
  the service by hand: the live alarm rows tolerate no second writer.
- **Generated, never edited by hand**: `make cases` after a change to the library's domain, a vendor's
  `fields.ts`, the IB Gateway client or its recordings; `make scenarios` after a change to what a door
  answers; `make build-ui` after a change to the page, and `make resolve-ui` when two branches collide
  in `frontend/dist`.
- bun installs (`bun install --frozen-lockfile`, never npm) and Node runs. No dependency's install script
  is trusted without reading what it does.
- uv only, never pip. Python ≥ 3.12, and `.python-version` pins 3.12 — the live service's — so a fresh `uv sync` never builds a venv on a newer one: on 3.14 `test_refuses_a_time_that_never_existed` fails (it reads `24:00:00` as the next midnight), which is the interpreter, not the code. TDD: write the failing test first; the whole codebase was built that way.
- **The TypeScript has no formatter, by decision**: double quotes, semicolons, two-space indent, about 100
  columns, related parameters on one line, comments as hand-wrapped prose. `make format` is the Python's.

What must hold before you open a file:

- **Never edit a migration that has run**, nor `schema/schema-base.sql`. A schema change is a new
  migration AND `schema.sql` AND `rows.ts`, and the Python's.
- The TypeScript is canonical, and a change to it lands with its Python port in the same change.
- Nothing places, modifies, cancels or exercises an order, in either language, until a trading ADR.
- The repository is public: a capture of the live IBKR account is never committed. A recorded gateway
  conversation carries placeholder accounts only.
- No package imports another's source tree, and the library imports nothing from the backend. `vendors/`,
  `engine/` and `entrypoints/` are each reached through one door.

## Map

Before working in an area, read its file in `.claude/rules/`. Claude Code loads it by itself when you open
a matching file under the directory the session started in — NOT for a worktree beside it, which is where
builds run, and not in another tool: there, read it yourself first. New detail goes in these files, not here.

| Working on | Read |
| :- | :- |
| The `Makefile`, `tools/`, lint, installs, the test runs | `checks.md` |
| Deploying, the launchd agents, `make use`, `make serve` | `deploy.md` |
| `testdata/`, golden cases, the IB Gateway recordings, door scenarios | `recorded-cases.md` |
| `typescript/`: the domain and the vendor clients | `typescript-library.md` |
| `backend/`: the sweep, the HTTP API, the bot, the services | `backend.md` |
| The MCP server and its tools, in either backend | `mcp.md` |
| `frontend/`: the book, the account page, the bundle, the browser suite | `frontend.md` |
| `schema/`, a migration, either `db/` | `schema.md` |
| `python/`: the notebook package and its releases | `python-library.md` |
| `python-backend/` (with `backend.md`, which it mirrors) | `python-backend.md` |
| A call to a vendor, polling, the IBKR account, a failing provider | `market-data.md` |
| Alarms, monitors, holdings, combos, Telegram, times, config | `rules-and-holdings.md` |
| Daily samples, closes, valuing out of the session | `samples-and-closes.md` |

## Invariants — user-ratified in design sessions; do not "fix" without asking

The short form. The full text, with every edge case and reason, is in `.claude/rules/`:
`market-data.md`, `rules-and-holdings.md`, `samples-and-closes.md`. Read the one your change
touches; where the two seem to differ, the full text holds.

**Market data**
- Every call for market data is a single bounded one: the sweep, `/quotes`, `/references` (one per
  source), `/positions/values` and each creation probe. The whole watchlist is ONE snapshot per sweep.
- `GET /spreads/quote` (the MCP `spread_quote`) is one bounded batch, shared for 5s and capped at
  `SPREAD_QUOTE_CALLS_PER_30S`, whoever asks. The other live MCP reads are shared for 5s too.
- The IBKR account is the one thing HELD: only while `GET /account/ibkr` is asked, released 90s after
  the last ask. Never read by the sweep, the alarms, the bot, the MCP door or the book; never stored.
- Stored history (samples, closes) and the payoff ask no vendor for anything.
- The book page polls `/quotes` always, and `/positions/values` and `/references` with it except while
  nothing trades, when those two are read once each time they are asked for. New York's session
  decides, nothing else: the page has no mode.
- A row's value and its 🔔 come from the same instant, by the engine's own `isBreached`. The engine
  keeps no cached view of its last batch.
- A failing provider is reported two ways, consecutive failures and failures inside a window; only one
  of the two speaks per sweep.

**Rules and holdings**
- The 🔔 flips truthfully at the EXACT threshold — no value hysteresis. `ALARM_COOLDOWN_SECONDS`
  throttles state-change messages; `ALARM_REPEAT_SECONDS` re-reminds persisting breaches.
  `compare: abs|signed` (signed → negative thresholds legal, exactly 0 never).
- Creation is gated by a live contract-existence probe, strict: it rejects while the Provider is down.
- A rule the engine cannot evaluate is quarantined (disabled, with a notice), NEVER deleted. A price
  rule whose legs have no two-sided quote is HELD: not evaluated, not counted, nothing said.
- A mid is a price only with an ask above zero (`midPrice`), the same for every vendor and language.
- Only expired monitors are ever auto-deleted, after `EXPIRED_RETENTION_DAYS`. No save deletes
  anything. A contract may carry several rules on one field; only an EXACT copy is refused.
- A rule an open holding is using is deleted only by a request that names the holding (`?held=<id>`):
  otherwise 409, and `/unwatch` always refuses it (ADR 0033).
- A holding whose stored row cannot be read never fails the book: the rest are valued, it is listed.
- A holding that ends is CLOSED, not deleted, and no monitor stays linked to it. DELETE is only for one
  recorded by mistake.
- Combos: values and greeks are signed sums under the chosen leg signs, each leg times its `qty`. NO
  partial sums: a missing leg skips the combo. IV is never summed. A combo name means one structure.

**Samples and closes**
- A daily sample is the day's CLOSE and stores a REGULAR session's price only (weekdays 09:30–16:15
  New York). An empty cost never replaces a stored one; a settled row is completed, never changed.
- Watched contracts are sampled the same way (`watch_samples`), and nothing ever deletes those rows.
- Out of the session a holding is valued from its latest close, except in the Curb and overnight, where
  it is valued live if every leg has a two-sided quote. With neither, a dash, never 0.

**Words, Telegram, time and config**
- A **Position** is the stored record of something owned; a **Holding** is that record VALUED.
  "Quote(s)" means live market data everywhere; moomoo's "snapshot" stays out of the API.
- Telegram tables: about 40 monospace characters a row, four columns at most; a new question gets a new
  command, never a fifth column. `<pre>` + `parse_mode: HTML` only for table replies. A rule is written
  in its SHORT form everywhere (`ruleShort`): a price is `value`, the Greeks are `Δ Γ Θ ν`. The page
  alone says `price` for a rule on a price (2026-12-24), until Telegram does too.
- Storage is UTC; display converts via `DISPLAY_TZ`. moomoo's `update_time` is naive US-Eastern and
  means LAST TRADE; `fetched_at` is freshness.
- Behaviour knobs live in `.env`, viewer preferences in cookies. The sweep's interval is the ONE knob in
  the database (ADR 0025); a second is a migration and an ADR. Knobs counted in sweeps keep their TIME.
- The browser sees `/opt/...`, the app `/...`: the bundle is built for its prefix (`UI_BASE`), and
  `ROOT_PATH` tells the API's docs theirs.

## Testing conventions

- **`backend/testing/harness.ts`** (NOT under `src/`, which is the service) — its `harness` injects an
  echo quote fetcher by default, so tests must NEVER reach the real moomoo SDK (it blocks
  indefinitely on dead ports; a missing fake looks like a hung suite). Everything in it is correct
  in a test and a lie in production — a Provider that prices every code asked for, a sweeper that
  has never swept, a bearer token of `"tok"` — and it sat in `src/` beside the modules it fakes,
  loaded by `check-loads` along with them, until #221. **`make check-test-support`** (part of
  `make lint`) refuses any non-test file that imports a `testing/` directory, in any package,
  because a directory's meaning that nothing checks is a convention.
- Bot tests drive `TelegramBot.handleUpdate` directly with a fake API; sweep tests call
  `MonitorSweeper.sweep()` with fake fetchers and senders. Dates in tests are derived from the harness's
  fixed clock (`NOW`, `daysFromNow`), never the real one.

## Workflow & environment

- Branch → PR → the owner merges it, or says "merge #N" and the session orchestrating the build
  merges the commit it reported ready (see **Building issues**). No other agent merges, and nothing
  is pushed to main directly. `make deploy` lands it.
- `.env` is gitignored and holds live Telegram credentials — never commit it or echo its secrets into
  committed files. It is mode 600 (`chmod 600 .env`; set on the live machine on 2026-11-16): it
  holds the bot token, the websocket key and the moomoo account in clear. `data/optionality-ts.db` is live state (watchlist, holdings, their daily samples — the samples
  are the one thing that cannot be re-entered). Two sets of backups, both SQLite's online backup,
  NEVER `cp`: in WAL mode `cp` leaves the write-ahead log behind, so the copy is current only to the
  last checkpoint — 1 row of 500 when measured — and is still valid SQLite, which is what makes it
  dangerous.
  - `make deploy` takes one before every restart and migration, in `data/`, and keeps the last 3
    plus any renamed `optionality-ts.db.bak-pre-<what>-<stamp>` — rename one to keep it for good.
  - `com.optionality.backup` (`make launchd-backup-install`) takes a checked, gzipped one at 06:00
    into `BACKUP_DIR`, keeping 14 nights and the first of each of 12 months. `BACKUP_DIR` is a
    folder in iCloud Drive (`~/Library/Mobile Documents/com~apple~CloudDocs/optionality-backups`),
    which is what takes them off this machine; the Python-era archive is in its `archive/`.
    The same agent then rotates the agents' logs (`make rotate-logs`, `tools/rotate-logs.mjs`):
    each `~/Library/Logs/optionality-*.log` over 10 MB is copied aside gzipped and emptied IN
    PLACE, three copies kept — never renamed, because launchd holds each log open for as long as
    its agent runs. No sudo. Caddy's had reached 54 MB on 2026-11-16.
  - Restore only with `make restore FROM=<file>` (`tools/restore.mjs`): it checks the backup
    (`restore.ts --check`) BEFORE it stops the API, so a bad FROM never costs the service, and
    starts the API again and waits for `/health` whatever happens after the stop. `DRY_RUN=1`
    prints it. A ^C, hang-up or kill between the stop and the start is held, and launchctl and
  `restore.ts` run in a session of their own so the terminal's signals never reach them. Copying a backup over the live file leaves its
    `-wal` beside it, and SQLite replays that old log onto the restored data.
- **`com.optionality.api` runs ONE backend under one label** (ADR 0021, Decision 3): one port, one
  database, one `getUpdates` consumer. `make use BACKEND=ts|python` switches it, never by hand, and it
  refuses a Python that is not wholly ported; `tools/use-backend.mjs` renders the plist, never a hand.
  **A drill** — the Python live for a while, then back — is run when the owner asks and never on a
  schedule. The rest is in `.claude/rules/deploy.md`.
- **OpenD's config is outside the repo and an OpenD upgrade resets it.** The service reaches OpenD
  only over its websocket (`MOOMOO_WS_PORT`, 33333), authenticated by `MOOMOO_WS_KEY` — a secret
  we make up, held in `.env` in clear and in `~/_workspace/OpenD/OpenD.xml` as its MD5
  (`.env.example` shows the lines). OpenD's console `update` rewrites `OpenD.xml` with the stock
  file, which comments out the websocket and the telnet console: on 2026-11-11 the sweep then failed
  for an hour with "OpenD login timed out" while OpenD said "Login successful". After any OpenD
  upgrade, check that something listens on 33333.
- **OpenD's watchdog is not this repository's** (#519). OpenD is the machine's service — this
  service, spx-analyzer and the moomoo_api tools all read through it — so since 2026-12-19 the
  owner's machine bootstrap, reveille, watches it as the launchd agent `local.opend` (every 60s,
  the login account in `~/.config/opend/account`, mode 600). Until then this repository carried it
  as `com.optionality.opend`, with its script, test and make targets; ADR history and
  `docs/cutover.md` still describe that arrangement. The service keeps only its OpenD CLIENT and
  connection settings, and whether OpenD answers is `/health`'s provider check, not a launchd one.
- The Telegram bot token allows ONE `getUpdates` consumer: never run two service instances against it, and
  avoid external `getUpdates` curls while the service runs.

## Building issues

Issues are filed, built, merged and deployed through the `relay` skills (`file-issue`,
`build-issue`; from juchengquan/claude-osprey). The values below are this repository's; the
procedure is the skills'.

- **Check:** `make check`, on exactly the committed tree.
- **Extra tests:** `bun run --cwd frontend test` (the jsdom suite), 1 run. (It was 3 in a row until
  2026-12-22, for load flakes that #496 fixed.)
- **Worktree setup:** `bun install --frozen-lockfile`; `uv sync --all-packages --locked -q`.
- **Protected paths:** `~/_repository/optionality`, the live tree: Caddy serves its `frontend/dist`
  and the API runs its code. Only `make deploy` moves it; never build, pull or fast-forward there.
  (During a fast-track round Caddy serves the round's build instead.)
- **Generated files:** `testdata/golden/`, the vendor field corpus (`testdata/vendors/*-fields.json`
  and `testdata/vendors/ibkr-gateway/expected/`; the recordings beside them are inputs) and the
  golden stamps (`typescript/src/golden.ts`, `python/src/optionality/_ported.py`) via `make cases`;
  `testdata/scenarios/`, `schema/api/` and `docs/mcp-tools.md` via `make scenarios`; `frontend/dist` via
  `make build-ui`, and on a conflict `make resolve-ui`. Never by hand.
- **Must change together:** the TypeScript backend (`backend/`) and the Python backend
  (`python-backend/`); the library (`typescript/`) and its Python port (`python/`), held together
  by the golden cases; and the door scenarios both backends replay.
- **Heavy areas:** the sweep (`backend/src/engine/sweeper.ts` and its port); the samples
  (`backend/src/db/queries/samples.ts`, `watch-samples.ts` and their ports); the schema
  (`schema/`, every migration); the deploy tooling (the `Makefile`'s deploy, use and launchd rules,
  `deploy/`, `tools/use-backend.mjs`, `tools/deploy.test.mjs`).
- **Hard rules** (they bind every builder and reviewer; the orchestrating session itself merges and
  deploys, but only on the owner's word):
  > No requests to 127.0.0.1:31415 (at most GET, and prefer none); the live database only through
  > `sqlite3 -readonly`. Never `pgrep -f`/`pkill` — wait on your own jobs by PID or file. Never
  > `make deploy`, `make use` or `launchctl`. Never merge or push to main. Never echo `.env`.
- **Max parallel builds:** 3. A build holds its slot until its gate is green on its own head, or it
  stops, fails or merges.
- **Heavy checks:** one heavy run on the machine at a time, whoever starts it (the owner's rule,
  2026-12-17: uncapped suites side by side took the load to 43). Every `make check`, and every run
  of more than one test file, takes the shared lock in the same shell and releases it on exit:
  `until mkdir /tmp/optionality-gate.lock 2>/dev/null; do sleep 15; done; trap 'rmdir /tmp/optionality-gate.lock' EXIT`.
  A lock left behind by a run that died is removed only after checking no run holds it.
- **Review extras:** when the PR adds a migration, run it on an online backup of the live database
  (`node backend/tools/backup/backup.ts <live db> <scratch copy>`, never `cp`; the one exception to
  reading the live database only through `sqlite3 -readonly`) in BOTH backends, and compare every
  row before and after.
- **Fast track (`iterate-live`):** the page only (`frontend/`). In a round the owner has opened, the
  orchestrating session may run *Go live* and reload `com.optionality.ui`, and no other agent, and
  commits there need the *smoke check*, not `make check`, until exit. The API, the alarms, the
  database and `make deploy`'s tree are never touched by it. The commands of the next three, and
  what a deploy during a round does, are in `.claude/rules/deploy.md` under **A fast-track round**.
  In a round, one background builder, kept for the whole round, builds each request in turn. The main
  session passes on the owner's words and screenshots, checks the pictures and goes live. It builds
  only one-line tweaks itself.
- **Backup:** once, when a round opens (a page build writes no data): `make deploy-backup` in the
  deploy tree, renamed `bak-pre-fast-track-<stamp>` so no deploy prunes it; whole when SQLite's
  `integrity_check` prints `ok` and it holds as many `positions` as the live database.
- **Smoke check:** type-check and build with `VITE_BASE=/opt/`, then open the book and the account
  page from that build, served under `/opt/`, in Chromium, phone and desk, light and dark, on stub
  data: no console error, nothing sideways.
- **Go live:** build in the round's worktree into `~/_repository/optionality-live/<sha>`, and point the
  link `~/_repository/optionality-live/current` at it, which `com.optionality.ui` serves during a
  round; `/opt/` and `/opt/account` on the tailnet address must return `current/index.html`'s bytes.
  Back: point `current` at the build before; from a round's first update, serve the deploy tree
  again. The deploy tree again: as the rule file says.
- **Deploy:** from `~/_repository/optionality`, `make deploy`; then the command its last line
  prints on success, `next: make deploy-check SINCE="<when the deploy began>"` with that time filled
  in (#493; a failed deploy prints none) — `tools/deploy-check.mjs`, #488 — read-only, one PASS or FAIL
  line per check, non-zero when any fails, and show what it printed. By default it is plain HTTP, no
  browser (a couple of seconds), and checks what is no longer done by hand:
  - `/health`: db, provider, last sweep ok, and `golden_cases` equal to `typescript/src/golden.ts`;
  - the API's start time (the process listening on 31415) later than `SINCE`, and the newest
    `data/optionality-ts.db.bak-<stamp>` (without `SINCE` both are printed, not judged);
  - on the real tailnet URL (its name read from `tailscale status --json`, never printed): `no-store`
    on both pages, `immutable` on every asset they name, zstd and gzip each when asked for, and
    the decoded pages and assets byte for byte the files `frontend/dist` in the tree holds — the
    live build is the tested build;
  - the API answering the pages' GETs 2xx (the book's and `/account/ibkr`, the account read twice
    a second apart).

  `make deploy-check SINCE="…" BROWSER=1` adds the rendering tier in Chromium (every non-GET request
  aborted), about 15 s in all: each page at desk 1440 and on the iPhone 13 profile (the account page
  at desk 900 too) as ONE verdict a run — console errors, failed requests, API answers outside
  2xx, horizontal overflow, each page none of the other's code, and the account page's sections in
  order and its live line — the account page's 1 s reads timed once, on the iPhone run, and a
  full-page screenshot of each in a temporary directory it prints last — read them.

  By hand still, for a migration: `pragma table_info` of what changed, every row survived, and
  `pragma integrity_check`. A separate target, never a step of `make deploy`: a failed check after
  the tree has moved is not a failed deploy, and what to do about it is the owner's call. A live
  run does to the service what a person opening the two pages does: each `/account/ibkr` read
  holds the IB account watch (released 90 s after the last read), and the book's `/quotes` shares
  the moomoo budget the sweep does. It installs nothing (with `BROWSER=1` and no Chromium that
  tier FAILs saying to run `make playwright-chromium`), and prints neither the tailnet's name nor
  the home directory. `HOST`, `API_PORT`, `DATA_DIR` and `BROWSER` are read only from make's
  command line.

  A change to live data is the owner's call each time: the named backup is
  `data/optionality-ts.db.bak-pre-<what>-<stamp>`, kept for good.
- **Sign-off:** commits end with the attribution lines the session gives; PR bodies end with the
  "🤖 Generated with [Claude Code](https://claude.com/claude-code)" line.
