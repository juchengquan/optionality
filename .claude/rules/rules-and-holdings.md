---
paths:
  - "backend/src/**"
  - "python-backend/src/optionality_backend/**"
  - "typescript/src/domain/**"
  - "python/src/optionality/*.py"
  - "frontend/src/**"
  - "schema/migrations/**"
  - ".env.example"
---

# Invariants: rules, holdings, words, Telegram, time and config

The full text of these invariants — user-ratified in design sessions; do not "fix" without asking.
`AGENTS.md` has the short form; where the two seem to differ, this holds.

- Vocabulary: a **Position** is the stored record of something owned; a **Holding** is that record
  VALUED — what it is worth and where it stands against its exit schedule. One concept at two
  stages, which is why `holdings.ts` is the valuation of positions and keeps its name: both words
  are public, the dashboard asks `/positions/values` and the bot asks `/holdings`, and renaming
  either would be an API change for a glossary's sake (ADR 0020).
- Vocabulary: "quote(s)" = live market data, everywhere. moomoo's "snapshot" jargon stays out of the API.
- Alarms: the 🔔 flips truthfully at the EXACT threshold — no value hysteresis. A sum's float noise is not a
  distance from the threshold (#580): 4.60 − 0.40 is held as 4.199999999999999 and is AT 4.20, so it rings, is
  0 away, and is no recovery for a rule already ringing. `isBreached` and `thresholdDistance` drop it in one
  place (`compared`, `domain/monitor.ts`, and its port): half of the eighth decimal place, and never more than
  a millionth of the threshold, so a tiny one never rings on nothing. That is far under any step a price takes,
  and far finer than any Greek is shown or typed to, so it is no band: half a cent short is short. No reader of theirs compares by itself or has a
  tolerance of its own, and the figure is stored and served unrounded. `ALARM_COOLDOWN_SECONDS`
  throttles state-change messages; `ALARM_REPEAT_SECONDS` re-reminds persisting breaches. `compare: abs|signed`
  (signed → negative thresholds legal, exactly 0 never).
- Retention: creation is gated by a live contract-existence probe (strict — rejects while OpenD is down).
  A rule the engine cannot evaluate → quarantine (disable + Telegram notice, NEVER delete), for either
  fault: an unknown contract, or a watched figure that has not arrived for `QUARANTINE_AFTER_SILENT_SWEEPS`
  consecutive sweeps (observed, never declared — what a provider serves depends on the account, not on its
  code; 0 only logs). ONE reader refuses a damaged row, `hydrate.ts` (`toPosition`, `toMonitor`), and it
  reads the whole row (#574): every stored value a reply, a figure or the sweep could not use — legs that
  are not legs, a `qty` past what a double counts, an expiry or an Opened that is no date, a stored time
  that is no time, a figure past the limits below — so no reader finds a fault in a row it passed, and a
  new column that could fail one is checked there. Two of a rule's are not: `last_value` and
  `last_checked_at`, which each sweep writes again. A HOLDING it refuses never fails the book (#422, the owner's
  decision): `/positions/values`, `GET /positions` and the bot's `/holdings` value every other holding
  and list it with its id and the reader's reason (`unreadable`), so it can be deleted; the routes that
  need its legs answer 422 saying why, and linking, adoption and a close read only readable holdings
  (`readableOpenPositions`). On `/quotes` a rule linked to one keeps its own quote and bell, still names it
  and is still `held`, and gives no Entry, P&L, cost to close or schedule, not even over the readable
  holdings beside it (#566). Nothing is worked out around such a holding either (#572): a Total Entry
  on a rule that also covers one, and a quantity correction of a holding that shares a rule with one,
  are refused with 422 naming it, and nothing is written. A RULE it refuses costs only itself too (#574):
  `/quotes` leaves it out with a line in the log, the next sweep quarantines it as `unreadable`, and
  `GET /monitors` always answers with it in, whatever it cannot send left empty (a null `threshold`,
  `strike` or `created_at`, no legs), which the page draws as a dash, its editor opening with the
  figure to be typed; the bot and the MCP door name such a rule with a dash too (`storedShape`,
  `servedShape`). One whose strike date is no date is never taken for expired, on or off, so no sweep
  removes it. **The limits** (`limits.ts`, #574,
  the owner's): an Entry, an Exit, a strike and a threshold at most 1,000,000 either side of zero, and at
  most 1,000,000 contracts, the same bound where one is typed — every route, the bot and the MCP
  writes, 422 with nothing written — and where a row is read, so nothing accepted can be a row that
  cannot be read back; a total Entry whose remainder is past it is refused too. The payoff preview
  records nothing and has none. An UNQUOTED book is HELD, not counted (#380): a price rule (`mid_price`) whose legs
  all came back but not all with a two-sided quote — moomoo's 0/0 out of hours, IB Gateway's empty sides,
  the open quoting one leg first — is neither evaluated nor counted toward quarantine, at any hour, by
  the batch and never the clock (`holdsWithoutQuote`): its bell, figure and last check stay as the last
  quoted sweep left them and nothing is said. A mid is a price only with an ask above zero, by ONE rule
  every vendor's mapping shares in both languages (`midPrice`, `domain/quote.ts`); the raw sides are kept.
  Expired monitors: mute with notice, auto-delete after `EXPIRED_RETENTION_DAYS`.
  Nothing else is ever auto-deleted, and no save deletes anything (ADR 0032, #501, retiring #322's
  replacement and #336's carried bell): a rule is deleted by the owner's DELETE or `/unwatch` and by
  expiry retention alone. The first two refuse a rule an OPEN holding is using — linked in
  `monitor_positions` to a position with no `closed_on`, the rule on, muted or expired — and name the
  holding (ADR 0033, #553): 409, unless the request names every open holding linked to it by then, by id
  (`?held=<id>,<id>`, #565, which the page sends only from a rule's own "delete…": the holdings its question
  named; one closed since refuses nothing); `/unwatch` always, pointing to the page. Both go through
  `deleteRule`, which reads the links inside the transaction that deletes.
  The sweep's expiry clean-up does not, and must not: a refusal there would throw in every sweep (#81).
  A contract or spread may carry SEVERAL rules on one field — an entry signal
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
- Combos: values are signed sums under the user's chosen leg signs; NO partial sums (any missing leg skips the
  combo); greeks are signed sums of the value; IV is never summed. A leg may carry a QUANTITY (`qty`, a whole
  number 1–10, absent is 1, stored only where it is not 1; #351): it multiplies that leg's signed figure in
  every sum — a combo's value and greeks, Cost to close, `costToCloseOf`, the payoff, the vol split — and a
  Contract is one leg with a quantity, never repeated, so "held twice" stays a fact about two holdings.
- Telegram tables: ~40 monospace chars per row, four columns max — a new question gets a new command
  (`/quotes`, `/greeks`, `/vol`), never a fifth column. `<pre>` + `parse_mode: HTML` only for table replies.
  A rule is written in its SHORT form everywhere (#388) — `|Δ| ≥ 0.20`, `close ≥ 9.44`, the figure
  as served with a real minus, a dash for one that is no finite number (#574),
  `↑0.113` / `▲ past 0.050` — by the domain's `ruleShort`,
  `figureShort` and `distanceShort` (`alarm.ts`), in every alarm, reminder, clear, quarantine and
  expiry message and in `/monitors` (contract, rule, last, state), and drawn so on the dashboard,
  whose copy (`needs.ts`) is held to their golden cases. ONE vocabulary (#404): a price is `value`,
  a spread's and a contract's alike, and the Greeks are `Δ Γ Θ ν` — in the short form AND in the
  page's full sentence (`needs.ts`'s `fieldWords`, held to the same cases), which also takes the
  short form's places and its real minus; only a held credit's stop is said apart, `close ≥` short
  and `cost to close ≥` in full. `|value|` made `/monitors`' widest row 43 (`TABLE_WIDTH`); since 2026-11-17 a contract
  (`20261218 C7300`) is never cut to fit (`isContract`) — a row runs wide instead.
  **One exception, on the page (the owner, 2026-12-24, #552):** a rule on a price reads `price ≥ 4.11`
  there, held or not, a spread's and a contract's, a held credit's stop too, in the short form and in the
  full sentence, with the figure beside it unsigned; a spread's rule on its SIGNED value keeps `value`,
  where the sign counts. Telegram and the service's own refusals still say `|value|` and `close`, so the
  exception stands until they follow. When a rule rings is unchanged, `ruleShort` and its golden cases
  are too, and `NextRuleShort.test.ts` holds the page to those cases with this one difference.
- A message Telegram did not take is tried again (#576), by `notify.ts`'s `Outbox`, the one line every
  message the service sends of its own accord leaves through. What may pass is retried — no connection, a
  timeout, an answer that cannot be read, a 5xx, a 429 (after at least its `retry_after`) — after 5s, then
  at doubling gaps of at most 30s, until 10 minutes after the time it was first meant for; then it is given
  up on and logged with its text. Any other refusal is final. One sent on a retry starts with
  `⏱ from HH:MM` (the domain's `lateNotice`), the time it was meant for; one sent first time is unchanged.
  Order is kept: while anything waits, a new message joins the back. Nothing that waits is merged or
  dropped because a rule cleared, was muted or was deleted since, and a duplicate is accepted. The retries
  run on a timer of their own and hold up no sweep, and WHEN a rule rings or reminds is unchanged, counted
  from the crossing and not from the delivery. In memory only: a stop logs what still waits as not
  delivered. Three things are outside it: a holding's target notice and its manage-by notice, which every
  sweep works out again until one is delivered, and the bot's replies.
- A holding that reaches its TARGET gets ONE message in its life (#578, ADR 0011): `🎯 … has reached its
  target 4.20`, then entry, cost now, share captured and DTE (the domain's `targetNotice`), prices to two
  places. Whether it is there is `exitLevels`' `reached`, the page's own answer under the page's policy, and
  never a second test: so nothing for a debit, no Entry, no Opened date or a closed holding. A cost exactly AT
  the Target or the Stop has reached it, a sum's float noise aside (compared at eight places). In the REGULAR
  session only (`marketPhase`), and only from a cost the sweep's own batch gives, never a stored close: in
  the Curb, overnight or at a weekend, or with a leg unpriced, nothing is sent or stamped and the next sweep
  asks again. `positions.target_notified_at` is the stamp, written only when the one attempt (`once`) got
  through and never cleared. The holding is READ AGAIN before each send: one closed, already told, or with
  its Entry, legs, expiry or Opened date corrected since the sweep read it is left to the next sweep.
  Once told, slipping back, a restart, a corrected Entry or a changed `EXIT_TAKE_FRACTION` say nothing more.
  The stamp is internal: no answer serves it. A holding already at its target when it is recorded is told at
  the first regular sweep. It may arrive in the same sweep as the manage-by notice, before it. Reaching the
  STOP sends nothing: a stop message is a rule the owner adds.
- Timestamps: storage is UTC; display converts via `DISPLAY_TZ`. moomoo `update_time` arrives naive US-Eastern
  and means LAST TRADE, not freshness — `fetched_at` is freshness.
- Config: behavior knobs live in `.env` (which mirrors `.env.example`'s structure — active lines are overrides,
  commented lines show defaults); viewer preferences (dashboard refresh) live in browser cookies. No DB config
  layer — with ONE exception, by name (ADR 0025, the owner's decision of 2026-11-17, #442): the SWEEP'S
  INTERVAL, set from the page's Settings ("alarms are checked every": 5, 10, 15, 30 or 60s, or "default"),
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
