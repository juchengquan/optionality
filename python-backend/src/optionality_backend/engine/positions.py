"""What a sweep does to HOLDINGS: the daily sample, and the target and manage-by notices (ADR 0020).
Port of backend/src/engine/positions.ts.

Inside the engine's door because `engine/sweeper.py` is the only caller — measured, and the reason it
matters is the sample. `record_samples` writes one observation per Position per market DAY, stamped
with the sweep's single instant, which is what makes the √T decay shape checkable against this book
rather than defended on arithmetic (ADR 0011). Outside the engine any route could write a second
observation for the same day, mid-request, outside that guarantee; the seam lint refuses the import.

None of these is an alarm. They live here because the batch they read is the sweep's batch and the
instant they stamp is the sweep's instant — the figures come from one fetch, so a Position cannot be
in the batch and missing from the record.

**Where the Python differs, and why.**

- **The manage-by notice's numbers are JavaScript's.** `entry ${row.entry}` is `js_string`, because a REAL
  column answers `2.0` here where `String(2)` is "2"; every `toFixed(2)` is `_fixed`, which rounds as
  JavaScript does (`optionality.js.to_fixed`) and writes it as JavaScript does, -0 and NaN included.
- **The stored maps are `db/values.to_sqlite_json`**, byte for byte `JSON.stringify`: the sampler
  tells a changed row by comparing that TEXT with what is stored, and both backends write one file.
- `PositionSweepDeps` is a frozen dataclass; a failure is logged with its stack (`log.exception`),
  as `console.error` with the error prints one.
"""

import logging
import math
import sqlite3
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from optionality.alarm import TargetReached, target_notice
from optionality.contract import normalize_strike_date
from optionality.exit import dte_at_open, exit_levels, on_pace
from optionality.expiry import (
    days_to_expiry,
    market_date,
    market_phase,
    sampled_price,
    session_closed_since,
    takes_sample,
    valued_timing,
    values_from_close,
)
from optionality.js import js_string, to_fixed
from optionality.position import contract_size, cost_to_close, leg_readings
from optionality.quote import ByCode, derived_spx
from optionality.timefmt import display_date

from ..db.queries import (
    find_position,
    find_position_sample,
    record_position_sample,
    stamp_manage_notified,
    stamp_target_notified,
)
from ..db.rows import PositionRow, PositionSampleRow
from ..db.time import from_sql_datetime, to_sql_datetime
from ..db.values import to_sqlite_json
from ..env import Settings
from ..holdings import _exit_policy, close_candidates
from ..hydrate import to_position

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class PositionSweepDeps:
    """What the sweep hands these: the database, the policy, and a way to send that reports whether
    it got through: the outbox's `once` (notify.py), which is one attempt and no retry, because an
    unsent notice stays owed and the next sweep says it again. A failed send is the answer False,
    never a raise, since the sweep's job is the alarm."""

    db: sqlite3.Connection
    settings: Settings
    notify: Callable[[str], Awaitable[bool]]


def _fixed(value: float, digits: int = 2) -> str:
    """`value.toFixed(digits)`: JavaScript's rounding and JavaScript's text. -0 is "0.00" there, since
    the sign is taken from `value < 0`, and a value that is not finite is written as `String` writes
    it."""
    if not math.isfinite(value):
        return js_string(value)
    return f"{to_fixed(value + 0.0, digits):.{digits}f}"


#: What a target notice is worked out from, beside the batch: the target, the cost and the DTE.
_TARGET_FROM = ("entry", "legs", "strike_date", "opened_at")


def _still_owed_target(db: sqlite3.Connection, before: PositionRow) -> PositionRow | None:
    """The holding as it is NOW, where the target notice worked out from `before` is still its to have; None
    where it is gone, closed or already told, or no longer says what the notice was worked out from.

    Read before EACH send: the fetch and every earlier send were awaited, so a request may have corrected or
    closed the holding since, and another sweep may have told it — the scheduler abandons a slow sweep
    without cancelling it, so two can be out at once."""
    now = find_position(db, before["id"])
    if now is None or now["closed_on"] is not None or now["target_notified_at"] is not None:
        return None
    return now if all(before[k] == now[k] for k in _TARGET_FROM) else None  # type: ignore[literal-required]


