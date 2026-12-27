# 11. Exit schedules come from a decay shape, not a pricing model

Date: 2026-10-12

## Status

Accepted. Decided with the owner on 2026-10-12. Amended 2026-11-10: the daily sample is the day's
close (or marked as not one), and records each leg's delta (last section). Amended 2026-11-11 by
ADR 0024: the sample also records SPX's price, derived from the sweep's batch. Amended 2026-11-12:
the vol split is of the gap at the last sample, served whole by the route. Amended 2026-11-14
(#380): a day's row may have an empty Cost to close, and keeps its vol readings; and, the same day,
outside the session a holding is valued from its latest close, which each row now carries the
contract size for (last two sections).

**Amended 2026-11-15 (#402): what is WATCHED is sampled too**: the close of every
set of contracts an enabled rule watches, under exactly these rules, kept by the contracts.

**Amended 2026-11-16 (#416): no price read outside a regular session is a day's** (its section below): a
GTH, Curb or weekend reading keeps its vol with the price empty, the readers read a session's price
only, and migration 0015 clears the overnight prices already stored.

**Amended 2026-12-27 (#578): reaching the Target raises exactly one notice**, as manage-by does (last
section).

## Context

SPX structures go on at 45–60 DTE and the question is what Cost to close justifies getting out
at each DTE on the way. Three ways to answer it, and the repo rules two of them out:

- **A pricing model.** Black–Scholes on each Leg, re-priced at a future DTE. There is no pricing
  model anywhere in the codebase; moomoo supplies per-Leg IV and greeks and nothing else.
- **The position's own history.** `monitors.last_value` is a single float the sweep overwrites.
  No series is stored, so nothing can be fitted — not today and not retroactively.
- **Today's theta, projected.** Available immediately and wrong in the way that matters. The
  owner's condor shows +0.188/day at 39 DTE; straight-lining that to 21 DTE promises 3.12 when
  the structure will not be there, because theta accelerates. A stop built on it is a stop in
  the wrong place.

## Decision

An **On-pace** line from a decay SHAPE rather than a price: an option's extrinsic value scales
as the square root of time, so the fraction of Entry still outstanding at `d` DTE for a Position
Opened at `D₀` DTE is `√(d/D₀)`. No IV input, no spot input, no parameters.

Around it:

- **Target and Stop are flat in DTE** — fractions of Entry. Time changes whether you have the
  profit, not what you will accept for it. The DTE curve is the reference beside them.
- **On-pace never raises an alarm.** Being behind pace fires on every IV spike and says nothing
  about risk. It is there to tell you whether a trade is working.
- **Manage-by raises exactly one notice**, when a Position reaches that DTE — the same shape as
  the expiry notice the sweep already sends. Monitor thresholds are untouched and a Monitor is
  still a rule with one stored threshold.
- **`positions.opened_at` holds the fact**; Target, Stop and Manage-by are `.env` knobs beside
  `EXPIRED_RETENTION_DAYS`, because a schedule applied to every trade is a policy and CLAUDE.md
  ratifies no DB config layer (amended by ADR 0025 for one other knob, the sweep's interval; these
  three stay in `.env`).
- **A daily sample per Position** records `(dte, cost_to_close)`, because the shape has been
  checked against exactly one observation.

## Consequences

**The claim is falsifiable, and that is the point.** √T predicted 6.39 for the 1120 condor at 39
DTE against an actual 6.50 — behind pace by 0.11 points, 1.6% of the credit, after six days. That
is one data point. The samples table exists so that in a month the exponent can be fitted and this
decision reversed on evidence rather than defended on arithmetic. A reference line nobody can check
is how a wrong number survives.

**The shape is calibrated on at-the-money extrinsic** and a condor's shorts sit nearer 0.12 delta,
where the relationship is only approximately √T. It also assumes IV holds still: a crush hands you
the profit early and a spike puts you behind through no fault of the Position.

**It says nothing about spot**, which is what actually kills a condor. On-pace is a statement about
time alone, and a Position can be exactly on pace while sitting under a short strike about to be
breached. The Monitors are what watch that, and they continue to.

**The two schemas have diverged, for the first time since the cutover.** `schema.sql` was
byte-compatible with SQLAlchemy's `create_all`, which is what made `make copy-db` and the rollback
honest. `position_samples`, `schema_migrations` and the two new `positions` columns exist only on
the TypeScript side. The rollback already lost everything entered since the cutover; it now loses
the exit schedules too. Keeping parity would have meant writing alembic revisions for a service
that is not loaded, whose database is frozen, and which phase 10 deletes in three weeks.

**The TypeScript side gained a migration mechanism**, because it had none — `applySchema` is safe
only on an empty database, so until this change the live file could not be altered at all. Plain
`.sql` files in `backend/src/db/migrations/`, applied in name order, each in a transaction, with
`schema_migrations` recording what ran; `main.ts` applies what is pending at boot and fails fatally
if one does not. This outlives the feature: it is what phase 10 leaves behind when alembic goes.

**Opened cannot be backfilled.** `created_at` is when a Position was recorded: right for the two
1120 Positions (45 and 57 DTE) and wrong for the 1016s, recorded at 22 DTE. Existing rows get a
null Opened and no schedule until it is filled in by hand, because guessing it would put a wrong
number under every figure the feature displays.

**The vol assumption is now recorded, not just admitted.** The paragraph above says the shape
assumes IV holds still; `position_samples` therefore also carries `legs_iv` and `legs_vega`, a JSON
map each, so the assumption can be measured before anything is built on top of it. Per LEG, not per
structure: "IV is never summed" is ratified, and the live condor runs 10.5% on its calls against
21-22% on its puts, so a single σ for it would be a fiction. The vegas are each leg's own
sensitivity, points of value per point of IV.

**There is no single σ, and the attempt to build one gets the sign wrong.** The vegas were added
believing they were the WEIGHTS for a vol average, which the reference would then be multiplied by.
Measured on the live condor over 2026-10-12 to 10-14 the two methods disagreed in SIGN: per leg and
signed, vol cost 0.30; through one |vega|-weighted σ, vol saved 0.29. 0.59 points apart, 9% of the
credit, and larger than the gap being explained. The cause is that the weighted σ fell — the puts
carry weight and their IV dropped — while the structure is short the highest-vega leg, the 8200
call, whose IV rose. An average cancels exactly what matters. So the adjustment is a signed sum over
legs, `Σ sign × vega × Δσ`, with no σ for the structure anywhere in it. The migration comment on
0003 still states the superseded reason; this is the record.

**It is additive, not multiplicative, and that is a fact about spreads.** Each leg of the condor
carries 3.3 to 4.3 points of vega and they net to -1.25 — 92% cancels. Multiplying a 6.86 credit by
a vol ratio treats the structure as though its whole value answered to vol the way one option's
extrinsic does; through net vega the same move is roughly three times larger. The per-leg signed sum
is the first-order truth for both a spread and a single contract, so there is one formula.

**A sample's vol can never be reconstructed after its day.** IV and vega are both only knowable at
the instant they were observed, so a row written without them is permanently unweightable, and that
is why both columns landed before the adjustment rather than with it. The cost is small (~135 bytes
a map, taking a row from ~65 to ~335; ~250KB a year for three Positions) and the alternative is not
cheaper later, it is impossible later.

**The gap is split, and the line is not moved.** `on_pace` keeps no IV input, because the samples
exist so the exponent can be fitted against a fixed reference — a line that moved with vol would
leave nothing to fit, and the one falsifiable claim here would stop being checkable. Instead the gap
is reported as a vol part and a remainder. The remainder is deliberately NOT attributed: spot, skew
beyond first order and the shape being approximate at 0.12 delta all live in it, and on the first
days measured it was the larger half. Words rather than signs on screen — "vol cost you 0.30 · the
rest saved you 0.97" — because a vol part is positive when it HURTS, the opposite of every other
figure on the row, and the gap beside it is already worded for that reason.

**The chain must be whole or it says nothing.** A sample from the day it was Opened, every calendar
day present in between, and a finite reading for every leg on every day. Consecutive samples must be
exactly ONE day apart, which is exact rather than heuristic: the sampler keys a row to the New York
calendar date on every sweep and has no market-day filter, so Saturdays and Sundays are in the chain
like any other day and simply repeat Friday's close. A date absent therefore means the service was
down for a whole New York day, which is a hole, and bridging one would charge a single day with a
move that happened over several.

The first version allowed a DTE step of up to 4, meaning to permit a weekend and a holiday Monday —
and a code review showed it allowed Monday to Wednesday with Tuesday missing, which is the hole this
paragraph promises to refuse. A DTE step cannot tell a holiday from an outage. A calendar-day step
does not have to, and needs no holiday list to keep up to date. Vega is taken going INTO each day's move, the
sensitivity actually held when vol moved; start, end and midpoint spanned 0.034 points over two days
on the live condor, so the choice is small and has a meaning rather than being a numerical
refinement.

**The adjustment cannot be computed for the Position that motivated it.** It is a ratio — today's
vol against the vol at Opened — and recording began 2026-10-12, six days after the 1120 condor was
opened at 45 DTE. Its first sample is at 39 DTE. Treating that as the baseline would be six days
and 6 DTE of drift hidden inside every figure derived from it, so the adjustment must be gated on
having a sample at or near a Position's Opened, which means it appears on the next trade and not on
this one. The same rule as Opened above: a missing fact shows as absent, never as a guess.

## Considered and rejected

**Pace as the rule** — close whenever Cost to close sits above the On-pace line. One idea instead
of three, and it would make the alarm fire on falling behind rather than on a level. Rejected: it
converts a reference with one confirming observation into the thing that closes trades.

**A Target that tightens with DTE** — 50% far out, 35% at 21 DTE, 25% at 14. Plausible and
unfounded; the numbers would be a preference with nothing behind them, and the On-pace line already
gives a principled DTE curve for anyone who wants to read the level off it.

**Thresholds that follow the curve** — a Monitor's threshold as a function of DTE, so alarms
tighten by themselves. Powerful and invasive: it changes what a Monitor is, moves the dashboard's
bell with no edit to any rule, and leaves "what is my alarm set to" without a single answer. If it
is ever wanted it deserves its own decision.

## Amended 2026-11-10: the sample is the day's close, and records delta

Decided with the owner for the dashboard's redesign, whose review of a trade charts these rows and
calls them closes. They were not: the day's row was rewritten whenever a figure moved until New
York's midnight, and SPXW trades again from about 20:15 in Global Trading Hours, so the row that
survived could be an overnight mark.

**Inside 09:30 to 16:15 in New York, both ends included, the day's row is written freely**
(`inSampleHours` in `domain/expiry.ts`, cased and ported), so the last sweep at or before 16:15 is
the row that stays. 16:15 is the OPTIONS' close, a quarter hour after the stocks', and the one
their own marks settle on — the same rule that puts a half-day's close at 13:15.

**Outside those hours a row is only filled, completed or replaced as provisional, never otherwise
changed** (`takesSample`, which answers `no`, `if-changed` or `yes`). A stored row is
**PROVISIONAL** when it was observed before its own day's 09:30 open — a fill taken from overnight
marks — and **SETTLED** once observed inside the hours or after the close; a row from before
`observed_at` existed counts as settled.

- **A day with no row yet gets one, whatever the hour.** Two things leave a day without one. The
  owner records trades in the Singapore morning — New York's evening, after the close of the day the
  trade went on — so the holding's first row would otherwise be the next day's, and the chain above
  refuses any start but Opened. And a session can be missed whole: a reboot waiting at the FileVault
  login, OpenD waiting for one. Either hole blanked the holding's Vol part for good, because the
  chain needs every day.
- **Before the open, that fill and nothing else.** The first sweep after New York's midnight fills
  the day, and its row is provisional.
- **Inside the hours, a provisional row is written even when no figure moved.** That is a weekend's
  row: filled just after midnight, and since nothing trades, the "only when something differs"
  check would otherwise leave it stamped as an overnight mark for ever.
- **After the close, a provisional row is replaced.** The midnight fill was taken, the session was
  then missed, and the service is back at 20:30: the evening's reading is the better one for that
  day. Without this the missed day kept its overnight mark — the common case, since a service down
  through the session was usually up at midnight.
- **After the close, a settled row missing its IV or vega is completed** by a sweep that has BOTH.
  Both, not just the missing one: the row is written whole from that sweep, so one missing the
  other map would trade one hole for another.
- **A complete settled row is never changed** outside the hours. A close stays the close, however
  the overnight mark moves, up to midnight.

**So some points are not closes**: an opening day recorded in the evening, a missed session filled
after it, a row completed that night. That is the honest trade — a reading taken the evening of the
day is still that day's, where no reading is no answer — and it is made visible rather than hidden:
**every write stamps `observed_at`**, the sweep's own instant in UTC (migration 0009), so a chart
can tell a close from an off-close point. Rows written before it carry none.

**Still every calendar day**, which is what keeps the chain above exact: nothing trades in those
hours on a weekend or a holiday, so their rows carry the last close forward, as weekend rows always
have, and no exchange calendar is needed. A half-day is static from its 13:15 close to 16:15, so its
row is its close too. The owner's brief said weekdays only; this file's chain is the reason it is
every day instead.

**A date absent still means the service was down for that whole New York day**, since a day is
filled whenever the service is up for any part of it. A holding recorded after New York's MIDNIGHT —
13:00 in Singapore while New York keeps EST, 12:00 while it keeps EDT (Singapore has no daylight
saving, so the hour moves with New York's) — gets its first row dated the next market day, and its
Opened has to say that day for the chain to start, as before.

**Each leg's delta is recorded beside its IV and vega** (`legs_delta`, migration 0009): the risk the
owner manages by, only knowable when observed, all or nothing per map and gated on its own, exactly
as the vega is. Rows written before it carry none.

## Amended 2026-11-11: the sample records SPX's price (ADR 0024)

Each sample carries `spx`: the index level the writing sweep's batch implied, derived from its
options' premiums (`derivedSpx`), so a chart can place a holding's strikes against where SPX stood
on each day. Null where the batch could not give it (a Provider with no premium) and on every row
written before migration 0010; never a Reference's figure. It is written and compared with the
row's other figures — in the hours, a move in SPX alone rewrites the day's row — and plays no part
in `takesSample`'s completion rule, so a row's SPX is whatever the sweep that last wrote it saw:
a day whose final in-hours sweep had no premiums keeps a null.

## Amended 2026-11-12: the split is of the gap at the last sample, and the service says it (#333)

`GET /positions/{id}/vol` once returned the vol part alone and told its caller to subtract it from
the gap the caller was showing. That gap was LIVE and the vol part runs to the last stored sample,
so the remainder charged the day's own vol moves to "the rest": two instants in one sum. The route
now serves the whole split (`paceExplained`), every figure at ONE instant, the last sample's: its
gap (Cost to close less On-pace at its DTE), the vol part, the rest, the structure's vega that day
and how many vol points would cover the gap. The caller subtracts nothing and divides nothing.

Each absent figure carries the service's reason — for the vol part, for the gap (and so the rest),
and for the cover — and the last sample says what it is: the day's close only once its hours are
over, otherwise a row in hours still running, before the open, after the close, or unrecorded. A
net vega below display precision (0.005) is zero, and covers nothing: legs that cancel to 1e-17
would otherwise claim a cover of 1e17 vol points.

The dashboard shows that split dated, beside the live gap, and does not reconcile the two: they are
different instants and say so. `/opt`'s row sheet still subtracts from its live gap until #301
deletes it.

## Amended 2026-11-14: an out-of-hours row may have no Cost to close (#380)

Out of hours moomoo quotes every option bid 0 / ask 0, and the mapping read that as a mid of 0. So
the book was valued at 0.00 every evening, and any row this file's rules let the sweep write out of
hours stored a Cost to close of 0. That covered three kinds of row: a weekend's, a holiday's, and
the Opened day of a trade recorded in New York's evening, which is the owner's habit. "Weekend rows
carry the last close forward", as the 2026-11-10 amendment put it, assumed a quote that was not
there. The owner decided three things on 2026-11-14:

- **A quote with no ask above zero is no price** (`midPrice` in `domain/quote.ts`, shared by every
  vendor's mapping in both languages; the sides themselves are kept). A worthless wing is bid 0 /
  ask 0.05 and keeps its mid.
- **The sweep holds a price rule** whose legs came back without a two-sided quote. This is
  CLAUDE.md's Retention invariant, and it does not concern the samples.
- **A day's row may have an EMPTY Cost to close** (migration 0012).

On the third:

- **Skipping the row instead would break the chain.** With no price, the old rule wrote nothing.
  The chain above needs a row for every calendar day from Opened, so the Vol part would have gone
  null across every weekend and for every trade recorded in the evening.
- **The vol readings are what the chain needs, and they are still served out of hours.** So the
  row is written with each leg's IV, vega and delta, its SPX where the batch gives one, and the cost
  left empty. Nothing that nobody observed is stored.
- **A sweep that read nothing at all writes no row, as before.** That is a leg the Provider did not
  return, with no price and no reading.

`takesSample` takes the cost as one of a reading's figures:

- **An empty cost never replaces a stored one, at any hour.** In the hours a row is rewritten
  whenever its figures move, and the open quotes one leg before another, so this is what stops a
  costless reading from blanking a day's price, or a fill a session priced.
- **A row without a cost is INCOMPLETE**, as one without its IV or vega is. In the hours it is
  given a cost by any sweep that has one, as a moved figure always rewrote it. After the close it is
  completed only by a reading with all three: a costless reading is never complete, so it cannot
  rewrite a costless row on every sweep until midnight.

What reads a costless row:

- **The burndown** draws no point for it. The row is there, so it is not hatched as a missed day,
  and the line breaks across it as it does across a gap.
- **The pace SKIPS it.** `/vol`'s split (`paceExplained`) is taken at the last day WITH a Cost to
  close, and the vol part runs to that same day, so vol + rest = gap stays one instant. Taken at a
  costless last row, every weekend and every weekday's small hours would have read "has no Cost to
  close". Only where no day has a cost does the last day say so.
- **The vol chain itself** never read the cost, so a costless day still links the days either side.

Valuing a holding from its latest close outside the session is the second half of #380, below.

## Amended 2026-11-14: outside the session, a holding is valued from its latest close (#380)

The owner's decision (ADR 0023, amended the same day): outside New York's session the service values
a holding from its stored samples rather than the Provider's out-of-hours quote. What that asks of
this file's rows:

- **Which row** (`closeSample`, `domain/expiry.ts`, cased and ported): the latest with a Cost to
  close taken IN the session, a weekday's 09:30–16:15 New York — the day's close, which is what the
  hours rule above makes it. A weekend's or a holiday's row in those hours is not a close, though
  `sampleTiming` names it one by the hour: at best it carries the last close forward.
  Where no row with a cost was taken in the hours — a trade recorded in New York's evening and not
  yet through a session — the latest with a cost of any timing, served with its `sampleTiming` so
  an evening's reading is never called a close. A costless row (a weekend's since #380) values
  nothing, and a row summed before a quantity correction (#359) is no candidate either.
  `valuesFromClose` is that choice outside the session and nothing inside it.
- **The contract size** is stored on each row (`contract_size`, migration 0013), from the writing
  sweep's batch, because P&L is money and money needs a size only a Quote carries. It is written and
  compared with the row's other figures, and is no part of `takesSample`'s completion rule. Rows
  written before 0013 were NOT backfilled: nothing stored says a holding's size, and 100 is the
  assumption `contractSize` exists to refuse. A holding valued from one has its cost, Levels and
  pace, and a P&L of a dash, until a sweep in the session writes a row with a size.
- **The pace is at the row's own DTE.** On-pace, the gap and the Levels are measured at the DTE the
  row was observed at, so a Friday close is paced as Friday: Saturday's DTE would charge it a day of
  decay it has not had. Whether manage-by is due stays today's, since it is a deadline.
- **The manage-by notice** (above: "exactly one notice") is held until it has a cost to say — the
  sweep's batch in the session, and outside it the latest close even where the batch prices the
  holding overnight, so the notice, the page and `/holdings` say one cost (#387), named in the notice
  with its pace at that row's DTE — because a notice that goes once without its "now" line goes without it for good.
  The hold is bounded (`sessionClosedSince`): once a whole weekday session has closed since the
  holding entered its window with still no cost, the notice goes without its "now" line, stamped,
  rather than never.


## Amended 2026-11-15: what is watched is sampled too (#402)

Decided by the owner on 2026-11-15: the watchlist, where entries are timed, gets a history. Until
now only holdings had one, so a watched spread's value went blank every evening, its payoff with it,
and the days it was watched before it was entered were lost to its burndown.

- **What is sampled.** The sweep records, beside each holding's row, a row per market day for every
  set of contracts an ENABLED rule watches (`watch_samples`, migration 0014; `engine/watching.ts`):
  each contract's mid (`legs_mid`), IV, vega and delta — each map all or nothing, gated on its own —
  SPX (`derivedSpx`), the contract size, the DTE and `observed_at`. From the sweep's own batch, which
  every enabled rule's contracts are already in: no market-data call of its own.
- **Under exactly these rules.** `takesSample` decides, unchanged: written freely only in
  09:30–16:15 New York, every calendar day, filled whatever the hour, provisional rows replaced or
  restamped, settled ones only completed. A row has a price exactly when every contract has a mid,
  and an empty one never replaces a stored one (#380): `takesSample` reads a Cost to close only for
  whether there is one, so the contracts' mids stand in for it.
- **Kept by the CONTRACTS, not by a rule.** The key is the set of contract codes, sorted, with no
  sign and no quantity. So a rule edited, replaced by its holding's rule (`POST /spreads`, #293) or
  deleted keeps its history; two rules on the same contracts share one; and a holding recorded on
  them later finds it. No foreign key, and nothing deletes a row: like a holding's samples, a day not
  recorded cannot be recorded later (owner's decision, retention: keep).
- **Valued when read, never stored as one structure's value.** A rule's price is its signed sum
  under its own signs and quantities (`monitorValue` on the mid), a holding's Cost to close is by
  side (`costToClose`), both from the stored mids — so no sign convention is stored, and a holding's
  "before entry" days are its own Cost to close, by the rule `costToCloseOf` gives for why.
- **Not sampled twice.** The contracts an open holding holds EXACTLY are left to that holding's own
  row; a candidate that only shares a contract with one is still sampled.
- **The holding's own history is untouched.** The days before entry are served apart
  (`GET /positions/{id}/samples`' `before_entry`: every watch day before Opened, or before the day it
  was recorded where nobody said), so the vol chain, `/vol`'s split and the close a holding is valued
  from never read a watch day. One exception, the owner's (2026-11-15): where the holding's own row
  for the day it was entered has no Cost to close — recorded in New York's evening, priced by
  nothing — the same day's watched close is served beside it (`entry_close`), and the page draws it
  as that day's point, saying it is "the close, watched before entry"; the holding's row is not
  changed. A watched rule's own days are `GET /monitors/{id}/samples`.
- **Each rule's last close** is `GET /monitors/closes` (`closeSample`'s choice under the rule's
  signs): a database read that asks no Provider, one bounded query per set of contracts (the latest
  14 priced days), so it answers through an outage. Never today's row while the session runs, which
  is no close yet; and none for contracts an open holding holds exactly, whose rows stop at its
  entry. The page reads it out of the session, at each edge of it, and whenever `/quotes` fails.

## Amended 2026-11-16: no price read outside a regular session is a day's (#416)

SPX and SPXW options trade in Cboe's Global Trading Hours, GTH — 20:15 to 09:25 New York, Sunday to
Friday, a Sunday 20:15 start belonging to Monday's trade date — and in the Curb, 16:15 to 17:00, and
moomoo quotes them LIVE then: on 2026-11-15 at Sunday 20:47 New York a December call was 3.00/3.40.
The amendments of 2026-11-14 said "out of hours moomoo quotes every option 0/0", which is true only
outside GTH and the Curb, and nothing in the sweep looked at the hour: Sunday 15 November's holding
row took a Cost to close of 3.40 from the first GTH sweep (20:15:07), through the "settled but
incomplete, completed by a whole reading" rule; Monday's was filled at 00:00 from a GTH mark; every
watched day the same; and the pace split then measured from the Monday 00:00 mark while the holding
said "as of the close, Fri".

The owner's decisions (2026-11-16), as built:

- **A domain `marketPhase(now)`**: `regular` (09:30:00–16:15:00, Monday to Friday — `inSession`
  exactly), `curb` (after 16:15, before 17:00, Monday to Friday), `overnight` (GTH: from 20:15 to
  before 09:25, for a trade date of Monday to Friday — Sunday 20:15 starts Monday's, Friday 20:15
  nothing) and `closed`. Golden-cased, Python-ported, and the page asks the same of its clock
  (`frontend/src/session.ts`). Holidays are not detected, as today.
- **A sample stores a regular session's price only** (`sampledPrice`). A reading in GTH, the Curb, a
  weekend or any other hour outside a weekday's 09:30–16:15 keeps its IV, vega and delta — the vol
  chain still needs every calendar day — with the Cost to close (or a watched day's mids) left EMPTY,
  and an empty price never replaces a stored one (`takesSample`). Consequence: after the close a row
  is complete by its IV and vega alone, so a costless row missing one is still completed by the
  evening's reading, but a PRICED row missing its vega is no longer completed after the close — the
  row is written whole and the evening has no price — only by the session's own later sweeps.
- **Every reader reads a regular session's price only** (`takenInSession`): `closeSample` (and so the
  close a holding is valued from, and a watched rule's last close) has NO fallback any more to a
  priced row of another timing, a row with no stamp included; `paceExplained` skips an out-of-session
  price as it skips a costless day ("… has no Cost to close from a regular session" where that is all
  there is); and `/positions/{id}/samples` and the watch history serve such a day's price as none, so
  the burndown plots closes.
- **Migration 0015** clears the prices already stored from outside a regular session — on the live
  file, the two holding rows of Sunday 15 and Monday 16 November, and the ten watched days of those
  two dates — keeping every row and its vol. Applied at boot after `make deploy`'s backup, never by
  hand; verified on an online backup in both backends.

## Amended 2026-12-27: reaching the Target raises exactly one notice (#578)

Until now a Level was only drawn: a holding could fall to its Target and the owner learned of it the next
time they opened the page. The owner's decisions, as built:

- **One message in a holding's life**, `🎯 <name> has reached its target 4.20` over its entry, its cost now,
  the share captured and its DTE. The stamp is `positions.target_notified_at` (migration 0018), written
  only when the message was delivered and never cleared, so slipping back and reaching it again, a
  restart, a corrected Entry or a changed take fraction say nothing more.
- **Reached is `exitLevels`' `reached`**, under the policy the page reads. There is no second definition,
  so the message and the page cannot disagree; a debit, no Entry or no Opened date has no Target.
- **A cost exactly at the Target or the Stop has reached it**, on the page and in the message. A cost is a
  sum of mids and carries float noise (10.55 − 6.35 is held as 4.200000000000001), so `exitLevels`
  compares the two at eight decimal places: the noise goes, and a cost really short of the level stays so.
- **In the regular session only, from the sweep's own batch.** The Curb's and the overnight quotes are
  thin, and one odd price would use up the only message; a stored close is not the price now. Where the
  manage-by notice falls back to a close, this one is neither sent nor stamped, and the next sweep asks.
- **One attempt a sweep.** It does not wait in the outbox (#576): if Telegram did not take it, the next
  sweep works it out again with its own figures, or says nothing if the holding has left its Target.
- **The holding is read again before each send.** The fetch and every earlier send take time, and the
  scheduler abandons a slow sweep without cancelling it, so two can be out at once: a holding closed,
  already told or corrected since the sweep read it is left to the next one. Two whose sends are out at
  the same moment can still both deliver: a second copy, never a lost message.
- **A holding already at its Target** when it is recorded, or when this was deployed, is told at the first
  regular sweep. The manage-by notice may arrive in the same sweep: they are different facts.
- **The Stop still sends nothing**, and neither does pace. A stop is a rule the owner adds.
