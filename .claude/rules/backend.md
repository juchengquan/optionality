---
paths:
  - "backend/**"
  - "python-backend/src/**"
---

# The TypeScript backend, which the Python one mirrors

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
  `entrypoints/mcp/` is in `mcp.md`), **`engine/`** (the alarm engine behind ONE DOOR, `engine/index.ts`: `sweeper.ts` (the sweep),
  `health.ts` (its account of itself — the WHOLE of `ports.ts`'s `SweeperPort`) and `scheduler.ts`
  (the sweep loop and its watchdog — NOT dead code: it is what drives the alarms). `main.ts` is the
  only thing outside that needs any of them, and `make check-seams` holds it there, so a route or a
  bot command cannot start a sweep — they get the read-only `SweeperPort` in `deps`. The door
  deliberately does NOT export `SweepHealth`: #230's mutation sweep found that a freshly
  constructed one in `main.ts` typechecked and passed all 143 route, app and boot tests while
  describing a service whose `/health` says "starting" for ever as the sweeps run. Withholding the
  class makes that unwritable rather than merely caught — `main.ts` now fails to COMPILE.
  `notify.ts` stays outside, because the MCP door speaks through it too, and it must be ONE: `main.ts`
  makes the process's only `Outbox` and hands it to the sweep and to that door, so that what waits for
  Telegram goes out in the order it was said (#576; what is retried, and how, is in
  `rules-and-holdings.md`)),
  **`log.ts`** (the process's log, #576: `main.ts` imports it FIRST, and nothing else imports it, because
  it works by being loaded. Every entry starts with the time, to the second, in `DISPLAY_TZ` —
  `2026-12-27 00:15:25+08:00 SIGTERM: stopping` — once per entry, on its first line only; the words after
  it are the caller's, and a `%` in them is never a format. It wraps `console`, so a caller writes
  `console.error(…)` as ever and never a time of its own, and it says every way out, an error nobody
  caught included. `log.test.ts` runs it in processes of its own and `main.test.ts` boots the service),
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
  contract's own mid), never summed. And `account.ts` behind `GET /account/ibkr` (#470, ADR 0030; held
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
- `entrypoints/http/hc.types.ts` — `hc<AppType>` against a hand-written call for every endpoint (ADR 0009, phase 5),
  so a route whose shape changed is a compile error in the frontend rather than a blank cell at the
  end of a sweep. Nothing imports it; `make typecheck` is what runs it. Its COVERAGE is the whole
  value and was held by nobody — complete by diligence, with no file a seventeenth endpoint would
  have broken — so its sibling test takes the endpoint list from `/openapi.json`, which is built
  from the routes, and names any the client does not call.
- `backend/testing/` — the test harness, deliberately outside `src/` (see `AGENTS.md`, Testing conventions). `sweep.ts`
  holds the rows a sweep test needs, shared by `sweeper.test.ts` and `positions.test.ts`: the sampler and
  the holding's notices are `positions.ts`'s, and the first two spent 494 lines inside the alarm engine's suite, because
  that is where the batch they read happened to be.
