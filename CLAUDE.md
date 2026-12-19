# CLAUDE.md

SPX options monitoring service: a JSON API, an alarm engine, a Telegram bot, a React dashboard and
an MCP server for agents (ADR 0026) — read-only unless `MCP_WRITES` lets agents add and edit alarm
rules (ADR 0028), and `MCP_WRITES_POSITIONS` beside it lets them record a holding and correct a close
(ADR 0029).
**Two launchd agents** serve it, and a third watches what it depends on, on the owner's
always-on machine, behind one tailnet hostname (ADR 0006):
the API on 127.0.0.1:31415 (`/opt/api`) and `com.optionality.ui` (Caddy serving `frontend/dist`, `/opt`).
Same origin, so no CORS. The machine's bootstrap, reveille (the owner's own repo, run as `rv`; it
replaced `~/recovery.sh`), restores the tailscale serve routes and restarts both agents and the watchers.

**The service is TypeScript (ADR 0009):** `com.optionality.api` runs `backend/src/main.ts` under node,
on `data/optionality-ts.db` — and only it, until the owner switches it: since 2026-11-10 every door
scenario passes and every backend module is ported, so `make use BACKEND=python` passes its guard,
and running it is a drill (below), the owner's call. Node runs the TypeScript directly, so what is
in the working tree is what runs. The Python
service it replaced, and the run pipeline (strategy and holdings scans), were deleted in
phase 10 (ADR 0014); the `python-before-phase-10` tag keeps them. The Python's own database,
`data/optionality.db`, was frozen at the 2026-10-02 cutover and never opened again — and no longer
sits in `data/` at all: it went into `archive/python-era-20261017.tar.gz` in `BACKUP_DIR` on
2026-10-17, as `pyarch/optionality.db`. There is no rollback.

**The TypeScript domain is canonical** (`typescript/src/domain/`). A Python package, `optionality` in
`python/`, is ported FROM it for notebook use (ADR 0014) and held to it by the golden cases in `testdata/golden/`,
compared exactly. A TypeScript domain fix therefore makes `make test` red until the Python is ported.

**ADR 0021 (accepted 2026-11-09, being built) takes the Python to the whole service**: a second
backend that can run the sweep, the alarms, the database, the API and the bot, one backend at a
time, ported module for module and held to the TypeScript at its three doors. It is built in six
phases, and each phase updates this file when it lands, so everything below describes what exists
today. Until a phase says otherwise, nothing here changes: the TypeScript is the only backend, and
the read-only property below still holds for the only code that runs.

**Each language has a library and a backend (ADR 0021).** The TypeScript library is `typescript/`,
npm package `optionality` — everything callable with NO service running: the domain, `quotes.ts`, the
vendor clients and their field mappings, the fake IB Gateway, the case builder and the golden stamp.
The backend, `backend/`, is everything that needs Settings, the database, the sweep loop or a way to
deliver, and it reaches the library only by name (`optionality/domain/alarm`, `optionality/quotes`, …),
through `typescript/package.json`'s `exports`. The library imports nothing from the backend, and
`check-boundaries` holds that direction.

## Commands

- **`make check` before every commit** — everything, in one target, and it passes in any timezone, and on
  a capped machine: every vitest run uses at most two workers (the browser suite one tab per instance, two
  in all), `VITEST_MAX_WORKERS` overriding, because uncapped suites side by side took the load to 43
  on 2026-12-17 — which made it about 10 minutes where it was 5½. And it passes in any timezone:
  every suite that reads a clock is pinned to `TZ=UTC` (the library's, the backend's and the
  frontend's vitest configs, the Python suite, and the case generator), because the frontend's was
  not and the gate was green only at +08. The browser
  suite is checked zone-independent instead — `env` would not reach its Chromium. Targets, in the
  order they run: lint first and alone, then TWO LANES side by side. The Python lane is `make test`,
  the Python suites (the library's, then the Python backend's), started in the background — one
  core, about a minute and a half, reading nothing the other lane writes — so it costs the wall clock
  nothing and the machine one busy core, the vitest cap untouched. The JavaScript lane is
  `check-js`, in front, in order: `check-workspace-links`, typecheck, `check-api`, `check-cases`,
  `check-scenarios`, `test-tools` (the repo-wide `tools/`, which no
  workspace's suite covers; since #483 it needs Playwright's Chromium, which its prerequisite
  `playwright-chromium` installs, and caddy, on PATH or as `CADDY_BIN`), the library suite (`test-lib`), the API suite, both UI suites,
  `check-ui` and `check-opend`. The Python lane writes to its own log — one fixed path per checkout
  under `$TMPDIR`, overwritten each run and printed first — shown whole when it fails and its summary
  lines when it passes; either lane failing fails the check once both have ended, and ^C, or a TERM
  to make alone, stops both at once (the `check` rule says how). This list went stale twice
  without a gate noticing, and it is worth knowing why:
  `check-make-targets` checks that every backticked invocation names a rule that EXISTS, never that a
  documented SET is complete, so a target added to the `check` or `check-js` rule is nobody's job to
  write down here. Running a subset is how a commit passes while something it touched is broken: `make test`
  alone is only the Python (every golden case, reproduced exactly, then `python-backend/`'s suite
  but its three lines, which only `check-py-backend` runs, so `make check` runs each once), each
  run listing its 20 slowest tests (`--durations=20`).
  **The one written exception: the browser suite runs only where the page could have changed**
  (the owner, 2026-12-18). In `check-js` "both UI suites" is the jsdom suite always and
  `test-ui-layout-if-page-changed`, which runs `test-ui-layout` when `tools/page-changed.mjs` finds
  a page file in the branch's difference from its merge-base with `origin/main`, the working tree
  included (staged, unstaged, untracked): anything under `frontend/`, the root `package.json`,
  `bun.lock`, `bunfig.toml`, any vitest, Vite or Playwright config, ANY change to the `Makefile` (no
  line reliably scopes the suite's target), and the three files outside `frontend/` the page reaches:
  `backend/src/schemas/sources.ts` (its one runtime import from the backend), `backend/package.json`
  (whose `exports` resolve it) and `tsconfig.base.json`. A backend, Python, tools or docs change
  cannot move the page's layout, and this suite is the check's slowest. It still runs in full on
  every frontend change, on main itself (HEAD at `origin/main`, or no commits beyond it — so the
  check after each merge runs it), with `FULL=1` (`make check FULL=1`), and on any doubt: no
  `origin/main`, a shallow clone, a detached HEAD, the script failing. A skip prints one line saying
  so and since which merge-base; `make test-ui-layout` and `make test-ui` always run it. Nothing
  else relies on the check running it: `make deploy` and `deploy-verify` run no `make check`,
  `py-release.mjs`' `make check` runs it in full at `py-tag` (on main), and the merge check runs at a
  detached merge commit.
  `make lint` is ruff over both Python packages (`check`, and `format --check`: `make format` is
  what fixes it) plus the scripts its rule names — `check-boundaries`, `check-test-support`,
  `check-seams` (the seams in its `SEAMS` table: the backend's `vendors/` and the library's,
  `engine/`, `entrypoints/`), `check-module-map`, `check-make-targets`, `check-served-root` — and
  `check-py-backend`, the Python backend's three lines (ADR 0021): it imports only the library's
  public modules, it names no order call or class outside a `trading/` that does not exist
  (the library holds itself to the second with no door at all, in its own suite), and it keeps
  `check-seams`' seams, which reads no Python: `vendors/` and the library's clients behind it,
  `engine/`, `entrypoints/`.
  `check-module-map` holds the same backend module for module: every TypeScript backend module has
  its Python port or a reason in the tool's table, landed in the same change (lockstep, ADR 0021);
  the first port's backlog emptied on 2026-11-10 and was deleted. The first:
  no package imports another's source tree, only its package.json `exports` (`backend` for `AppType`,
  `backend/schemas` for the input schemas, `optionality/...` for the library; ADR 0014) — and its
  `DEPENDS` says which may import which BY NAME at all: the library nothing, the backend the library,
  the frontend the backend (ADR 0021). A published name passes the first rule, so without the second
  the library could import the service. `make format` formats the Python only.
  **The Python is one uv workspace** (ADR 0021): the root `pyproject.toml` (virtual, no package of
  its own) with members `python/` and `python-backend/`, one root `uv.lock` and one root `.venv`.
  `python/pyproject.toml` must stay self-contained — notebooks build it alone from its subdirectory.
- **The TypeScript has no formatter, by decision** (2026-10-17). Prettier and Biome were measured
  against this code with its own settings: both rewrote about 120 of 143 files, nearly all of it
  exploding the compact parameter lists below one-per-line, and Prettier dropped grouping
  parentheses that carry meaning (`(s - t) + x` in `pySum`). The style is consistent without one —
  keep it: **double quotes, semicolons, two-space indent, about 100 columns, related parameters on
  one line**, comments as hand-wrapped prose. `.editorconfig` holds the mechanical part. Workspace
  package names are their directory names (`backend`, `frontend`), with ONE exception: the library's
  directory is `typescript/` and its package is `optionality` — the Python library's name too —
  because `typescript` is the compiler's own npm name (ADR 0021). The install links it from the
  workspace (`node_modules/optionality -> ../typescript`), never from the public registry, which
  has a package of the same name (1.2.1 when measured on 2026-11-09) — and since that held only
  because the installer behaved, **`make check-workspace-links`** (in `make check`, and in `make
  deploy` before any restart) refuses any workspace name that resolves to anything but a link to
  its own directory — from the root AND from inside each workspace, where a nested copy would
  shadow the root link — and any `bun.lock` entry, at any depth, that resolves one to the registry.
  `bunfig.toml` pins bun's `hoisted` linker (npm's layout) rather than leaving it to a default.