async def notice_target(deps: PositionSweepDeps, rows: list[PositionRow], by_code: ByCode, at: datetime) -> None:
    """One notice per Position when its Cost to close reaches its Target (#578, ADR 0011).

    A notice about a POSITION, as the manage-by's below is, and not an Alarm. `target_notified_at` makes it
    once in the holding's life: slipping back above the Target and reaching it again says nothing more, nor
    does an Entry or a take fraction changed since.

    Whether it is there is `exit_levels`' `reached`, under the policy the page reads: a debit, a holding with
    no Entry and one never declared Opened have no Target and never get one. In the REGULAR session only, and
    only from a Cost to close this sweep's own batch gives, never a stored close: the quotes of the Curb and
    overnight are thin, and one odd price would use up the only message. Anything else is neither sent nor
    stamped, and the next sweep asks again."""
    if market_phase(at) != "regular":
        return
    policy = _exit_policy(deps.settings)
    for row in rows:
        try:
            if row["opened_at"] is None or row["entry"] is None or row["target_notified_at"] is not None:
                continue
            dte = days_to_expiry(row["strike_date"], at)
            if dte < 0:
                continue
            cost = cost_to_close(to_position(row), by_code)
            if cost is None:
                continue
            levels = exit_levels(row["entry"], dte_at_open(row["strike_date"], row["opened_at"]), dte, policy, cost)
            if levels is None or levels.target is None or levels.reached != "target":
                continue
            current = _still_owed_target(deps.db, row)
            if current is None:
                continue

            # stamped only once delivered, as the manage-by notice is: an unsent one is worked out again by
            # the next sweep, with that sweep's figures, or not at all if the holding has left its Target
            told = target_notice(
                TargetReached(name=current["name"], target=levels.target, entry=row["entry"], cost=cost, dte=dte)
            )
            if await deps.notify(told):
                stamp_target_notified(deps.db, row["id"], to_sql_datetime(at))
        except Exception:
            log.exception("target notice for %s failed:", row["name"])


async def notice_manage_by(deps: PositionSweepDeps, rows: list[PositionRow], by_code: ByCode, at: datetime) -> None:
    """One notice per Position when it reaches the manage-by DTE (ADR 0011).

    A notice about a POSITION, not an Alarm about a Monitor: no threshold is involved, the cooldowns
    do not apply, and `manage_notified_at` is what makes it once rather than once a minute. Pace
    deliberately does not notify — being behind fires on every IV spike.

    `opened_at` is the gate, and that is the whole reason it is: three of the five Positions in the
    live book were already inside 21 DTE when this shipped, so without it the first sweep after the
    deploy would have fired three retroactive notices and looked like a fault.

    **Held until there is a Cost to close to say** (#380): valued as `/holdings` and the page value the
    holding (#387, #416) — in the session from the sweep's own batch, in the Curb and GTH from it where it
    quotes every leg, and otherwise from the holding's latest close (`values_from_close`) even where the
    batch prices it, that close's day said beside the figure
    and its pace at that close's own DTE; out of the session with no row that has a cost, the batch's — and where neither gives a
    cost the notice is not sent and not stamped, and the next sweep asks again. The wait is BOUNDED: once a
    whole session has closed since the holding entered the window (`session_closed_since`) — one that
    opened after the holding was recorded — with still no cost, the notice goes without its "now" line, stamped as usual, rather than never.
    """
    settings = deps.settings
    for row in rows:
        try:
            if row["opened_at"] is None or row["manage_notified_at"] is not None:
                continue
            dte = days_to_expiry(row["strike_date"], at)
            if dte < 0 or dte > settings.exit_manage_by_dte:
                continue

            # valued as `/holdings` and the page value it (#387, #416): live in the session, and in the Curb
            # and GTH where the batch quotes every leg; from the latest close otherwise, or live where no
            # row has a cost
            live = cost_to_close(to_position(row), by_code)
            close = values_from_close(at, live is not None, close_candidates(deps.db, row))
            cost = live if close is None else close["cost_to_close"]
            # no cost yet: HELD, unsent and unstamped, until a sweep has one to say
            # — but not for ever: once a whole session has closed since the holding entered the window with
            # still no price, it goes without its "now" line, as it did before #380
            # counted only from a session that opened after the holding was RECORDED: one put on in the
            # evening of the day it entered the window has had no session yet, whatever its Opened says
            entered = _window_entered(row["strike_date"], row["opened_at"], settings.exit_manage_by_dte)
            if cost is None and not session_closed_since(entered, at, from_sql_datetime(row["created_at"])):
                continue
            pace = on_pace(
                row["entry"], dte_at_open(row["strike_date"], row["opened_at"]), dte if close is None else close["dte"]
            )

            line = f"⏰ {row['name']} is at {dte} DTE — manage by {settings.exit_manage_by_dte}"
            if row["entry"] is not None:
                line += f"\nentry {js_string(row['entry'])}"
            if cost is not None:
                line += (
                    f" · now {_fixed(cost)}{_thin_words(at)}"
                    if close is None
                    else f" · {_fixed(cost)} {_close_words(close)}"
                )
            if pace is not None:
                line += f"\non-pace {_fixed(pace)}"
                if cost is not None:
                    gap = cost - pace
                    line += f" — {'behind' if gap > 0 else 'ahead'} by {_fixed(abs(gap))}"
            # stamped only once the notice has actually been delivered, so an undelivered one is
            # retried next sweep while a delivered one is never repeated. `notify` swallows a failed
            # send and therefore cannot be relied on to raise — it reports instead.
            if await deps.notify(line):
                stamp_manage_notified(deps.db, row["id"], to_sql_datetime(at))
        except Exception:
            log.exception("manage-by notice for %s failed:", row["name"])


