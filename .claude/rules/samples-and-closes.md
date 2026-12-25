---
paths:
  - "backend/src/{engine,db}/**"
  - "python-backend/src/optionality_backend/{engine,db}/**"
  - "backend/src/{holdings,watch-history,correct-legs,monitors,price-spreads,watchlist}.ts"
  - "python-backend/src/optionality_backend/{holdings,watch_history,correct_legs,monitors,price_spreads,watchlist}.py"
  - "backend/src/entrypoints/{http/routes,bot}/**"
  - "python-backend/src/optionality_backend/entrypoints/{http/routes,bot}/**"
  - "typescript/src/domain/{exit,expiry,position,quote,timefmt,vol}.ts"
  - "python/src/optionality/{exit,expiry,position,quote,timefmt,vol}.py"
  - "frontend/src/*.{ts,tsx}"
  - "frontend/src/{desk,phone,snapshot}/**"
  - "schema/migrations/**"
---

# Invariants: the daily samples and the closes

The full text of these invariants — user-ratified in design sessions; do not "fix" without asking.
`AGENTS.md` has the short form; where the two seem to differ, this holds.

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
  the session a failed call is still the whole answer's 502. "… call failed" is said of the CALL alone,
  here and on `/quotes` (`askingProvider`): a fault of our own is a logged 500 at any hour (#572). A close's Levels, schedule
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