- **bun installs, Node runs (#412).** bun (1.3.10, `/opt/homebrew/bin/bun`) is the PACKAGE MANAGER
  only: `bun install --frozen-lockfile` from the committed `bun.lock` (there is no
  `package-lock.json`), `bun run` for a package's scripts and `bunx` for a bin — and every one of
  those still runs under `node`, because a bin's `#!/usr/bin/env node` is honoured. bun is not the
  runtime and cannot be: it has no `node:sqlite`. It links every package from one shared cache, so
  a worktree's install costs megabytes where npm copied ~360 MB into each. bun runs no dependency's
  postinstall script unless trusted, and none is declared on purpose: the one it blocks,
  `protobufjs`' (via `moomoo-api`), only makes an empty directory for the `pbjs` CLI and warns
  about version schemes, and `opend/sdk.test.ts` runs the real SDK's protobuf encode and decode to
  say so. esbuild's (Vite's) is on bun's built-in trusted list and runs, but only checks the
  platform binary and swaps its bin shim for it: Vite calls esbuild's JS API, which finds
  `@esbuild/<platform>` itself, and `make build-ui` from an install with EVERY script skipped was
  byte-identical (#412). A `trustedDependencies` list REPLACES bun's built-in list rather than adding
  to it (measured: naming `protobufjs` blocked esbuild's) — read what a script does before adding one.
- `make deploy` — **the only correct way to land a merge**, and it CHECKS BEFORE IT MOVES THE TREE,
  because Caddy serves `frontend/dist` from this checkout: the moment the tree moves, the dashboard
  is the new one. In order: (1) `git fetch`, refusing what is not a fast-forward; (2)
  `deploy-verify` for the FETCHED commit, by that commit's own Makefile, in a temporary worktree
  (`make -C`): install BOTH backends (`bun install --frozen-lockfile` and `uv sync --all-packages
  --locked`, whichever is live), the workspace-link check, and the Python guard — which backend
  the API agent runs is READ from its installed plist, never assumed, and a Python that commit
  cannot back stops here; (3) back up the DB; (4) fast-forward to exactly the commit checked; (5)
  `deploy-after-pull`, by the Makefile the merge brought: the same installs here, fast from the
  caches (2) warmed, restart BOTH agents (the API applies pending migrations at boot), and WAIT
  for `/health` to answer 200 from the NEW process (`make launchd-api-restart`, which is
  `tools/use-backend.mjs restart`) — exiting non-zero, and saying where to look, when it does not.
  A deploy that succeeds ends with `next: make deploy-check SINCE="…"`, the time read before (1)
  (#493); a failed one prints no such line.
  A failure in (1)–(3) leaves HEAD and `frontend/dist` exactly as they were; it used to `git pull`
  first, and on 2026-11-12 a failure after the pull left the new dashboard in front of the old API.
  `tools/deploy.test.mjs` runs the real recipe against a fixture repository to hold that.
  The tree move and the rest are two `make` runs (`deploy` moves it, then runs `deploy-after-pull`
  from the file it brought), because make reads the Makefile once: a single recipe would run
  the steps as they were BEFORE the move, and #412's own first deploy would have run `npm install`
  with no lock. `deploy-after-pull` takes the backup itself unless `deploy` says it has
  (`DEPLOY_BACKED_UP`), because the first deploy of a changed recipe is run by the recipe before
  it. launchd does not watch the repo and the agents
  run this working tree, so a merge that skips this leaves stale code running. Doing the steps by hand
  is how the dashboard and the API drift apart.
- `make use BACKEND=ts|python` — **switch the live backend** (ADR 0021, Decision 3): the guard, the
  backup `make deploy` takes, then boot the running backend out and the chosen one in under the
  same label, and wait for `/health` to answer 200. **`BACKEND=python` is refused** while the port
  is incomplete, printing `N of M door scenarios ported` and each door still missing, then
  `N of M backend modules ported` and each module with no port. Since 2026-11-10 it refuses
  nothing: every door scenario passes and every module is ported (see Workflow & environment).
  Never run it to "try" the Python: a drill is the owner's call.
- TypeScript: `make test-lib` (the library's suite), `make test-api` (the backend's), `make typecheck`,
  **`make check-api`** (every module of BOTH packages loads under Node — `tsc` and vitest both accept
  syntax Node refuses to run, and two classes reached main unable to load at all. It is
  `tools/check-loads.ts`, repo-wide, because walking the library from inside the backend would be a
  path into another package's source).
- **Golden cases:** a change to anything `typescript/src/domain/` exports changes what
  `testdata/golden/*.json` should say. `make cases` regenerates them, and WHICH gate stops you depends on
  the kind of change: a CHANGED function or constant renders different bytes, so `make check-cases` and
  `make test-lib` both fail until you regenerate. An ADDITION renders no bytes — a new exported
  function with no case, or a whole new `domain/` module, produces nothing to compare — so
  `make check-cases` stays green and only `make test-lib` catches it, through `cases.test.ts`'s
  coverage guards. Never edit them by hand; add inputs to `typescript/src/cases/inputs.ts`.
  **A SECOND corpus**, `testdata/vendors/`, records what each vendor's `fields.ts` computes — pure,
  canonical logic that the guard above cannot reach, because it holds its module list to the
  `domain/` DIRECTORY and these are not in it. Same shape, same `make cases`, same staleness check,
  its own coverage guard (`cases/vendors.test.ts`), inputs in `cases/vendors.ts`. It records each
  module's exported CONSTANTS as well as its cases, which is why `MARKET_DATA_DELAYED_FROZEN` — the
  grade `ibkr/client.ts` asks the gateway for — lives in `ibkr/fields.ts` beside the `grade` that
  reads the answer, rather than beside the message that carries it: nothing else could hold it. The
  fake gateway answers `reqMarketDataType` with nothing, as the real one does, so no replay can see
  which grade was asked, and changing the Python port's copy of that number left all 688 of its
  tests passing (#317, 2026-11-11). Recorded here, `test_ibkr.py` compares it like any other shared
  number, in both directions — a constant the corpus states and the port lacks fails too.
  Deliberately NOT part of the `GOLDEN_CASES` fingerprint: that answers "does this port reproduce
  the DOMAIN", and the Python package has no vendor ports yet — folding these in would make
  `py-2026.11.9`, tagged and answering "agrees" today, report disagreement over code it does not
  contain. Every
  exported domain function must have a case (ADR 0014), decisions included (ADR 0017) — `cases.test.ts`
  holds the module list to the DIRECTORY, so a new `domain/` file demands its cases and its Python port.
  The harness refuses a case passing MORE arguments than the port takes — `zip(strict=False)` dropped
  the extra in silence, so a parameter lost in the port left every case passing on a default.
  Exported CONSTANTS are stated in the same files and compared too; they were mirrored on trust until
  the coverage guard was found to filter on `typeof v === "function"`. **Generated under `TZ=UTC`**,
  as the suites read them: a default zone is the running machine's, so an unpinned corpus would say
  `+08:00` here and `+01:00` in Berlin. The generator is `tools/cases.ts`, not
  the library's: it also writes the two FINGERPRINT stamps (`typescript/src/golden.ts`, which the
  backend's `/health` reads as `optionality/golden`, and
  `python/src/optionality/_ported.py`, ADR 0016), and writing into another package's source is a
  repo-wide codegen step rather than something the library may do. Both stamps are generated and
  committed; `make check-cases` fails when either is stale.
  **A THIRD corpus**, `testdata/vendors/ibkr-gateway/`, holds the two IB Gateway clients of ADR
  0021 (Decision 7) — this one, hand-written, and the Python library's, on `ib_async`
  (`python/src/optionality/ibkr.py`) — to "the same recording in, the same quote batch out". Its `*.json` are RECORDINGS: what the gateway
  sends, message by message, every field the exact text the wire carried, each file saying in
  `provenance` whether it was captured (when, which gateway, how, and every byte altered since)
  or constructed (why, and from what). They are inputs; `make cases` never writes them, and
  `recordings.test.ts` refuses one that says neither, or that carries an account number other than
  the placeholders (`PLACEHOLDER_ACCOUNTS`), in any message that names one. The account
  conversations (ADR 0030) are CONSTRUCTED and only ever will be (a recorded one is refused) —
  the repository is public; a capture of the live account stays on the owner's machine and is
  deleted once read — and replay
  `accountReads` beside the asks, and since ADR 0031 `watches`: a watch is replayed STEP BY STEP, an
  exchange's `later` replies sent at a numbered step (`fake.ts`' `step`), a picture recorded after
  each, and each step ending with the account's P&L (or, for a watch's `before` steps sent while its
  start waits, the last with the download end, the start resolving), so the replay knows the client
  has read it once the client's clock — a counter, read once per P&L message — has been read once
  for every P&L the stub wrote: a condition, not a timer, and `pnl_at` in `expected/` a count, never
  a wall time. `expected/*.json` is generated: what `ibkr/client.ts` returns or throws for each,
  replayed through the fake by `ibkr/replay.ts`, every reply at once. `make check-cases` and
  `cases/gateway.test.ts` fail when one is stale, missing, or has no recording; outside the
  fingerprint for the vendor corpus' reason. Its README is written for the Python stub's author,
  and that stub is `python/tests/fake_gateway.py`: `tests/test_ibkr_gateway.py` replays EVERY
  recording through it to the Python client and compares the batch, or the exact words raised, to
  `expected/` with `test_cases.same` — and each account read's answer, refusal or words raised, and
  the account subscriptions it sent, message for message; and each watch's every picture, how it
  ended, and the subscriptions, P&L requests and cancels it sent. Parametrized from the directory,
  so a new recording is replayed there too and fails until the Python answers what the TypeScript
  did.
- **Door scenarios** (ADR 0021, phase 1c): `testdata/scenarios/{http,bot,sweep}/` — a stated world
  (rows, `.env` lines, what each vendor answers, the clock), ONE request, Telegram update or sweep
  tick, and exactly what the service did: the response or reply, the rows it changed, the messages
  it sent, the codes it asked each vendor for. The shared ground a second backend is held to. An
  HTTP scenario may state `earlier` requests, run before the event through the same service and
  held to changing no row, for a memory no table holds — `GET /spreads/quote`'s cache and cap
  (ADR 0027), as `sweeps` give the engine its run of failures.
  **`make scenarios`** regenerates them from `backend/testing/scenarios/inputs/` (and `make cases`
  runs it too, because `/health` carries the golden fingerprint); **`make check-scenarios`** fails
  on a stale, missing or orphaned file. Never edit them by hand. `test-api` replays every file
  (`replay.test.ts`) and holds each door's coverage (`coverage.test.ts`): every status of every
  endpoint in `/openapi.json`, every tool the MCP door lists (its scenarios are HTTP ones,
  `POST /mcp`, exempt from the description they are not in), every command in the bot's published
  "/" menu, and every outcome in
  `outcomes.ts` — whose own list is held to the decisions the engine imports and the
  `disabled_reason`s it writes. Ids and the clock are INJECTED (`Deps.newId`, `BotDeps.newId`), not
  scrubbed. `testdata/scenarios/README.md` is the format, for a runner in another language.
  **`make scenarios` also writes `schema/api/`** — `openapi.json` and `docs.html`, what the
  TypeScript answers to `/openapi.json` and `/docs` with `ROOT_PATH` blank — and `check-scenarios`
  fails when either is stale. The Python SERVES them (`entrypoints/http/openapi.py`) with its own
  root path put in, because the owner decided on 2026-11-10 that its description is the
  TypeScript's word for word, where FastAPI would write one of its own. Four HTTP scenarios hold
  both pages, with the root path blank and set.
  **The Python's runner** (phase 2) is `python-backend/tests/scenarios/`, module for module with
  `backend/testing/scenarios/`, and `make test` replays every file through it. While the first port
  lasts, a scenario on its BACKLOG (`scenarios/backlog.py`) is skipped with its reason, and the
  suite's last line counts the port: "door scenarios: N of M ported". The backlog was frozen on
  2026-11-09 with all 120, may only shrink, and has been empty since 2026-11-10.
- **`make ibkr-fake-gateway`** — a stub IB Gateway speaking the SOCKET protocol, for driving the
  `ibkr/` client by hand (`ARGS="--conversation link-down"` picks what it replays). It says nothing
  of its own: it replays one conversation from `testdata/vendors/ibkr-gateway/` (above), the same
  files `python/tests/fake_gateway.py` replays to `ib_async`. `normal-with-greeks`, the default, is what the real
  gateway on this machine sent for `SPXW 20261218 C 8100` on 2026-11-09, byte for byte. The stub's
  inline replies of 2026-11-08 were retired with that move, because three things in them no
  capture shows: a contract reply cut to the fifteen fields this client reads (`ib_async` reads
  all thirty-nine and ran off the end), nextValidId sent before managedAccounts, and a gateway
  clock in a format the gateway does not use. Their figures survive in
  `testdata/vendors/ibkr-fields.json`.
  One definition, in the library's `typescript/src/vendors/ibkr/fake.ts` (`optionality/vendors/ibkr/fake`
  to the backend's `tools/ibkr-fake-gateway.ts`), shared with the library's suite so the two cannot
  drift — and, with `vendors/fields.ts` and `ibkr/replay.ts`, one of the three doors of the
  library's vendor seam that `check-seams` lets anything import: it is the fake GATEWAY and not a
  client, and `replay.ts` runs a client only against a stub it starts itself. A run
  against it proves the CLIENT and is never evidence about a provider, an account's entitlements,
  a dead session or an open market.
  This name is REUSED rather than new: `ibkr-fake-gateway` served the Client Portal stub until
  #205 deleted that transport and the whole of the old `ibkr/` with it, and the socket stub then
  took both the directory name and the target name (named for the gateway it speaks to, as
  `opend/` is). The retired `ibkr-first-contact` has no replacement — the first-contact harness
  needs a socket-shaped runner nobody has written. The ideas worth lifting are in #205's history:
  `hasFigures`'s distinction between a figure that has not arrived and a Contract that does not
  exist, and the five questions only a real gateway can answer.
- `make serve` — run the TypeScript API locally (loads `.env`): on a SNAPSHOT of the live database,
  with the sweep at an hour and the Telegram variables blanked, because the live service is always up
  here and the alarm rows tolerate no second writer. The snapshot's `sweep_interval` row (ADR 0025) is
  cleared after the backup (`tools/serve-db.mjs`, which refuses the live file): the page's choice
  overrides `.env`, and would otherwise sweep live OpenD every 5–60s from here. The bot stays off by `OPTIONALITY_BOT` being
  unset (only the plist sets it); blanking the token additionally stops a local sweep from messaging
  you. Port 31417, not 31415, and IB client id 31417 for the same reason: the gateway allows one
  connection per client id, and a local run on the live service's would displace it in silence.
- `make build-ui` / `check-ui` / `test-ui` for the frontend;
  the bundle in `frontend/dist` is COMMITTED so node never sits on the deploy path. Two frontend branches
  therefore collide in `dist` every time: **`make resolve-ui`** settles it by rebuilding from the merged
  source — never hand-merge a bundle, and never configure a merge driver for it (`.gitattributes` says why).
  **The bundle is split for the first load (#483)**, which on a slow phone link is bytes and round
  trips: `libraries-<hash>.js` holds everything from `node_modules` (and Rollup's `\0` helpers), so
  its name moves when a dependency changes, or when the pages change how they import library code
  (an export used or dropped — a new lucide-react icon — or imports reordered so the libraries are
  reached in another order); an edit that changes neither moves nothing. Each page is a chunk of its own (`Next-`, `Account-`),
  loaded by `src/Page.tsx` only when the path names it; `shell-<hash>.js` is what the entry needs
  before either page, kept out of `main-` because the entry names both pages' chunks and a page
  importing it would be renamed with the other; shared page code and the CSS are Rollup's to name.
  A chunk a page asks for only arrives after the libraries under it, so the build writes
  `src/preload.ts`' script into `index.html` (`vite.config.ts`' `preloadEachPage`): it asks for the
  page's own files beside the libraries, by `pageAt` itself written in as text — without it the
  split was SLOWER cold than one bundle (1.12 s to 1.48 s at 5 Mbps, 330 ms latency). The pages are
  loaded by hand, not by `React.lazy`, whose Suspense reveal waits at least 300 ms. Caddy encodes
  `zstd best` then `gzip` (zstd at its default saved nothing over gzip). `tools/first-load.test.mjs`
  (in `test-tools`) holds all of it against the committed `dist` served by the real Caddyfile on a
  port of its own: the files each page asks for, the encodings, which names a one-page change
  moves (two builds), and that the account page's files carry none of the book's modules (the book's
  being everything under `src/` outside `account/`, `shared/`, `components/`, `lib/` and a short list
  of neutral modules — `next.css` among them, whose colour tokens the account page draws over).
  The browser suite runs as TWO vitest instances of Chromium: the desktop one runs every
  `src/__browser__/*.test.tsx`, and `iphone` — Playwright's iPhone 13 profile, `isMobile` and
  touch — runs only `*.iphone.test.tsx`. Each instance names its own files and the suite-wide
  `include` is EMPTY on purpose: vitest merges an instance's list into that one rather than
  replacing it, so anything there runs in both. And because Vite finds the files to pre-bundle
  dependencies from through that same list, `optimizeDeps.entries` names the test files instead —
  without it nothing was pre-bundled, and the mid-run reload failed ten files on every cold cache.
  A test waits for the page with `settle()` (`src/__browser__/settle.ts`, instrumented by
  `settle.setup.ts`): until it is QUIET — no fake fetch unanswered, no timer due within 250 ms, no
  finite animation, no scroll and no DOM change for two frames — not for a fixed time; it was a
  250 ms pause, and the suite took 233 s where it now takes 114 s. A page still busy after 5 s
  FAILS the test, naming what was busy; a read a test holds on purpose is named with `except`.
- **Schema change:** add a `.sql` file to
  `schema/migrations/` AND put the same shape in `schema/schema.sql`, then update
  `COLUMNS`, `NULLABLE`, the row interface and `SchemaChecks` in `backend/src/db/rows.ts` — the
  compiler and `rows.test.ts` tie those three together, so a half-done change fails rather than
  drifts. They tie three legs of four: `rows.test.ts` builds its subject from `schema.sql`, so the
  MIGRATION is held by `migrate.test.ts`'s "the two roads into a database", which migrates
  `schema/schema-base.sql` (the shape before 0001 — never edit it) and compares the result to a
  fresh database, column for column and null for null.
  `schema/` sits at the repository root, not in `backend/`, because it is SHARED GROUND like
  `testdata/` (ADR 0021): one database file, one schema and the same migrations, applied by
  whichever backend starts first — and `check-boundaries` refuses either backend reading the
  other's source tree. `db/open.ts` and `db/migrate.ts` resolve it from their own module, never
  from the working directory, so the service finds it wherever Node was started. Without it a column added everywhere but the migrations passed every check and
  reached the live file as `no such column`.
  `main.ts` applies what is pending at boot and a failure there is fatal on purpose. A database
  built from `schema.sql` is STAMPED, not migrated (ADR 0011). `make deploy` backs the file up
  before it restarts, so the backup predates the migration. **Never edit a migration that has
  run.**
- uv only, never pip. Python ≥ 3.12, and `.python-version` pins 3.12 — the live service's — so a fresh `uv sync` never builds a venv on a newer one: on 3.14 `test_refuses_a_time_that_never_existed` fails (it reads `24:00:00` as the next midnight), which is the interpreter, not the code. TDD: write the failing test first; the whole codebase was built that way.

## Layout

- `typescript/src/` — the LIBRARY, npm package `optionality` (ADR 0021): callable with no service
  running, and importing nothing from the backend. `domain/` (everything pure
  and canonical, importing nothing outside itself — the maths, and since ADR 0017 the DECISIONS too:
  `alarm.ts` and its Telegram wording, `lifecycle.ts`'s expiry verdict and all THREE
  quarantine faults — an unknown contract, a figure that never arrives, and a row that cannot be hydrated;
  the first and the last were written beside the `updateMonitorFields` they caused until the second was
  already cased, so a notebook could ask what the next sweep would do about one fault and not the others, and `js.ts`,
  the four JavaScript behaviours a port must reproduce. See golden cases), `quotes.ts` (the
  market-data port, `QuoteFetcher`, and what the service does with a batch — logic rather than
  transport), **`vendors/`** (the CLIENTS. `opend/` is the moomoo websocket client; `ibkr/` is IB Gateway's own socket protocol:
  framing, the handshake with its protocol floor of 156, the five messages a read-only quote fetch
  sends, and since ADR 0019 the bounded ask itself — there is no order message and none is
  importable, so the service cannot trade by absence rather than by discipline. Since ADR 0030 it
  also READS THE ACCOUNT, read-only: `IbkrClient.account(wanted?)` sends reqAccountUpdates (6) to
  subscribe, collects ACCT_VALUE (6), PORTFOLIO_VALUE (7), ACCT_UPDATE_TIME (8) until
  ACCT_DOWNLOAD_END (54), and unsubscribes — at a deadline too — the account chosen from
  MANAGED_ACCTS (15, with the handshake), a second caller joining a read that runs, an account of
  several only by name (`IbkrAccountRefused` otherwise), a gateway it cannot reach
  `IbkrUnreachable`, the id leaving the client only masked — its letter prefix, five bullets, at
  most its last three (`U•••••567`) — nothing stored, never asked by the sweep; a read of another
  account waits for the running one, and the 2100 answering each unsubscribe is ignored. The P&L
  is read from `$LEDGER-…` BASE rows and the exchange rates from `$LEDGER-ExchangeRate`, as the
  live gateway sends them (measured 2026-11-23); the answer's mapping is `fields.ts`', cased.
  Since ADR 0031 it also HOLDS the account while asked: `IbkrClient.watchAccount(wanted?)`, the
  one standing subscription the client makes, keeps the account updates subscribed, subscribes
  to the account's P&L (reqPnL 92) and, once the first download ends, to each holding's by its
  conId (reqPnLSingle 94), following holdings as portfolio updates add them or take one to zero;
  it starts under the read's deadline, refusals and words, and resolves with an `IbkrAccountWatch`
  — `picture()` (an `IbkrLiveAccount`: the read's answer, its holdings' value, unrealised P&L and
  mark the streams' where they have a figure, each holding's `daily_pnl`, and the account's `pnl`
  and `pnl_at` apart from the totals), `lost` and `onLost` (told at once when the connection goes —
  the gateway, a failed price read, a close — the picture kept, nothing re-subscribed), and
  `stop()` (each holding's cancel 95, cancelPnL 93, then the unsubscribe). IB's unset figure,
  `Double.MAX_VALUE`, is none (`UNSET_DOUBLE`, `pnlFrom`, `pnlSingleFrom`, `liveHolding`, cased).
  While one is held a bounded read of that account is answered from it, sending nothing, and
  another account's read, or a second watch, is refused; the client's optional `now` stamps
  `pnl_at`;
  `yahoo/` wraps
  `yahoo-finance2`. Each vendor's pure `fields.ts` is re-exported by `vendors/fields.ts`, a door
  of its own so `testdata/vendors/` can record one truth for two languages: it imports nothing but
  the vendors' `fields.ts` modules (`opend/fields.ts` is a list, `RECORD_FIELDS`: what
  `snapshot.ts`'s record carries, since the Python reads the SDK's frame rather than the protobuf
  and can be held only to the record's keys — and, since #464, the quote grade's mapping:
  `QOT_RIGHTS`, `gradeName`, `isRealtime` and `USER_INFO_QOT_RIGHT`, GetUserInfo's flag), because a door that reached a client would typecheck the moomoo
  SDK's declarations into the case generator, which calls neither. `ibkr/fake.ts` is the fake
  gateway (`make ibkr-fake-gateway`), replaying `ibkr/recordings.ts`'s files, and `ibkr/replay.ts`
  turns each into its expected batch for `make cases` — a door that takes no host and no port.
  The interior is a seam: only the backend's `vendors/` may import a client — `check-seams`
  names it the one `insider`, and resolves the backend's imports BY NAME through `exports` to the
  file they land on), `cases/` (the golden cases' inputs and
  builder) and `golden.ts` (the stamp `/health` carries). `package.json`'s `exports` name what is
  public — `./domain/*`, `./quotes`, `./golden`, `./vendors/fields`, each vendor's client, OpenD's
  probe and the fake gateway — and Node refuses the rest, so `wire.ts`, `socket.ts` and their
  siblings are the library's own.
- `backend/src/`: `main.ts` (the process, and the ONLY file that wires delivery to the library —
  ADR 0020's word for the service's own logic beside its entrypoints, which predates the
  `typescript/` library and means `backend/src/` minus delivery),
  **`entrypoints/`** (every way the outside world reaches the service, each behind its own door:
  `entrypoints/http/`, `entrypoints/bot/` and `entrypoints/mcp/`. `make check-seams` holds the direction — the library
  depends on neither, and `importableBy` names `main.ts` and the test harness as the only callers,
  so no service can reach a surface and no request can reach another surface's routes. A test also
  refuses a NEW surface that arrives with no door declared, which is the one thing a per-surface
  rule could not do. The clock is deliberately NOT here: `engine/scheduler.ts` has no imports at
  all, so it is a timer utility rather than a surface, and the sweeper it drives is logic.
  `entrypoints/http/` is the HTTP layer behind `http/index.ts`: `app.ts` (routes, auth,
  `/docs`), `routes/` (one module per resource, each paired by name with its service beside
  `src/` — `routes/monitors.ts` with `monitors.ts`), `deps.ts`, `errors.ts`, `validate.ts`,
  `openapi.ts`, `hc.types.ts` and `listen.ts`. `main.ts` and the harness ask for `createApp`,
  `Deps` and `takePort` and nothing else. **`takePort` runs first in `main.ts`, before settings,
  the database, the vendors, the sweep or the bot: the port is the lock between two backends
  (ADR 0021), so a second process stops having touched nothing, and requests that arrive while
  the service starts get a 503 in the error shape rather than a refused connection.** `main.test.ts`
  boots it against a taken port and checks the database file was never created. The WEAKEST of
  the seams `check-seams` holds, and `http/index.ts` says so:
  unlike `vendors/` and `engine/` it closes no measured failure. `ports.ts` is NOT in it —
  `bot/bot.ts`, `engine/health.ts` and `vendors/index.ts` all import it, so it is the service's
  interface vocabulary rather than the HTTP layer's.
  **`entrypoints/mcp/`** (ADR 0026, #447) is the MCP server agents read the book through, behind
  `mcp/index.ts`: MCP's Streamable HTTP, STATELESS, one JSON-RPC message per POST, written by hand
  in both languages (`server.ts`: `initialize`, `ping`, `tools/list`, `tools/call`; no session, no
  stream — `GET /mcp` is 405; an `Origin` is refused 403) rather than with either official SDK,
  because the door scenarios compare the two backends' words exactly. Mounted at `/mcp` on the
  HTTP server by `main.ts`, which hands `createApp(deps, { mcp })` the factory and gets back a
  `Read` — a GET of the app's OWN, the caller's Authorization passed on — and a `Write` of the
  app's own (ADR 0028), which `writes.ts` wraps at once in `allowedWrite`: only the method and path
  pairs `server.json` lists for a write tool get through, `POST /monitors`, `PATCH
  /monitors/{id}`, `POST /positions` and `PATCH /positions/{id}` (an id one of the service's own), and
  anything else — a close, a delete — is refused before the app is asked. That is the door's whole reach: no service, query or engine is imported (`server.test.ts`
  holds its imports), so a read tool cannot write, no tool can compute a figure, and a read's
  answer's `data` IS the GET's body — its figures
  ROUNDED by key, the one change the door makes (#454: prices, P&L and SPX levels to 2 decimals,
  Δ Θ ν and IV to 4, Γ to 6, by each tool's `round` in `server.json`; `byKey`, held to
  `testdata/mcp/rounding.json` in both languages; the HTTP API keeps them raw). Nine read tools
  (`tools.ts`), each one GET: `holdings` (`/positions/values`), `watchlist` (`/quotes`),
  `positions` (`/positions`, closed trades included), `holding_history`, `monitor_history`,
  `monitor_closes`, `references`, `price_spreads` (`/spreads/quote`, ADR 0027: any SPX structure,
  its structured arguments written as the route's query by `QUERIES`, checking only the shape — every
  other refusal is the route's 422), `health` — the two histories take an id OR a name, resolved
  first through `/positions` or `/monitors` (`LOOKUPS`), and only the resolved id reaches a path
  (ADR 0026, amended 2026-11-18); an answer is `{source, read_at, data}` written with
  sorted keys and JavaScript's numbers, so both backends write the same TEXT. Three live ones
  share one read per path for `LIVE_FOR_MS` (5s) across every caller, a read in flight joined, a
  refusal shared too — the page and the sweep never pass through it. The fourth, `price_spreads`,
  is `"cached_by": "route"`: its route already shares its batch and caps its calls, so the door
  reads it afresh rather than holding a second window. **Two WRITE tools** (`writes.ts`, ADR 0028,
  #456), OFF unless `.env` says `MCP_WRITES=1` — off, `tools/list` omits them and a call to either is
  a tool error before anything is read or counted, and `initialize`'s instructions say which:
  `add_rule` (`POST /monitors`; `price_spreads`' structure, one leg the single-contract body and
  several a combo's, each side its sign; the door refuses a `qty` but 1, a combo with no name and a
  name on one contract) and `edit_rule` (`PATCH /monitors/{id}`: threshold, direction, compare,
  name, enabled — never `field`; the rule found as `monitor_history` finds it; a WATCH rule only,
  a holding's rule refused as the page's to change; and `enabled` either way refused on a rule the
  SERVICE switched off, anything but `manual`). Every write reaching the
  route counts against `MCP_WRITES_PER_10_MIN` (10 in any ten minutes, the route's refusals
  included, the door's not; the page and the bot uncounted), each success sends ONE Telegram line
  worded by the domain's `agentNotice` (`🤖 agent added 1218-6750 |value| ≥ 3.00`) through the
  service's `delivery` — Telegram unconfigured or refusing is logged and the write stands — and
  every write attempted is one log line. **Two writes to the BOOK** (ADR 0029, #458), each with
  `"tier": "positions"` in the table, OFF unless `MCP_WRITES_POSITIONS=1` AND `MCP_WRITES=1` (the
  first alone is said once in the log at boot and treated as off; off, they are unlisted and
  refused as the rule writes are, naming the switch): `record_holding` (`POST /positions`;
  `price_spreads`' structure, quantities included, with `entry`, `contracts` and `opened_at`
  REQUIRED, the last no later than New York's market day by the injected clock and no more than
  `OPENED_WITHIN_DAYS` (5) before it; its notice, the domain's `agentHoldingNotice`, names the rules
  the route linked to it, read back from `GET /monitors`) and `correct_close` (`PATCH
  /positions/{id}`: a closed holding's `exit` and `closed_on` and nothing else — the body is built
  from those two keys alone; found as `holding_history` finds it; a change to nothing refused; an
  open holding is the route's own 422, counted). Both share the one cap. No tool closes, deletes or
  re-shapes a holding. Every tool carries its MCP `annotations` from the
  table. The table — names, descriptions, input schemas, which are live, how each rounds, which
  write which route — is shared ground, `schema/mcp/server.json`. Behind
  the token like every route; not in `/openapi.json` (one JSON-RPC endpoint), so `hc.types.ts`
  is untouched. **Connect**: the tailnet already maps `/opt/api` to the API with the prefix
  stripped, so it is `https://<tailnet-host>/opt/api/mcp` with NO change
  to the Tailscale serve table or reveille's route list:
  `claude mcp add --transport http optionality https://<tailnet-host>/opt/api/mcp`
  (add `--header "Authorization: Bearer <API_TOKEN>"` once a token is set)), **`engine/`** (the alarm engine behind ONE DOOR, `engine/index.ts`: `sweeper.ts` (the sweep),
  `health.ts` (its account of itself — the WHOLE of `ports.ts`'s `SweeperPort`) and `scheduler.ts`
  (the sweep loop and its watchdog — NOT dead code: it is what drives the alarms). `main.ts` is the
  only thing outside that needs any of them, and `make check-seams` holds it there, so a route or a
  bot command cannot start a sweep — they get the read-only `SweeperPort` in `deps`. The door
  deliberately does NOT export `SweepHealth`: #230's mutation sweep found that a freshly
  constructed one in `main.ts` typechecked and passed all 143 route, app and boot tests while
  describing a service whose `/health` says "starting" for ever as the sweeps run. Withholding the
  class makes that unwritable rather than merely caught — `main.ts` now fails to COMPILE.
  `notify.ts` stays outside, because `positions.ts` uses it for the manage-by notice and a pass
  through that door would be the first exception),
  `watchlist.ts`, `bot/` (the long-poll
  Telegram TRANSPORT in `bot.ts` — the poll, the owner check, the reply — and the commands
  themselves in `bot/commands/`, a TABLE rather than a switch: a command is
  `(context, words) => reply text`, it never touches the Telegram API, and `index.test.ts` holds
  the table to `format.ts`'s `BOT_COMMANDS`, the "/" menu that announces it),
  **`vendors/`** (every market-data vendor, and the ONE DOOR they are reached through:
  `vendors/index.ts`'s `openVendors`, with a descriptor per vendor in `opend/`, `ibkr/` and
  `yahoo/` that builds the library's client from Settings. The
  interior is private and `make check-seams` says so — the three directories were already
  reached from three lines in one file and from nowhere else, measured, but that was a fact
  about today rather than a rule, and the cheapest way to fix a dashed row is to import the
  client that has the figure; since ADR 0021 that client is in the library, and only these
  descriptors may import it. IB Gateway is reached as a
  REFERENCE source whether or not it is the Provider, because a Reference alarms on nothing;
  `IBKR_HOST` turns it on and blank turns it off), `db/` (opening the database, the migration
  runner, the row shapes, and `queries/` — the schema and the migrations themselves are in
  `schema/`, shared ground; `queries/` is one module per TABLE, re-exported by `queries/index.ts` so every caller keeps one import path;
  `queries/sql.ts` holds what all of them were repeating, and its `insertRow` names
  `COLUMNS[table]` rather than the value's own keys on purpose: a row with a column MISSING then
  fails to bind instead of storing the database's defaults in silence),
  `vendors/index.ts` (a DESCRIPTOR per
  vendor — `vendors/opend/vendor.ts` and its two siblings. Adding a vendor is a FOLDER inside
  `vendors/` plus a line in `VENDORS`, and its client in the library's `vendors/`. `PROVIDERS` is derived from the descriptors that
  say `canBeProvider`, never listed twice; a Reference-only vendor like Yahoo prices no option,
  so naming it as the Provider is fatal at boot and it owes no `reachable`. `openVendors` opens
  each vendor ONCE and hands the Provider back among the sources under its own name, which is
  what makes ADR 0019's "one client either way" structural rather than remembered — IB Gateway
  allows one connection per client id and the second displaces the first in silence. It replaced
  three shapes merged by hand in `main.ts` and again in `routes/references.ts`),
  `sweep-interval.ts` (the sweep's interval in force — the page's choice or `.env`'s — and
  `atInterval`, the counted knobs at it; paired with `routes/settings.ts`, `PATCH /settings`; ADR 0025),
  `references.ts` (the Reference path: one bounded
  call of its own, and the only degrade in the service that retries one code at a time — bounded by
  the number of References, which the sweep could not afford; ADR 0018. Every answer writes ONE
  line to stdout, each source in the rows' order with its codes, whole milliseconds and outcome —
  `references: ibkr 1 code 512 ms ok · yahoo 1 code 230 ms failed: <words>`, or `no client` — so a
  slow strip is a `grep`; the Python's at INFO, word for word, #489), and `create-spread.ts`
  behind `POST /spreads` (#293): spreads on one expiry, each held or watched, with the Monitors
  they start with, ALL OR NOTHING — every refusal decided before ONE probe of every leg, then one
  transaction; `create-monitor.ts`'s order, and its refusals' words where the two overlap. A held
  spread's own Monitors are linked to IT, never re-inferred against the book (a shared strike made
  that ambiguous), and a UNIQUE clash inside the write is the checks' own 409, not a 500. It deletes
  nothing (ADR 0032, #501): a held spread's rules are made beside the rules already on what it
  watches, a watch rule set exactly as one of them attached to the holding instead, and the answer
  is what was ADDED (`positions`, `monitors`), with no `replaced`. Beside it,
  `price-spreads.ts` behind `GET /spreads/quote` (#452, ADR 0027): any SPX structure an agent names,
  `?spread=<expiry>:<legs>[@<entry>]` once per structure, priced from ONE batch of every distinct
  leg — every refusal (422) decided first, a contract named twice or both ways in `POST /spreads`'
  own words (`twiceOverWords`); the batch shared for `SHARED_FOR_MS` (5s), keyed on the contracts
  alone, so the same contracts at another entry or grouping spend nothing, a call in flight joined, a failure shared too; at most
  `SPREAD_QUOTE_CALLS_PER_30S` (12) Provider calls in any 30 seconds whoever asks, then 429 with the
  wait. ONE `SpreadPricer` per app, so the HTTP and MCP doors share both. Each leg carries its last
  stored regular-session close (`last_known`, from `watch_samples`, the one table storing a
  contract's own mid), never summed. And `account.ts` behind `GET /account` (#470, ADR 0030; held
  while asked since #477, ADR 0031): the IBKR account as IBKR marks it, from the library's WATCH
  (`IbkrClient.watchAccount`), reached as `openVendors`' `account` — the IB descriptor's
  `accountSource` (`account_source` in the Python, whose client already has an `account` method),
  over the client the prices come through, sorting the library's `IbkrUnreachable` from a start
  that failed once it began, and telling the hold each time that client answers anything else (a
  price read, a `/health` handshake). ONE hold per app (`AccountBook`): the first read starts the
  watch and waits for its first picture, readers meanwhile joining it; every read renews it and is
  answered from the picture in memory, asking IB Gateway nothing; it is released
  `ACCOUNT_HELD_FOR_MS` (90s) after the LAST read — the watch stopped, nothing kept — by a timer that
  only wakes it (the injected clock decides; a read that finds the 90s passed releases it too). A
  start that failed holds nothing and is remembered for `ACCOUNT_FAILED_FOR_MS` (5s, the owner's
  decision): no start, first or again, is tried in that time whoever asks, and a read meanwhile is
  told what the last one came to. A watch whose connection closed is a 502 "The connection to IB
  Gateway was lost" (its words logged) until it is back, watched again at the next read and when the
  client answers anything else, never stopped (the loss has already ended it in the library, so a
  stop would send nothing). The answer: its totals (`unrealized_pnl` and `realized_pnl` the account P&L stream's once it
  has spoken, and the account updates' until then or where the stream left one unset — null only
  where neither has one, the owner's decision — and the stream's `daily_pnl`), IBKR's
  `exchange_rates` (base units per one unit of each currency), `stocks` (STK) and `options` (OPT),
  each with its `daily_pnl`, everything else under `other` (symbol, type, quantity, value, currency),
  and `live: {updated_at}`, when the P&L stream last spoke in the display zone (null before it has),
  beside `read_at`, when the service answered (the time of the answer, not of a read from IB; the
  owner's decision, and the route's summary says so). `IBKR_ACCOUNT` (`.env`, blank is unset) is the
  library's `wanted`. Never read by the sweep, the bot or the MCP door, never stored. 503 "IB Gateway
  is not configured" (`IBKR_HOST` blank, the owner's decision), 502 for a gateway that did not answer
  (the connect's words logged), a session it refused (in the gateway's words), a first picture that
  did not come (in the library's) or a lost connection, 422 for the library's refusal (several
  accounts, or `IBKR_ACCOUNT` naming none), every id masked by the library. Not an MCP tool and not a
  bot command (the owner's decision). A door scenario's world states the watch as `ibkr_account`,
  its connection's loss by the clock (`testdata/scenarios/README.md`).
- `frontend/` — Vite + React + TS, the dashboard at `/opt`. `frontend/dist` is committed.
  **One page, the redesign (ADR 0023)**, since the swap of 2026-11-13 (#301) deleted the old one:
  `index.html` loads `src/main.tsx`. ONE page at every hour, with no Live/Review switch (ADR
  0023 as amended 2026-11-13, "one page, by the session"; #371–#375): the desk draws one column
  set and the phone its cards, with Add and Settings as buttons in a header held at the top of the
  screen on both arrangements and each a bottom sheet on the phone (#410, which retired the phone's
  tab bar and the market-closed line's own refresh), the closed trades fold at the bottom of the
  book. New York's session (`src/session.ts`) decides only: what is FETCHED; the
  market-closed line; whether a figure (a Level chip, a Reference) says when it was read; what the
  needs-you line states (holdings' Levels only in session); whether a holding's history starts
  open (outside the session) in the desk's inspector and the phone's sheet; and the saved
  picture's session line ("in session", or the market-closed line's words). The saved picture is
  ONE plain table from either arrangement, and "Copy as text" the same view as Markdown, both from
  `snapshot/plain.ts` (ADR 0023, amended 2026-11-15, #394). It was built at `/opt/next` beside the old page, slice
  by slice (#287 onward); the page that sent bookmarks of `/opt/next` on to `/opt/` after the swap
  was removed by #364, so `/opt/next` now falls through to the dashboard like any unknown path.
  `index.html` is the build's one entry, and `src/__tests__/Entries.test.ts` holds that. The page's source is
  `src/` itself (moved up from `src/next/`, the rollout's name, in #363): its modules at the top,
  with `desk/`, `phone/` and `snapshot/` for what only one arrangement, or the saved picture and its text, draws.
  Beside them, `src/shared/` (`api.ts`, `format.ts`, `prefs.ts`, the References panel and
  its pills (`ReferencePills`, a pill per name on the status line, 2026-12-17; the strip and
  `Freshness` before — the top's status line is `src/StatusLine.tsx`), the column picker, `groups.ts`, `app.css`, and `Legs.tsx`, which every place that writes a leg draws it through — its type in `--call`/`--put`, a short leg bold, #391), `src/components/` (shadcn's),
  `src/testing/` (the suites' services and books) and `vite-env.d.ts`, which `shared/api.ts` needs
  for `import.meta.env`. The page's component and most of its test files are still named `Next*`
  (`Next.tsx`, `NextDesk.test.tsx`, …) — the rollout's name again, left
  for a rename of its own. The cookies kept their
  names through the swap, so a viewer's choices carried over; the old page's signal, band and
  grouping cookies are simply never read.
  **A second page, the IBKR account (#471)**, at `/opt/account`: `main.tsx` mounts `src/Page.tsx`,
  which draws `src/account/` when the path after `UI_BASE` is `account` (`src/pages.ts`) and the
  book otherwise — no router, still the one entry, since Caddy sends every unknown path to
  `index.html`. Each page's code is its own chunk, loaded only on that page (#483; see
  `make build-ui` above); while it arrives nothing is drawn, and one that cannot be fetched is
  `PageBoundary`'s failure words. The book's header links to it ("account") and it links back, both PLAIN links, so
  moving between them loads the other page afresh and neither polls while the other is shown. It
  reads `GET /account` (#470) and nothing else: on opening, on its refresh button, and at its own
  cadence while `document.visibilityState` is not hidden — 1 s (the default), 5 s, 15 s, 30 s,
  1 min or off (#478; a cookie naming a cadence no longer offered, 3 min's `180`, reads as the
  default), the cookie `ui_account_refresh`, chosen on the page and not in the book's Settings;
  never by New York's session. A read a second asks IB Gateway nothing: the service answers from
  the account it holds while it is asked (#477). Read-only: totals in the base currency, daily
  P&L the fifth (#478), the masked account as served, one "IBKR marked at" time (net liquidation's
  and cash's), and the live line, `live · updated hh:mm:ss <zone>` from `live.updated_at`, dated
  where it is not today's — "read at" in its place before the P&L stream has spoken — then options by underlying then expiry, stocks by the SIZE of their value IN THE BASE
  CURRENCY, largest first whatever its sign (IBKR's `exchange_rates`; a currency with no rate has
  no weight and is listed after every one that converts) and folded until opened (the owner,
  2026-11-25), and the rest — each a table on the desk and a card
  on the phone, every figure shown in its own currency with its code beside it where that is not
  the base, each stock and option with its daily P&L (a combined row's its legs' summed, none where
  one is missing; none in a folded heading). The book's privacy setting (`ui_privacy`) hides its money and counts as the book's, and the eye
  in the page's header switches that same cookie, so the book follows it. The book's header has
  the same eye on the desk and on a phone with room for it — 375px at the usual text (an iPhone 13
  is 390), and 19.5rem of the reader's text when that is wider, since larger text widens the
  buttons (`eyeFitsPhone`); without room its six controls already fill 320px, and the setting is in
  Settings only. A
  first read that fails says the service's words and no figure; a refresh that fails after a good
  read keeps that read's figures, dimmed, under the error and "as of" its time. On the phone the
  BOOK's header drops its title "optionality" (kept for a screen reader) so its six controls fit
  at 320px; the account page keeps its own.
  **The icon and the manifest**: `frontend/public/` holds `favicon.svg` (the tab's, lucide's
  `trending-up` in white on #1f6b43, its licence inside), `apple-touch-icon.png` (the home screen's,
  180px) and `manifest.webmanifest` (standalone, start_url and scope the base, so both pages open in
  it), copied by the build to the base unhashed and linked from `index.html` by absolute paths Vite
  prefixes with `UI_BASE`. Outside `/assets/`, so Caddy serves them `no-store`, as the page. The PNG
  is made from `frontend/icon/touch.svg` by `node tools/touch-icon.mjs` (Playwright's Chromium),
  and `tools/app-icon.test.mjs` holds it to a fresh render, the links, and the manifest.
- `entrypoints/http/hc.types.ts` — `hc<AppType>` against a hand-written call for every endpoint (ADR 0009, phase 5),
  so a route whose shape changed is a compile error in the frontend rather than a blank cell at the
  end of a sweep. Nothing imports it; `make typecheck` is what runs it. Its COVERAGE is the whole
  value and was held by nobody — complete by diligence, with no file a seventeenth endpoint would
  have broken — so its sibling test takes the endpoint list from `/openapi.json`, which is built
  from the routes, and names any the client does not call.
- `backend/testing/` — the test harness, deliberately outside `src/` (see Testing conventions). `sweep.ts`
  holds the rows a sweep test needs, shared by `sweeper.test.ts` and `positions.test.ts`: the sampler and
  the manage-by notice are `positions.ts`'s and spent 494 lines inside the alarm engine's suite, because
  that is where the batch they read happened to be.
- `schema/` — `schema.sql`, `migrations/` and `schema-base.sql` (see **Schema change**): the one
  schema either backend builds a database from, and the migrations either applies to the live
  file (ADR 0021). Shared ground, declared beside `testdata/` in `check-boundaries`, and moved out
  of `backend/src/db/` for exactly that reason: from there the Python could have read it only by
  reaching into another package's source. Beside them, `api/`: the HTTP door's description of
  itself, which the TypeScript generates and the Python serves (see **Door scenarios**); and
  `mcp/server.json`, the MCP door's tool table, hand-written and read by both backends (ADR 0026).
- `tools/guards.test.mjs` — every tree-walking guard skips the same directories. `SKIP_DIRS` is
  copied in every guard its `GUARDS` names, each with its own `walk`, which is why `.claude` was
  missing from all five at once on 2026-11-10: `.claude/worktrees/<agent>` is a checkout of this
  repository on another branch, live and registered with git, so walking into one lints that
  branch against this one's rules and `make check` goes red on a clean main. The real fix is one
  shared walk; until then this holds each list to a floor.
- `testdata/golden/` — the golden cases; `testdata/vendors/` — the vendor field corpus (both
  generated test data, both written by `make cases`), and inside it `ibkr-gateway/`, recorded IB
  Gateway conversations (inputs) beside the batches `make cases` generates from them.
  `tools/use-backend.mjs` — `make use`'s guard, the plist renderer for either backend and the
  switch itself, behind one injectable system so its suite never runs launchctl;
  `tools/check-boundaries.mjs` — the package-boundary lint; `tools/check-test-support.mjs` — the
  one that keeps the harness out of the service; `tools/check-seams.mjs` — the same rule INSIDE a
  package, for a directory whose whole point is one door (`backend/src/vendors/`,
  `typescript/src/vendors/`, `src/engine/` and `src/entrypoints/`). Its `SEAMS` table carries
  each seam's doors, a `never` that
  says what may not become one, and the reason, printed on failure. A seam reached from ANOTHER
  package declares its `package`, so a name like `optionality/vendors/ibkr/client` is resolved
  through `exports` and caught like a path; its `insiders` must themselves be seams, so the
  library's clients cannot be handed to the whole backend by naming `backend/src`. The `never` exists because a
  sweep found that adding `ibkr/client.ts` to the door list passed every test the guard had: an
  exemption list that can be opened from the inside is not a guard. All three are tested against a
  FIXTURE TREE rather than against this repository, which is
  what a sweep of `check-boundaries` taught: three ways to gut it left every suite green.
- `python/` — the `optionality` package (ADR 0014): `src/optionality/` mirrors `typescript/src/domain/` module
  for module (snake_case the only translation), `js.py` holds the JavaScript number rules the port
  must reproduce (cased since ADR 0017, and named `js.py` not `_js.py` for that reason),
  `opend.py` needs the `opend` extra AND owns the containment loop that drops a code moomoo names as
  unknown — inside the provider, where `opend/client.ts` has it (ADR 0015, #168), not above the port;
  its record keeps only `RECORD_FIELDS`, held to `testdata/vendors/opend-fields.json` (the SDK's
  frame has 143 columns, and `/quotes` served them all until a side-by-side run on 2026-11-17);
  `OpenD.us_option_grade()` reads the account's US option grade from the SDK's `get_user_info`
  (#464), and `grade_name` and `is_realtime`, ports of `opend/fields.ts`, are held to the same file;
  `quotes.py` is the port's contract plus the one fetch-and-catch that cannot be pure, and `api.py`
  loads Positions, Monitors and References from the live service (`OPTIONALITY_API` for its
  URL) — `positions()` only what is still HELD, `closed_positions()` the closed ones as
  `ClosedPosition` (ADR 0022) — but NOT quotes: `GET /quotes` takes no parameters, so it cannot price a contract the
  service does not already watch, and a notebook wanting an arbitrary code wants a Provider.
  `ibkr.py` is the third PORT: IB Gateway's field mapping (held to `testdata/vendors/ibkr-fields.json`),
  `contract_for` (a code as the contract the gateway wants, `contract.ts`) and `IbkrClient`
  (`client.ts`'s bounded ask, async, on `ib_async`; `quotes()` is the one-shot for a script, as
  `opend` and `yahoo` have). It needs the `ibkr` extra to CONNECT, not to import. `ib_async` owns
  the wire — socket, handshake, encodings, every message's layout — and the module owns what a
  field means and every decision `client.ts` makes; the two figure messages (ticks 1 and 21) are
  read field by field by its own decoder subclass, because `ib_async`'s drops an empty price
  before any callback and an empty greek with a traceback, and the TypeScript reads an empty price
  as no figure but still an ANSWER. It connects `ib_async`'s `Client`, never `IB.connectAsync`,
  which asks for the account's positions on every connect whatever its flags say and whose
  `readonly=True` refuses nothing: the Python sends exactly `messages.ts`'s messages, and
  `tests/test_ibkr_gateway.py` holds it to that as well as to every batch. Its `account()` (ADR
  0030) reads the account's four messages field by field in the same decoder subclass, since
  `ib_async`'s PORTFOLIO_VALUE reader drops a whole row over one empty figure, and its mapping
  (`managed_accounts`, `mask_account`, `is_paper`, `choose_account`, `per_share_cost`,
  `holding_from`, `account_answer`) is held to `ibkr-fields.json`. Its `watch_account()` (ADR 0031)
  is `watchAccount`'s port, its handle the same four (`picture()`, `lost`, `on_lost`, `async
  stop()`), and the P&L streams' two messages (94, 95) are read field by field in the same subclass
  because `ib_async`'s readers turn an empty figure into 0; `pnl_from`, `pnl_single_from` and
  `live_holding` are held to `ibkr-fields.json` too. One module rather than a
  subpackage, like its two siblings: the TypeScript splits `ibkr/` by layer because it owns the
  wire, which `ib_async` owns here. The stub answers `managedAccounts` because `ib_async` will not
  report a connection until the accounts list is populated — recorded in SHAPE (one
  nine-character "DU" paper account) with the identifier replaced, since the recordings are
  committed. **`no_trading.py`** is the no-trading lint's whole content (ADR 0021, Decision 8):
  every call and class in `ib_async` that places, modifies, cancels or exercises an order, the
  string reader, and `breaches_in`. In the LIBRARY because the library's client is what holds an
  `ib_async` connection and its `ibkr` extra is what installs it; ONE list, which
  `tests/test_no_trading.py` re-derives from the installed `ib_async` and refuses anywhere under
  `python/src` (no door — only `no_trading.py`'s own strings are exempt, since they are the list),
  and which `python-backend/`'s lint imports by name. `yahoo.py` is the
  second PORT beside `opend.py`, answering the same `QuoteFetcher` through yfinance — library for
  library with `yahoo/client.ts`, which uses `yahoo-finance2` because a bare fetch is refused with
  429, and both surface Yahoo's own field names so the mapping is the same mapping. Only `quotes.py`
  and `api.py` are cased by nothing: they mirror no domain module and no vendor one. `yahoo.py` IS
  cased — against `testdata/vendors/`, not `testdata/golden/`, so it is outside the `GOLDEN_CASES`
  fingerprint on purpose (`cases/vendors.ts` says why). Everything else is, decisions included.
  The cased functions are exactly the TypeScript domain's exported ones that have cases, which is
  all of them but the `*Policy` readers in `cases.test.ts`'s `NOT_PORTED`: they take the service's
  Settings, so the package takes their knobs directly instead. Every other public function a public
  module of the package defines is named in `tests/test_cases.py`'s `UNCASED`, with what holds it,
  and that test fails on one in neither — so the list is the table, not a count here (this
  paragraph's counts were moved by hand in five PRs running and checked by nothing, #366). They
  fall into these kinds:
  - held by their own tests and no corpus, because they mirror no domain function: `api.py`'s
    readers, `quotes.verify_contracts`, and `opend.quotes`, the one-shot for a script;
  - held to `testdata/vendors/` instead: the Yahoo port, and `ibkr`'s field readers against
    `ibkr-fields.json`;
  - held by the recorded IB Gateway conversations and their own tests: `ibkr.contract_for` and
    `ibkr.quotes`;
  - `no_trading`'s, a lint held by fixture sources;
  - `research/`'s, cased by nothing by design (ADR 0020);
  - and `js.js_string`, which mirrors no TypeScript function — the TypeScript interpolates a number
    where the Python must spell the conversion out.
  **`src/optionality/research/`** is the package's other half, and the only subdirectory: chains,
  historical bars, anything the service never fetches, so it mirrors no TypeScript, no golden case
  holds it and NOTHING CHECKS WHETHER IT IS RIGHT — its own `__init__.py` says so plainly rather
  than dressing it up. `research/yahoo.py` needs the `yahoo` extra (yfinance, SHARED with the Yahoo port — one
  library, one extra; the port/research line is an import rule and not an install one), reached inside the
  function as `opend.py` reaches the SDK), separate from `opend` because the two buy different
  things and one extra would hide which a notebook asked for. The line is held structurally, not
  remembered: `test_standalone.py` refuses an import of `optionality.research` from any pure module
  AND from any port — a port is held to its TypeScript vendor by recorded fixtures, and an answer
  routed through unheld code is not held at all. The ports are DERIVED there (`IMPURE - NOT_A_PORT`)
  so `yahoo` and `ibkr` ports are picked up when they land, and that exemption list cannot be
  widened from the inside without a test failing. The other direction is free: research reads the
  maths and drives the ports, which is what it is for.
  `tests/test_cases.py` runs every golden case, and `tests/test_standalone.py` holds the promise
  three documents make and nothing checked: the maths imports and computes with NO `opend` extra
  and NO service. Two checks, because they fail differently — a static pass over every pure
  module, derived there as every module not `IMPURE` (it reads the AST, so a lazy import inside a
  function is seen too), and a subprocess that imports them all with `moomoo` and `ib_async`
  unimportable and `OPTIONALITY_API` unset. The second is the only one that can catch an
  import-time dependency no pattern lists, like zone data. Worth having because `moomoo` IS
  installed in the venv the suite runs in, so a violation was invisible here.
  Writing it also corrected a belief: `optionality.opend` imports perfectly well without the SDK —
  it reaches `moomoo` inside the function that connects, so the extra is needed to CONNECT.
  `optionality.ibkr` is held the same way, for `ib_async`.
  **Installed by a pinned git ref** (ADR 0016), never from a path that tracks the working tree —
  an editable install serves a notebook whatever half-ported state the tree is in:
  `uv add "optionality @ git+https://github.com/juchengquan/optionality.git@py-<version>#subdirectory=python"`.
  Versions are CalVer (`2026.11.1`, unpadded — PEP 440 normalises `09` to `9`), cut with
  `make py-cut` on a branch and tagged with `make py-tag` on main after the bump merges.
  `optionality.api.agrees()` asks a running service whether the port is still current; it never
  runs on import, and answers "no service" rather than raising.
- `python-backend/` — `optionality_backend` (ADR 0021): the Python backend that will be able to run
  the whole service, one backend at a time. Ported module by module, bottom up (phase 4, every
  module since 2026-11-10):
  **read its README's "Porting a module" before porting one** — the path, the docstring, which
  JavaScript behaviours go through `optionality.js`, async on one loop, names, and how the tests
  are ported. Its `tests/` also holds the three lines `check-py-backend` runs, and only it (`make
  test` leaves them out, so `make check` runs each once) —
  `tests/test_library_boundary.py` (no `optionality._*`, no `optionality.research`, no reach into the library's source by path), `tests/test_seams.py`
  (`check-seams`' table, `SEAMS`, for the Python: the vendors' one door and the library clients
  behind it, which only the descriptors may open; the engine's door, reached by `__main__` alone;
  and `entrypoints/`, where `http/__init__.py` and `bot/bot.py` are the doors, `__main__` the only
  caller besides two declared pieces of test support, and a new surface with no door fails. A
  door hands out what its `__all__` lists and nothing else, so with the engine's withholding
  `SweepHealth` the class is unnameable from outside, as `check-seams` and `engine/index.ts` make
  it for `main.ts` — the omission alone holds nothing where any submodule is one import away. Its
  own tests live at the mirrored path under `tests/`, and only they may reach in) and
  `tests/test_no_trading.py`
  (no order placed, modified, cancelled or exercised outside `optionality_backend/trading/`, which
  must not exist until a trading ADR creates it; the forbidden names and the reader that applies
  them are the library's `optionality.no_trading`, imported by name, whose own suite re-derives
  them from `ib_async`'s source and holds the library to the same rule with no door). All three run
  against fixture trees. `tests/engine/` runs on a VIRTUAL-TIME loop (`tests/engine/conftest.py`,
  through pytest-asyncio's loop-factory hook): the scheduler's suite keeps the TypeScript's real
  intervals and deadlines and sleeps for none of them, and an exception a timer callback raised,
  which a real loop only logs, errors the test. Never released:
  it runs from the working tree, as `backend/` does.
  **`tests/scenarios/`** is the door scenarios' Python runner (ADR 0021, phase 2), mirroring
  `backend/testing/scenarios/`: `world.py` builds a scenario's database with the backend's own
  `db/open.create_database` (from `schema/schema.sql`, STAMPED), as `world.ts` calls `createDatabase`, fills it and reads it back — the TypeScript's database cell for
  cell, storage class and stored bytes, all but the stamp's own time (measured ONCE, by hand, over
  all 120 worlds on 2026-11-09: no gate can run both languages), and round-tripped against every
  file by `test_scenario_world.py`, which IS a gate; `compare.py` is the README's "Comparing" (`1` is `1.0`,
  `True` is not `1`, key order is nothing, an extra key is a difference); `doors.py` runs the
  three doors in `doors.ts`'s four steps. **`backend.py` is THE SEAM**: `build(world)` returns the
  Python backend on a world — since phase 3 the HTTP door (`create_app` on the world's database,
  Settings read from its `.env` lines), driven through `httpx2.ASGITransport` on an
  `asyncio.Runner` the service owns, in the caller's thread. Not FastAPI's `TestClient`: it runs the
  app on a loop in a thread of its own, and the database, opened with sqlite3's same-thread check ON
  so that it holds the one-loop rule, refuses the first query there. A door not yet ported must
  RAISE, never do nothing (`sweep` and `handle_update` raise `NotPorted` until phase 4): two
  scenarios expect nothing at all, and an empty backend passes both. `backlog.py` holds the
  shrinking list: a listed scenario that passes FAILS ("take it off the backlog"), one not listed
  must pass, a listed one that no longer exists fails, and the list is written out — a test reads
  its syntax — so a new scenario joins it only in a diff. `test_scenario_runner.py` holds all of
  that against small worlds and a fake backend, because a suite of skips — all 120 scenarios were,
  when it was written on 2026-11-09 — cannot show a runner compares anything.
  **How it starts**: `python -m optionality_backend --env-file=.env`, which is `__main__.py`, the
  port of `main.ts`, in the order `listen.py`'s docstring gives the lock (.env, port, settings,
  database, vendors, sweep, app, bot, startup line). `entrypoints/http/listen.py` takes the port
  first, as `listen.ts` does — a socket it binds itself and hands to uvicorn, with `SO_REUSEADDR` as
  libuv sets it (without it a restart is refused for ~30s by TIME_WAIT and reads "another backend
  is running") and uvicorn's signal handling, logging and access log off. The bot is started, as
  `main.ts` starts it, only when `OPTIONALITY_BOT=1` AND Telegram has a token and a chat, and is
  stopped first; `tests/test_main.py` boots it against a fake Telegram on 127.0.0.1 (a script
  points `telegram.API` there), never the real one. Every way out is `exit_now` — the exit line,
  then `os._exit`, as `process.exit` leaves — because the interpreter's own exit joins every
  non-daemon thread, and the moomoo SDK's connect retries a dead OpenD for ever on one: a stop
  during an OpenD outage would otherwise wait for launchd's SIGKILL (`tests/test_main.py` boots it
  against TEST-NET-1 and stops it mid-retry). Its logging sends INFO to stdout and WARNING up to
  stderr, as `console` splits them, and holds every library at WARNING: httpx2 logs each request at
  INFO, and Telegram's URL carries the bot token.
  `.env` reaches it as `--env-file=.env`, read by `env.load_env_file`: Node's own reader ported
  branch for branch and held to the real `node --env-file`, because `python-dotenv` reads the same
  file differently (a `#` inside a value, `${VAR}`).

## Invariants — user-ratified in design sessions; do not "fix" without asking

- Every call for **market data** is a single bounded one: the sweep, `/quotes`, `/references`,
  `/positions/values` (outside the session only for the holdings with no close, usually none —
  see below) and the creation probes (`POST /monitors`, `/positions`, `/references` and
  `/spreads`, which probes every leg of every spread in ONE call — at most 32 legs in all, six
  to a spread, #334). Widened from "every call to the Provider" by ADR
  0019, whose Provider-only wording is deprecated: a Reference may name a vendor the rest of the
  service does not use, and left Provider-specific the rule would have permitted an UNBOUNDED
  call to one — a loophole that change itself created. **The MCP door adds ONE call, and it is
  capped** (ADR 0027, superseding ADR 0026's "no tool prices a contract the service does not
  already watch"): `GET /spreads/quote` — the `price_spreads` tool — prices any SPX structure an
  agent names in one bounded batch (at most 32 legs, six to a structure), shared for 5s by the same
  contracts at any entry, and at most `SPREAD_QUOTE_CALLS_PER_30S` (default 12 of moomoo's 60) such calls
  in any 30 seconds whoever asks, HTTP or MCP — over it a 429 saying when. The door's other live
  tools ARE `/quotes`, `/positions/values` and `/references`, read through the app itself
  behind a 5-second cache shared by every agent, so however many agents loop, each of those three
  is made at most once per 5s on their behalf. An agent's `add_rule` (ADR 0028, off unless
  `MCP_WRITES`) is `POST /monitors`' own creation probe, and its `record_holding` (ADR 0029, off
  unless `MCP_WRITES_POSITIONS` too) `POST /positions`', at most `MCP_WRITES_PER_10_MIN` (10) writes
  of either kind in any ten minutes. The payoff at expiry (`GET /positions/{id}/payoff`,
  `POST /positions/payoff`, #291) is not on that list because it asks for NO market data: legs,
  an Entry and a count, and its door scenarios run with the Provider down. Nor are a holding's daily
  samples (`GET /positions/{id}/samples`, #295): stored history, read once when a holding's history
  is drawn — the desk's inspector or a phone sheet opened outside the session (#372, #374),
  where it starts open, or a history section opened by hand (#353) — and never
  polled, with a door scenario run with the Provider down; nor a watched rule's
  (`GET /monitors/{id}/samples`, #402), nor each rule's last close (`GET /monitors/closes`, #402): a
  database read the page makes out of the session and whenever `/quotes` fails, with a door scenario
  run with the Provider down. Nor is moomoo's GetUserInfo (#464): the account's quote grade, which
  prices nothing, read once per OpenD connection episode after a fetch that worked, and a failed read
  again at most once every 30 minutes (`GRADE_RETRY_MS`) — never per sweep or poll, never by `/health`
  — under the snapshot's own deadline, and failing nothing when it fails; only the latest read sent
  settles it. `/health`'s `provider.quote_grade` serves what was last read, and beside a grade kept
  through a failed read, a `reason` saying so. **The IBKR account is the one thing HELD rather than
  read in a bounded call** (`GET /account`, #470 and #477; ADR 0031, amending ADR 0019's rule and ADR
  0030's bounded read for the account ALONE), and it asks for no market data: the account's updates
  and its P&L streams, subscribed on the service's one IB connection only while `GET /account` is
  asked, answered from memory with no IB call per request, and released 90 seconds after the last
  ask; a lost connection is watched again while the hold is up. The page is its only reader: never
  the sweep, the alarms, the bot, the MCP door or the book, never on a timer of the service's own,
  and stored nowhere. `/references` makes one bounded call per
  SOURCE in use, not per Reference, and a dead vendor dashes its own rows and nobody else's. (`/spx/quote` was a sixth until #199 dropped it:
  nothing called it, and the bot's `/snapshot` answers the same question in-process.) (The dashboard's BOOK polls `/quotes` always —
  the one page that does not is the account page at `/opt/account` (#471), which polls only
  `/account`, at its own cadence while in view, and nothing of the book's: the two are separate
  pages, so neither polls while the other is shown.
  By New York's session (09:30–16:15, weekdays; `frontend/src/session.ts`) and by nothing
  else — the page has no mode (#371, #375): in session it polls `/positions/values` and `/references` with it — three calls
  per poll per open tab, where the old page made two — and in the Curb (16:15–17:00) and overnight
  (Cboe GTH, 20:15–09:25 New York, Sunday 20:15 starting Monday's trade date) EXACTLY as in session,
  since SPX options trade then (`marketPhase`, #416); only while nothing trades does it read those two once
  each time it is asked — on opening, at each edge of the session (one slept through included), on
  the header's refresh button, on opening Settings, and after every write the page makes — and polls neither.) `/references` is a call of its own rather than part of that batch for containment, not for cost:
  moomoo rejects a whole batch for one bad code and the containment loop drops only a code it
  NAMES, so a class refusal (`US..SPX`, which is the first thing a reasonable person types) would
  blank every row the owner acts on. It is also the one route that cannot fail: a Provider that is
  wholly down leaves each Reference a dash with its own sentence (ADR 0018). This read "one worker thread owns run execution, and these are the exceptions"
  until phase 10 retired the worker with the run pipeline it existed for (ADR 0014), and named OpenD until
  ADR 0015 made the vendor one Provider among others — `OPTIONALITY_PROVIDER` chooses, and the rule holds
  for whichever answers.
- The whole watchlist is ONE snapshot call per sweep (combo legs join the batch, deduped).
  **The dashboard's poll is a live call of its own** — `/quotes`, one batch per poll per open tab — so its
  figures are current rather than up to one sweep old, and polling faster is NOT free (ADR 0010). What the
  earlier wording promised still holds and is what matters: a row's value and its 🔔 come from the same
  instant. That is now true by construction — `buildEntries` reads the watched figure once and derives both
  the `fill` figure and the bell from it, with `isBreached`, the engine's own predicate. The engine is untouched:
  the stored `triggered`, the cooldowns and the Telegram messages remain the sweep's business, and the
  dashboard's bell may therefore lead or lag what has been sent. The engine keeps NO cached view of its
  last batch: `MonitorSweeper.cachedQuotes` was the cached alternative, no route ever called it, and it was
  REMOVED for that reason — which is what dropped `watchlist.ts`, `monitors.ts`, `domain/exit.ts` and
  `domain/timefmt.ts` out of the alarm engine's imports entirely (ADR 0010, amended).
- Vocabulary: a **Position** is the stored record of something owned; a **Holding** is that record
  VALUED — what it is worth and where it stands against its exit schedule. One concept at two
  stages, which is why `holdings.ts` is the valuation of positions and keeps its name: both words
  are public, the dashboard asks `/positions/values` and the bot asks `/holdings`, and renaming
  either would be an API change for a glossary's sake (ADR 0020).
- Vocabulary: "quote(s)" = live market data, everywhere. moomoo's "snapshot" jargon stays out of the API.
- A provider is reported two ways, because they measure different things (both counts kept as the
  time they were sized for at `.env`'s interval when the page chooses another, ADR 0025). `DEGRADED_AFTER_FAILURES`
  counts CONSECUTIVE failed sweeps — how long a failure lasted — and `FLAPPING_AFTER_FAILURES`
  counts them inside `FLAPPING_WINDOW_SECONDS` whatever happened between — how often one happens.
  The second exists because the first is blind to a provider that keeps dropping and recovering:
  on 2026-11-08 a watchdog killed OpenD 27s after every start for an hour, every success reset the
  consecutive counter, and the service said nothing while `/quotes` 502ed in the gaps. Only one of
  the two speaks per sweep — two notices about one unavailable provider is the noise that teaches
  somebody to stop reading the channel (`domain/degraded.ts`, `domain/flapping.ts`).
- Alarms: the 🔔 flips truthfully at the EXACT threshold — no value hysteresis. `ALARM_COOLDOWN_SECONDS`
  throttles state-change messages; `ALARM_REPEAT_SECONDS` re-reminds persisting breaches. `compare: abs|signed`
  (signed → negative thresholds legal, exactly 0 never).
- Retention: creation is gated by a live contract-existence probe (strict — rejects while OpenD is down).
  A rule the engine cannot evaluate → quarantine (disable + Telegram notice, NEVER delete), for either
  fault: an unknown contract, or a watched figure that has not arrived for `QUARANTINE_AFTER_SILENT_SWEEPS`
  consecutive sweeps (observed, never declared — what a provider serves depends on the account, not on its
  code; 0 only logs). A HOLDING whose stored row cannot be read (`toPosition` refuses it — legs that are
  not legs, an Entry of text, an expiry that is no date) never fails the book (#422, the owner's
  decision): `/positions/values`, `GET /positions` and the bot's `/holdings` value every other holding
  and list it with its id and the reader's reason (`unreadable`), so it can be deleted; the routes that
  need its legs answer 422 saying why, and linking, adoption and a close read only readable holdings
  (`readableOpenPositions`). An UNQUOTED book is HELD, not counted (#380): a price rule (`mid_price`) whose legs
  all came back but not all with a two-sided quote — moomoo's 0/0 out of hours, IB Gateway's empty sides,
  the open quoting one leg first — is neither evaluated nor counted toward quarantine, at any hour, by
  the batch and never the clock (`holdsWithoutQuote`): its bell, figure and last check stay as the last
  quoted sweep left them and nothing is said. A mid is a price only with an ask above zero, by ONE rule
  every vendor's mapping shares in both languages (`midPrice`, `domain/quote.ts`); the raw sides are kept.
  Expired monitors: mute with notice, auto-delete after `EXPIRED_RETENTION_DAYS`.
  Nothing else is ever auto-deleted, and no save deletes anything (ADR 0032, #501, retiring #322's
  replacement and #336's carried bell): a rule is deleted by the owner's DELETE or `/unwatch` and by
  expiry retention alone. A contract or spread may carry SEVERAL rules on one field — an entry signal
  and a stop — and only an EXACT copy (code, field, direction, compare and threshold) is refused, at
  every door, with migration 0017's `uq_monitor_rule` as the backstop. `POST /spreads` recording a
  spread as HELD makes the holding's rules BESIDE what is there: a WATCH rule (linked to no open
  holding) on a (code, field) it makes stays a watch rule — unlinked, its bell kept, still on after
  the holding closes — named by the form before the save ("Kept beside this holding's rules: …") and
  by the toast after; one set EXACTLY as a rule it makes is attached to the new holding as it is, bell
  and all, rather than copied — switched back on if it was muted by hand (`manual`), left off if the
  service switched it off; an exact copy of another open holding's rule is a 409 asking for a
  different threshold. Each new rule starts with its own bell. `adoptOrphanMonitors` skips a rule
  linked to no holding on a (code, field) a rule linked to an open holding watches — derived each
  time, no column — so the kept watch rule is adoptable again once that holding closes. A combo name
  means ONE structure (expiry, legs, signs and quantities): a new combo, a spread's value rule or a
  rename onto a name a combo of other legs uses is refused; PATCH renames one rule, the bot's
  `/rename` every rule of the name; a quantity correction takes the watch combos under the holding's
  name that valued its old structure to the new quantities too. Lists are ordered `created_at, id` last, so a holding's OWN rule,
  where it has two on a field, is its oldest. A holding that ends is CLOSED, not deleted (ADR 0022): kept with
  its samples, out of everything live (`openPositions` — the sweep, `/positions/values`, linking), its
  rules unlinked — handed first to any open holding still holding their contracts (a roll), and
  disabled as `holding-closed` only when nothing open does — so no monitor is ever linked to a closed
  holding. What it made is `realized_points` — points, not P&L, because a closed holding has no quote
  to give a contract size; its Exit is signed like Cost to close (a long's sale is NEGATIVE). A
  backdated close hides later samples from every reader and deletes none. A mistyped close is
  corrected by PATCH (`exit`, `closed_on`); DELETE is for a holding recorded by mistake, and still
  takes the samples. A held leg's QUANTITY typed wrong is corrected by the same PATCH (`legs`, the
  same contracts and sides, only `qty` differing; refused on a closed holding, #359): the samples are
  kept AS THEY ARE — no sample stores a leg's price, so none is re-summed — and `qty_corrected_at`
  marks those summed before it (`/samples`' `before_correction`; `/vol` withholds a gap read off
  one). Every rule that valued exactly the structure takes the new quantities, unrung, its name
  kept; every rule linked to the holding gets the scope it now has (`correct-legs.ts`).
- Daily samples are the day's CLOSE: written freely only from 09:30 to 16:15 New York, the options'
  close (`inSampleHours`), so the last sweep by then stays and no overnight mark replaces it — on EVERY
  calendar day, weekends included, because the vol chain steps exactly one day (ADR 0011, amended
  2026-11-10). A day with no row is FILLED whatever the hour (a trade recorded after the close, a
  session missed whole); a row observed before its day's 09:30 is PROVISIONAL — restamped in the hours
  even if unchanged, replaced after the close — and a settled row is only ever COMPLETED out of hours
  (missing IV or vega, from a sweep with both), never changed (`takesSample`). Every write stamps
  `observed_at`, so an off-close point is marked. **A sample stores a REGULAR session's price only**
  (`sampledPrice`, #416): a reading in GTH, the Curb, a weekend or any hour outside a weekday's
  09:30–16:15 keeps its IV, vega and delta with the Cost to close (a watched day's mids) EMPTY, and
  never replaces a stored price — so a PRICED row missing its vega is no longer completed after the
  close. Every reader reads a regular session's price only (`takenInSession`): `closeSample` (no
  fallback to another timing, nor to a row with no stamp), `paceExplained`, a rule's last close, and
  the burndown (`/samples` serves such a price as none). Migration 0015 cleared those already stored.
  Each carries per-leg IV, vega and delta, all-or-nothing per map, each gated on its own.
  Its Cost to close may be EMPTY (#380, migration 0012): a sweep with no two-sided quote for a leg (out
  of hours) still keeps the day for its vol readings, which the chain needs, and an empty cost NEVER
  replaces a stored one, at any hour; after the close a costless row is complete by its IV and vega
  alone (ADR 0011, amended 2026-11-14 and 2026-11-16). The burndown draws no point for it and does not
  call it missed, and `/vol`'s split skips it: taken at the last day with a cost, vol part included. A sweep that read nothing at all (a leg not returned) writes no row.
  And SPX's price as that sweep's batch implied it (`derivedSpx`, ADR 0024), null where it could not;
  it is never taken from a Reference, here or on `/quotes` and `/positions/values`, which carry it too —
  there, outside the regular session, with `spx_reason` saying it is the last close's level beside the
  price (`sessionSpx`, #416): the index is not computed then, and it is never presented as current.
  **What is watched is sampled the same way** (`watch_samples`, #402): a row per day for every set of
  contracts an ENABLED rule watches, from the sweep's own batch, under the same rules — keyed by the
  CONTRACTS (sorted codes, no signs, no quantities), not a rule, storing each contract's mid rather
  than a value, so a rule's price (its signs) and a holding's Cost to close (by side) are worked out
  when read. Contracts an open holding holds exactly are the holding's rows only. Never deleted, by
  anything: a rule edited, replaced or deleted keeps its history. A holding reads the days before it
  was entered apart (`before_entry`), so `position_samples` and its readers never see one.
  And the batch's contract size (`contract_size`, migration 0013, #380), so a close values a P&L with no
  Provider call; rows written before it were NOT backfilled (nothing stored says a size, and 100 is the
  assumption `contractSize` refuses), so a holding valued from one has its P&L dashed.
- Out of New York's SESSION — `inSession`: 09:30:00–16:15:00 New York, Monday to Friday, both ends
  included, holidays not detected (the page's own edges) — a holding is valued from its LATEST CLOSE,
  not from the Provider, in `/positions/values` and the bot's `/holdings` alike (`holdings.ts`, #380;
  ADR 0023, amended 2026-11-14) — EXCEPT in the Curb and overnight (GTH, `marketPhase`), where SPX
  options trade and moomoo quotes them live: there a holding is valued LIVE where every leg has a
  two-sided quote, and from its close where one has none (#416; the page and `/holdings` say
  "overnight session — live quotes, thin"). moomoo quotes every option bid 0 / ask 0 only while
  nothing trades. `valuesFromClose` decides per holding: in the session always live; in the Curb and
  GTH live where quoted; otherwise the latest row with a Cost to close taken IN the session — a
  weekday's hours, so a weekend row is never "the close" (`closeSample`), and nothing else since #416
  (`valued_timing`, from `valuedTiming`); a row summed before a quantity correction is no candidate; and a
  holding with no such row is valued live — a dash, never 0. In the session, the Curb and GTH every
  holding is asked for in the one batch; while nothing trades only the holdings valued live are asked
  for, so a book wholly valued from its closes makes NO market-data call — and out of the session a
  FAILED call costs only the holdings it would have priced: each a dash with `valued_reason` (the
  502's words), the rest served from their closes, where it was a 502 for the whole book (#387). In
  the session a failed call is still the whole answer's 502. A close's Levels, schedule
  and pace are at ITS OWN DTE, while the holding's `dte` and `manage_by_due` are today's; its greeks
  are its legs' stored delta and vega (no gamma or theta stored: dashes), its strike distances its
  stored SPX and IVs. The answer says `valued_from`, `valued_on` and `valued_timing`, and its
  `fetched_at` is the row's observed time, so the page's chips and market-closed line ("market
  closed — as of the close, Fri 20261113 16:14 ET", New York's clock) and the bot's one line under its
  table say which close. The manage-by notice, sent once, is HELD until it has a cost to say, and
  it is the cost the page and the bot say (#387): the batch's in the session (and in the Curb and GTH
  where it quotes every leg, #416), and otherwise the latest close's, named, even where the batch
  prices the holding — but at most until a whole weekday
  session has closed inside the window (`sessionClosedSince`), after which it goes without its "now"
  line, stamped. The
  watchlist has no close: out of the session the page says a price rule's last reading beside its
  dash, its time on New York's clock as the close's is, and only one read IN the session (`frontend/src/lastknown.ts`), because a pre-#380 out-of-hours
  reading may be a stored 0.
- Combos: values are signed sums under the user's chosen leg signs; NO partial sums (any missing leg skips the
  combo); greeks are signed sums of the value; IV is never summed. A leg may carry a QUANTITY (`qty`, a whole
  number 1–10, absent is 1, stored only where it is not 1; #351): it multiplies that leg's signed figure in
  every sum — a combo's value and greeks, Cost to close, `costToCloseOf`, the payoff, the vol split — and a
  Contract is one leg with a quantity, never repeated, so "held twice" stays a fact about two holdings.
- Telegram tables: ~40 monospace chars per row, four columns max — a new question gets a new command
  (`/quotes`, `/greeks`, `/vol`), never a fifth column. `<pre>` + `parse_mode: HTML` only for table replies.
  A rule is written in its SHORT form everywhere (#388) — `|Δ| ≥ 0.20`, `close ≥ 9.44`, the figure
  as served with a real minus, `↑0.113` / `▲ past 0.050` — by the domain's `ruleShort`,
  `figureShort` and `distanceShort` (`alarm.ts`), in every alarm, reminder, clear, quarantine and
  expiry message and in `/monitors` (contract, rule, last, state), and drawn so on the dashboard,
  whose copy (`needs.ts`) is held to their golden cases. ONE vocabulary (#404): a price is `value`,
  a spread's and a contract's alike, and the Greeks are `Δ Γ Θ ν` — in the short form AND in the
  page's full sentence (`needs.ts`'s `fieldWords`, held to the same cases), which also takes the
  short form's places and its real minus; only a held credit's stop is said apart, `close ≥` short
  and `cost to close ≥` in full. `|value|` made `/monitors`' widest row 43 (`TABLE_WIDTH`); since 2026-11-17 a contract
  (`20261218 C7300`) is never cut to fit (`isContract`) — a row runs wide instead.
- Timestamps: storage is UTC; display converts via `DISPLAY_TZ`. moomoo `update_time` arrives naive US-Eastern
  and means LAST TRADE, not freshness — `fetched_at` is freshness.
- Config: behavior knobs live in `.env` (which mirrors `.env.example`'s structure — active lines are overrides,
  commented lines show defaults); viewer preferences (dashboard refresh) live in browser cookies. No DB config
  layer — with ONE exception, by name (ADR 0025, the owner's decision of 2026-11-17, #442): the SWEEP'S
  INTERVAL, set from the page's Settings ("service sweeps every": 5, 10, 15, 30 or 60s, or "default"),
  stored in `sweep_interval` (one row at most; none means `.env`'s `MONITOR_INTERVAL_SECONDS`, which stays
  the default), written by `PATCH /settings`, served in force by `/health` (`sweep_seconds`,
  `sweep_source`, `sweep_refused`), and READ at every tick so a choice applies at the next sweep with no
  restart. A stored value that is not a preset got in by hand: refused when read, logged once when it
  appears and once when it clears, `.env`'s used — never a crash. Since the thresholds move with the
  interval, the degraded RECOVERY and its reminders are decided by whether the owner was told
  (`lastNoticeAt`), never by the count read against today's threshold. Every knob COUNTED IN SWEEPS keeps the TIME it was sized for at `.env`'s interval, not its count
  (`domain/cadence.ts`'s `sweepsFor`, rounded up; `sweep-interval.ts`'s `atInterval`):
  `DEGRADED_AFTER_FAILURES`, `QUARANTINE_AFTER_SILENT_SWEEPS` and `FLAPPING_AFTER_FAILURES` — at 5s, 15,
  30 and 15 sweeps — and `STALE_AFTER_SWEEPS`, with a floor of four intervals (`engine/health.ts`'s
  `staleAfterSeconds`). A second knob in the database is a migration and an ADR, never a row.
- Behind the path-stripping proxy the browser sees `/opt/...` while the app sees `/...`. The bundle is built
  for its prefix (`UI_BASE`), and `ROOT_PATH` tells the API's `/docs` and `/openapi.json` theirs.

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
- **`com.optionality.api` runs ONE backend under one label** (ADR 0021, Decision 3), so exactly one
  is ever loaded: one port (each backend takes it FIRST, and it is the lock), one database, one
  `getUpdates` consumer. `make use BACKEND=ts|python` switches it: `tools/use-backend.mjs` renders
  the plist from `deploy/macos/optionality-api.launchd.plist.template` (never by hand), the
  backup is `make deploy`'s, and the switch boots the running backend out, waits for it and its
  port to be gone (so a 200 cannot come from something else holding 31415), boots the chosen one in
  and waits for `/health` — saying, if any step fails, that NOTHING is loaded and that
  `make use BACKEND=ts` puts the TypeScript back. The two renderings differ in what runs and nothing
  else: `node --env-file=.env backend/src/main.ts`, or `<repo>/.venv/bin/python -m
  optionality_backend --env-file=.env` — the uv environment's interpreter by absolute path,
  because launchd's PATH is minimal, running the working tree because uv installs the workspace
  editable, plus `PYTHONUNBUFFERED=1` because the log is the only witness of a boot that failed.
  **The guard** refuses the Python while `python-backend/tests/scenarios/backlog.py` names any
  scenario (it prints `N of M door scenarios ported` and each door still missing), while any
  TypeScript backend module has no Python port (`N of M backend modules ported`, each one named —
  measured from the TREE by `check-module-map.mjs`'s `unported`), while
  `python-backend/src/optionality_backend/__main__.py` does not exist, or while `.venv/bin/python`
  is not installed. The modules as well as the scenarios, because the scenarios hold what the two
  backends DO and reach only what a door reaches: `openapi.ts` was the last module ported, and until
  its scenarios came with it `/docs` and `/openapi.json` were nobody's door.
  Every road to a Python plist goes through it — `make use`, `make launchd-api-install
  BACKEND=python` and `make deploy`'s restart — and there is no override. Since 2026-11-10 it
  refuses nothing — every scenario passes (`make test`'s last line, "door scenarios: N of M
  ported", counts them) and every module is ported — and it stays,
  because a TypeScript change that lands without its Python is a tree it must refuse.
  **A drill** — the
  Python live for a while, by hand, then back — is run when the owner asks and never on a
  schedule: only a drill shows launchd, the real vendors and the switch itself working, and it
  waits for the guard. `DRY_RUN=1 node tools/use-backend.mjs switch <backend>` prints the switch
  without doing any of it.
- **OpenD's config is outside the repo and an OpenD upgrade resets it.** The service reaches OpenD
  only over its websocket (`MOOMOO_WS_PORT`, 33333), authenticated by `MOOMOO_WS_KEY` — a secret
  we make up, held in `.env` in clear and in `~/_workspace/OpenD/OpenD.xml` as its MD5
  (`.env.example` shows the lines). OpenD's console `update` rewrites `OpenD.xml` with the stock
  file, which comments out the websocket and the telnet console: on 2026-11-11 the sweep then failed
  for an hour with "OpenD login timed out" while OpenD said "Login successful". After any OpenD
  upgrade, check that something listens on 33333.
- **`com.optionality.opend`** (`make launchd-opend-install`) watches OpenD, which everything else
  depends on and nothing was watching: it exited cleanly after 23 days up on 2026-11-08 and the
  sweep failed 646 times over 2h42m. A TIMER every 60s calling `~/openD.sh ensure`, not KeepAlive,
  for two reasons: that script backgrounds OpenD and returns, so KeepAlive would see the job end
  and restart it for ever; and KeepAlive can only see whether a process EXISTS, where the failure
  that matters is an OpenD up with its websocket port shut — which looks healthy to the operating
  system while the dashboard shows dashes. `ensure` starts a dead OpenD and otherwise mostly
  REPORTS, because a restart a minute against an expired credential is a watchdog flapping a
  provider: one up without a confirmed session; one whose websocket is shut, or OFF in
  `OpenD.xml` (the 2026-11-11 failure above); and one whose API port is shut, which usually means
  it is waiting at a login prompt. It restarts only an OpenD IT started (`opend.pid`), alone, whose
  API port has been shut for 15 minutes (`OPEND_RESTART_AFTER`) — ONCE per shut episode, which
  lasts until the port opens, because a rejected credential leaves the new OpenD at the same
  prompt — and NEVER stops one it did not start: on 2026-11-12 it read a shut port as a husk, restarted every minute, and killed the OpenD
  the owner had started by hand to log in. A report is said once and then every 30 minutes while
  it stands (`OPEND_REPORT_EVERY`). `opend.sh stop`, run by hand, stops EVERY OpenD.
  `tools/opend.test.mjs` holds all of it against a fake OpenD and a stub `pgrep`.
  **`AbandonProcessGroup` is not optional here.** `opend.sh start` backgrounds OpenD and returns,
  and launchd tears down the rest of a job's process group when the job's own process exits —
  taking OpenD with it. Without that key the watchdog killed what it started, 27 seconds after
  every tick: 39 starts in an hour, each one looking successful in its log, and `/quotes` 502ing
  in the gaps. It survived three kill-and-recover demonstrations because every check came seconds
  after the restart. A process-supervision change is verified by watching it STAY up.
  **Two copies of that script exist on purpose.** `deploy/macos/opend.sh` is committed and is the one
  the agent runs — so the version-controlled copy is the one whose behaviour you see. `~/openD.sh`
  is the owner's and must keep working with NO repository cloned, which is why it is a copy rather
  than a symlink. `make check-opend` fails when they differ and is part of `make check`, the same
  arrangement `check-ui` uses for the committed bundle; `make opend-sync` copies the committed one
  over the other, keeping its account line. The ONE difference by design is that account:
  `deploy/macos/opend.sh` has none, `~/openD.sh` keeps a literal default, and
  `make launchd-opend-install` stamps `OPEND_LOGIN_ACCOUNT` from `.env` into the generated agent —
  which lives outside the repo, so the account is only ever where git does not look. That target
  refuses to install when it is unset, because an agent that restarts a failing login every 60
  seconds is a measured failure mode rather than a hypothetical. `make opend-logs` follows it.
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
- The Telegram bot token allows ONE `getUpdates` consumer: never run two service instances against it, and
  avoid external `getUpdates` curls while the service runs.

## Building issues

Issues are filed, built, merged and deployed through the `relay` skills (`file-issue`,
`build-issue`; from juchengquan/claude-osprey). The values below are this repository's; the
procedure is the skills'.

- **Check:** `make check`, on exactly the committed tree.
- **Extra tests:** `bun run --cwd frontend test` (the jsdom suite), 3 runs in a row: it has had load
  flakes.
- **Worktree setup:** `bun install --frozen-lockfile`; `uv sync --all-packages --locked -q`.
- **Protected paths:** `~/_repository/optionality`, the live tree: Caddy serves its `frontend/dist`
  and the API runs its code. Only `make deploy` moves it; never build, pull or fast-forward there.
- **Generated files:** `testdata/golden/`, the vendor field corpus (`testdata/vendors/*-fields.json`
  and `testdata/vendors/ibkr-gateway/expected/`; the recordings beside them are inputs) and the
  golden stamps (`typescript/src/golden.ts`, `python/src/optionality/_ported.py`) via `make cases`;
  `testdata/scenarios/` and `schema/api/` via `make scenarios`; `frontend/dist` via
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
- **Deploy:** from `~/_repository/optionality`, `make deploy`; then the command its last line
  prints on success, `next: make deploy-check SINCE="<when the deploy began>"` with that time filled
  in (#493; a failed deploy prints none) — `tools/deploy-check.mjs`, #488 — read-only, one PASS or FAIL
  line per check, non-zero when any fails, and show what it printed. It checks, and these are no
  longer done by hand:
  - `/health`: db, provider, last sweep ok, and `golden_cases` equal to `typescript/src/golden.ts`;
  - the API's start time (the process listening on 31415) later than `SINCE`, and the newest
    `data/optionality-ts.db.bak-<stamp>` (without `SINCE` both are printed, not judged);
  - on the real tailnet URL (its name read from `tailscale status --json`, never printed): `no-store`
    on both pages, `immutable` on every asset they name, zstd and gzip each when asked for;
  - both pages in Chromium, every non-GET request aborted, at desk 1440 and on the iPhone 13
    profile (the account page at desk 900 too): console errors, failed requests, API answers
    outside 2xx, horizontal overflow, each page none of the other's code, and the account page's
    sections in order, its live line and its 1 s reads; full-page screenshots in a temporary
    directory it prints last — read them.

  By hand still, for a migration: `pragma table_info` of what changed, every row survived, and
  `pragma integrity_check`. A separate target, never a step of `make deploy`: a failed check after
  the tree has moved is not a failed deploy, and what to do about it is the owner's call. A live
  run does to the service what a person opening the two pages does: each account-page run holds
  the IB account watch while it reads (released 90 s after the last read), and each book run polls
  `/quotes` against the moomoo budget the sweep shares. It installs nothing (no Chromium is a FAIL
  saying to run `make playwright-chromium`), and prints neither the tailnet's name nor the home
  directory. `HOST`, `API_PORT` and `DATA_DIR` are read only from make's command line.

  A change to live data is the owner's call each time: the named backup is
  `data/optionality-ts.db.bak-pre-<what>-<stamp>`, kept for good.
- **Sign-off:** commits end with the attribution lines the session gives; PR bodies end with the
  "🤖 Generated with [Claude Code](https://claude.com/claude-code)" line.