def _window_entered(strike_date: str, opened_at: str, manage_by_dte: int) -> str:
    """The New York market day a holding entered its manage-by window: the day its DTE reached the
    manage-by DTE, or the day it was Opened where that was later."""
    reached = (date.fromisoformat(normalize_strike_date(strike_date)) - timedelta(days=manage_by_dte)).isoformat()
    return max(reached, opened_at)


def _thin_words(at: datetime) -> str:
    """What a live figure is, after it, where the quotes are thin (#416): " (overnight, thin)" in GTH,
    " (Curb, thin)" in the Curb, and nothing in the session. Mirrors `positions.ts`' `thinWords`."""
    phase = market_phase(at)
    if phase == "overnight":
        return " (overnight, thin)"
    if phase == "curb":
        return " (Curb, thin)"
    return ""


def _close_words(close: PositionSampleRow) -> str:
    """Which stored row a figure is from, after the figure: "at the 20261113 close", or the reading's
    own timing where no close had a cost — never passed off as a close, a weekend's included (#387)."""
    timing = valued_timing(close["observed_at"])
    if timing == "close":
        return f"at the {display_date(close['observed_on'])} close"
    if timing == "after-close":
        return f"on {display_date(close['observed_on'])}, after the close"
    if timing == "before-open":
        return f"on {display_date(close['observed_on'])}, before the open"
    return f"on {display_date(close['observed_on'])}"


