---
paths:
  - "backend/src/{engine,vendors}/**"
  - "python-backend/src/optionality_backend/{engine,vendors}/**"
  - "backend/src/entrypoints/**"
  - "python-backend/src/optionality_backend/entrypoints/**"
  - "backend/src/{account,create-monitor,create-spread,holdings,monitors,ports,price-spreads,references,sweep-interval,watchlist}.ts"
  - "python-backend/src/optionality_backend/{account,create_monitor,create_spread,holdings,monitors,ports,price_spreads,references,sweep_interval,watchlist}.py"
  - "typescript/src/quotes.ts"
  - "typescript/src/vendors/**"
  - "typescript/src/domain/{cadence,degraded,expiry,flapping,monitor,quote,reference}.ts"
  - "python/src/optionality/{cadence,degraded,expiry,flapping,monitor,quote,quotes,reference,opend,ibkr,yahoo}.py"
  - "schema/mcp/**"
  - "frontend/src/account/**"
  - "frontend/src/*.{ts,tsx}"
  - "frontend/src/shared/**"
---

# Invariants: market data

The full text of these invariants — user-ratified in design sessions; do not "fix" without asking.
`AGENTS.md` has the short form; where the two seem to differ, this holds.
"See below", of a holding with no close, is `samples-and-closes.md`.

- Every call for **market data** is a single bounded one: the sweep, `/quotes`, `/references`,
  `/positions/values` (outside the session only for the holdings with no close, usually none —
  see below) and the creation probes (`POST /monitors`, `/positions`, `/references` and
  `/spreads`, which probes every leg of every spread in ONE call — at most 32 legs in all, six
  to a spread, #334). Widened from "every call to the Provider" by ADR
  0019, whose Provider-only wording is deprecated: a Reference may name a vendor the rest of the
  service does not use, and left Provider-specific the rule would have permitted an UNBOUNDED
  call to one — a loophole that change itself created. **The MCP door adds ONE call, and it is
  capped** (ADR 0027, superseding ADR 0026's "no tool prices a contract the service does not
  already watch"): `GET /spreads/quote` — the `spread_quote` tool — prices any SPX structure an
  agent names in one bounded batch (at most 32 legs, six to a structure), shared for 5s by the same
  contracts at any entry, and at most `SPREAD_QUOTE_CALLS_PER_30S` (default 12 of moomoo's 60) such calls
  in any 30 seconds whoever asks, HTTP or MCP — over it a 429 saying when. The door's other live
  tools ARE `/quotes`, `/positions/values` and `/references`, read through the app itself
  behind a 5-second cache shared by every agent, so however many agents loop, each of those three
  is made at most once per 5s on their behalf. An agent's `add_monitor` (ADR 0028, off unless
  `MCP_WRITES`) is `POST /monitors`' own creation probe, and the book writes (ADR 0029, off unless
  `MCP_WRITES_POSITIONS` too) are the routes they share: `record_holding`'s `POST /positions`, and
  `correct_close`'s and `correct_quantity`'s `PATCH /positions/{id}`; at most `MCP_WRITES_PER_10_MIN`
  (10) writes of any kind in any ten minutes. The payoff at expiry (`GET /positions/{id}/payoff`,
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
  read in a bounded call** (`GET /account/ibkr`, #470 and #477; ADR 0031, amending ADR 0019's rule and ADR
  0030's bounded read for the account ALONE), and it asks for no market data: the account's updates
  and its P&L streams, subscribed on the service's one IB connection only while `GET /account/ibkr` is
  asked, answered from memory with no IB call per request, and released 90 seconds after the last
  ask; a lost connection is watched again while the hold is up. The page is its only reader: never
  the sweep, the alarms, the bot, the MCP door or the book, never on a timer of the service's own,
  and stored nowhere. `/references` makes one bounded call per
  SOURCE in use, not per Reference, and a dead vendor dashes its own rows and nobody else's. (`/spx/quote` was a sixth until #199 dropped it:
  nothing called it, and the bot's `/snapshot` answers the same question in-process.) (The dashboard's BOOK polls `/quotes` always —
  the one page that does not is the account page at `/opt/account` (#471), which polls only
  `/account/ibkr`, at its own cadence while in view, and nothing of the book's: the two are separate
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
- A provider is reported two ways, because they measure different things (both counts kept as the
  time they were sized for at `.env`'s interval when the page chooses another, ADR 0025). `DEGRADED_AFTER_FAILURES`
  counts CONSECUTIVE failed sweeps — how long a failure lasted — and `FLAPPING_AFTER_FAILURES`
  counts them inside `FLAPPING_WINDOW_SECONDS` whatever happened between — how often one happens.
  The second exists because the first is blind to a provider that keeps dropping and recovering:
  on 2026-11-08 a watchdog killed OpenD 27s after every start for an hour, every success reset the
  consecutive counter, and the service said nothing while `/quotes` 502ed in the gaps. Only one of
  the two speaks per sweep — two notices about one unavailable provider is the noise that teaches
  somebody to stop reading the channel (`domain/degraded.ts`, `domain/flapping.ts`).