def record_samples(db: sqlite3.Connection, rows: list[PositionRow], by_code: ByCode, at: datetime) -> None:
    """One observation per Position per market day, so the decay shape can be checked against this
    book rather than defended on arithmetic (ADR 0011).

    Written freely only in the sample hours, 09:30 to 16:15 in New York, so the day's row is the last
    sweep at or before the options' close. Until then it was rewritten up to New York's midnight, and
    SPXW trades again from about 20:15 — so the row that survived could be an overnight mark under a
    chart that calls it the close. Outside the hours a row is only ever FILLED (a day with none: a trade
    recorded in the evening, a session missed whole) or COMPLETED (a row the feed left without its IV or
    vega), never changed — `takes_sample` decides, and every write carries the sweep's instant in
    `observed_at`, so a filled point is never mistaken for a close. Every calendar day, weekends
    included, because the vol chain needs a row for each (vol.py).

    Guarded per Position, like the telegram send is: the sweep exists to raise alarms, and a sample is
    a nice-to-have that must never be the reason a breach went unmessaged.

    The day is the MARKET day, matching the `dte` stored beside it and the dashboard's column.
    Deliberately not the sweeper's `_utc_date` — that is the expiry reckoning, and the two differ for
    the hours New York is behind UTC, which would pair a New York Wednesday with Thursday's DTE.
    """
    observed_on = market_date(at)
    # SPX's price as this sweep's batch implies it, once for every row: each was valued against the
    # same index. Never a Reference's figure (ADR 0018, 0024); None where the batch cannot give it,
    # which costs the sample nothing else.
    spx = derived_spx(list(by_code.values())).price
    # ...and the batch's contract size, so a holding valued from this row outside the session has a P&L
    # without asking the Provider (#380, migration 0013). Never assumed to be 100.
    size = contract_size(by_code)
    for row in rows:
        try:
            dte = days_to_expiry(row["strike_date"], at)
            if dte < 0:
                continue
            position = to_position(row)
            # unknown, not zero: one leg without a mid and there is no cost to record. The vol may
            # still be there to read — moomoo quotes every option 0/0 out of hours and serves the
            # greeks — and the chain needs the day, so the row is written with the cost left empty
            # (#380, below). And a REGULAR session's only (#416): a GTH, Curb or weekend price is no
            # day's close, so the reading keeps its vol with the cost left empty.
            cost = sampled_price(at, cost_to_close(position, by_code))

            # Per LEG, because a structure has no IV — "IV is never summed" (CLAUDE.md), and these
            # legs run 10.5% to 22.1%, so one number for them would be a fiction. The vegas go with
            # them as the weight those IVs have to be combined with, and are recorded rather than
            # derived later because a vega is only knowable when it was observed.
            #
            # None rather than a partial map, per map: a vol adjustment needs every leg, and half a
            # structure's vol invites an answer computed from half a structure. Gated SEPARATELY,
            # though — a withheld vega does not make the IV reading untrue, and the IV is the half no
            # later sweep can recover.
            ivs = leg_readings(position, by_code, "option_implied_volatility")
            vegas = leg_readings(position, by_code, "option_vega")
            legs_iv = None if ivs is None else to_sqlite_json(ivs)
            legs_vega = None if vegas is None else to_sqlite_json(vegas)
            # The delta the same way and for the same reason as the vega: the risk the owner manages
            # by, only knowable when observed, all or nothing, and gated on its own so a withheld delta
            # never costs the IV or the vega reading beside it.
            deltas = leg_readings(position, by_code, "option_delta")
            legs_delta = None if deltas is None else to_sqlite_json(deltas)
            # nothing observed at all — a leg the Provider did not return — is no row: neither a price
            # nor a reading to keep, and skipping it is quiet, as it always was
            if cost is None and ivs is None and vegas is None and deltas is None:
                continue

            # The day's row as it stands decides what this sweep may do with it: fill it, write it if its
            # figures moved, restamp or replace a provisional one, complete one without its vol readings
            # — or nothing, which is how a settled close stays the close (takes_sample).
            stored = find_position_sample(db, row["id"], observed_on)
            # ...and an EMPTY cost never replaces a stored one, whatever the hour (#380)
            write = takes_sample(at, stored, {"legs_iv": legs_iv, "legs_vega": legs_vega, "cost_to_close": cost})
            if write == "no":
                continue

            # Only when something actually differs. The sweep runs every 15 seconds and the day's row
            # is meant to settle on the close, not to be rewritten 5,760 times — overnight and at
            # weekends nearly every one of those writes stored what was already there, and the IV map
            # triples what each one carries. `observed_at` is NOT compared: it stamps a write, so it says
            # when the figures were last seen to change, which is when they were observed.
            if (
                write == "if-changed"
                and stored is not None
                and stored["dte"] == dte
                and stored["cost_to_close"] == cost
                and stored["legs_iv"] == legs_iv
                and stored["legs_vega"] == legs_vega
                and stored["legs_delta"] == legs_delta
                and stored["spx"] == spx
                and stored["contract_size"] == size
            ):
                continue

            record_position_sample(
                db,
                {
                    "position_id": row["id"],
                    "observed_on": observed_on,
                    "dte": dte,
                    "cost_to_close": cost,
                    "legs_iv": legs_iv,
                    "legs_vega": legs_vega,
                    "legs_delta": legs_delta,
                    "observed_at": to_sql_datetime(at),
                    "spx": spx,
                    "contract_size": size,
                },
            )
        except Exception:
            log.exception("recording a sample for %s failed:", row["name"])
