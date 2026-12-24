"""The watchlist entries the dashboard and the bot render (ADR 0009, phase 5). Port of
backend/src/watchlist.ts.

Everything a client needs without re-deriving it: how long the contract has left, which holdings the
rule watches, what they cost to close, and how close it is to firing. These used to be computed in the
old Python's routes/ui.py and reachable over no endpoint at all.

**Where the Python differs, and why.**

- **An entry is a `TypedDict`**, the JSON `/quotes` answers and the bot reads. The four keys the
  TypeScript's interface marks optional — `legs`, `combo_value`, `combo_greeks` and `error` — are
  `NotRequired` and ABSENT on a row they do not apply to, as they are on the TypeScript's object: a
  key present as None would answer `null` where the dashboard and the door scenarios see nothing.
- **`MonitorForEntry` subclasses the library's `Monitor`**, with `id` required and `scope` added, as
  the TypeScript's interface extends `Monitor`. `legs` stays the library's `MonitorLeg` models, which
  is the TypeScript's `MonitorLeg[]`; a route turns them into JSON.
- **`codes_for` sorts as JavaScript's `sort()` does**, by UTF-16 code unit, where Python's `sorted`
  compares code points. The two disagree only past the Basic Multilingual Plane, which no contract
  code reaches, but the order is the batch the Provider is asked for and a scenario records it. A
  row's `in_combos` is sorted the same way, for the same reason.
- **A figure the reply cannot carry is caught with `math.isfinite`**, where the TypeScript asks
  `Number.isFinite`: the watched figure is a float here whatever the quote held, because
  `monitor_value` reads it through `optionality.js.number`, as the TypeScript's `monitorValue` reads
  it through `Number()`.
"""

import math
from collections.abc import Iterable
from datetime import UTC, datetime
from typing import Literal, NamedTuple, NotRequired, TypedDict, cast

from optionality.contract import build_spx_code
from optionality.exit import ExitPolicy, dte_at_open, exit_levels
from optionality.expiry import days_to_expiry
from optionality.monitor import (
    COMBO_GREEK_FIELDS,
    Monitor,
    MonitorLeg,
    combo_field_sum,
    is_breached,
    monitor_leg_codes,
    monitor_value,
    threshold_distance,
    threshold_fill,
)
from optionality.position import (
    Position,
    combined_cost_to_close,
    combined_entry,
    combined_pnl,
    cost_to_close_of,
    holds_any_of,
    position_leg_codes,
)
from optionality.quote import ByCode, Quote, StrikeDistance, derived_spx, session_spx, strike_distances


class PositionRef(TypedDict):
    id: str
    name: str


class Schedule(TypedDict):
    """The exit schedule, or None where there is no single holding to schedule (ADR 0011): the
    library's `ExitLevels`, and the two things that place it.

    `position_id` names the holding it is FOR. `positions` happens to hold exactly that one wherever a
    schedule exists — a schedule needs `scope: "all"` and one Position — but a client that read
    `positions[0]` would be relying on that coincidence, and the next change to either condition would
    move the figure onto the wrong holding in silence."""

    dte_at_open: int
    position_id: str
    on_pace: float | None
    pace_gap: float | None
    target: float | None
    stop: float | None
    target_dte: int | None
    manage_by_dte: int
    reached: Literal["target", "stop"] | None
    manage_by_due: bool


class WatchlistEntry(TypedDict):
    id: str
    code: str
    strike_date: str
    #: CALL, PUT, or the CMB a combo is stored as — what the monitors column says, passed through. The
    #: dashboard groups by it, and a single-leg row used to carry nothing to group by: only moomoo's
    #: `US.SPXW261130C8100000`, which would have had to be parsed in the browser.
    option_type: str
    field: str
    threshold: float
    direction: str
    compare: str
    #: breaching NOW, by the figures in this same entry — not the alarm engine's stored verdict.
    #: `last_value` used to sit here too, the sweep's figure beside this fetch's; no client read it and
    #: `/monitors` is where the engine's own record belongs. See ADR 0010.
    triggered: bool
    #: the live figures for this contract, or None for a combo, which has no single contract —
    #: CONTEXT.md calls this a Quote; moomoo's "snapshot" stays in the OpenD client, where their wire
    #: format belongs
    quote: Quote | None
    legs: NotRequired[list[MonitorLeg]]
    combo_value: NotRequired[float | None]
    combo_greeks: NotRequired[dict[str, float | None]]
    error: NotRequired[str]
    dte: int
    scope: str | None
    #: the holdings this rule is LINKED to, one that cannot be read included: the link is stored, and
    #: leaving it out would show a rule across two holdings as the other one's alone (#566)
    positions: list[PositionRef]
    #: whether ANY Contract this rule watches — the one, or any leg of a combo — is a Leg of an OPEN
    #: holding, whether or not the link to one holding is ambiguous (`holds_any_of`). A fact about
    #: Contracts, not a guess about what the rule is for: it tells a risk alarm on something owned from an
    #: entry signal on a candidate where `positions` cannot, because the link names nothing on a roll day,
    #: when two holdings share a Contract. It is also true for a candidate that shares one Contract with a
    #: holding, which is a fact about that Contract (ADR 0023).
    #:
    #: A rule linked to a holding that cannot be read is held too: its legs cannot be asked, but the link
    #: was only made because it held one of these Contracts, and "not held" would read a held spread's
    #: stop as an entry signal (#566). What is asked is `LinkedHolding.position`, None for a closed holding
    #: as well, so this rests on no rule being linked to one (ADR 0022).
    held: bool
    #: the combos in this same watchlist whose legs include this row's Contract, by id and sorted: what
    #: lets a short leg's delta rule sit under its spread (ADR 0023). A DISCOVERED link, like
    #: `positions` — worked out from the legs each combo names, never recorded, so it is only ever as
    #: true as those rules are now. Empty on a combo's own row, and for a Contract no enabled combo holds.
    in_combos: list[str]
    cost_to_close: float | None
    entry: float | None
    pnl: float | None
    fill: int | None
    #: the figure this row is about — the very reading `fill` and `triggered` are drawn from, so a
    #: sentence built from it cannot disagree with the bar or the bell. The raw, SIGNED figure: under
    #: compare "abs" the bar, the bell and `distance` all measure its magnitude. None where it was not
    #: priced, and where JSON cannot write it (NaN, ±Infinity) — an infinite reading still rings.
    watched: float | None
    #: how far `watched` still has to move to breach, in the field's own units: wherever it is a number,
    #: at or below zero exactly when `triggered` (`threshold_distance`). None wherever `watched` is, which
    #: says nothing about the bell.
    distance: float | None
    schedule: Schedule | None
    #: SPX's price as THIS batch implies it, from its options' premiums (`derived_spx`, ADR 0024): the
    #: same on every row, because every row came from the one batch, and on the row so a strike can be
    #: placed against the index of the same instant as its own figures (ADR 0010). None where the batch
    #: cannot give it; never a Reference's figure (ADR 0018).
    spx: float | None
    #: why `spx` is None, in words — or, beside a figure, why it is not current: outside the regular session
    #: the index is not computed, and the figure is its last close's level (`session_spx`, #416)
    spx_reason: str | None
    #: a combo's SHORT legs (minus is short) placed against `spx`, in points and sigma, with each leg's
    #: own delta from this batch (`strike_distances`, #297): what the strike strip draws. Empty for a
    #: single contract, which is no spread.
    short_strikes: list[StrikeDistance]


class MonitorForEntry(Monitor):
    """What `build_entries` needs, and deliberately no more: the engine's `triggered` and `last_value`
    columns are NOT here, so the entry cannot be built from them. That is the fix made structural
    rather than written down — it was a comment before, and the comment was accurate while the code
    beside it was not."""

    id: str
    scope: str | None


class LinkedHolding(NamedTuple):
    """A holding a rule is linked to: named from its row, and read where it can be."""

    id: str
    name: str
    #: None for one that is not among the readable OPEN holdings: its stored row cannot be read
    #: (`to_position`), or it is closed, which nothing linked to a rule ever is (ADR 0022). It adds no
    #: figure to the rule, and none is given across it and the others (#566)
    position: Position | None


def build_entries(
    *,
    monitors: list[MonitorForEntry],
    by_code: ByCode,
    bad: set[str],
    owned: dict[str, list[LinkedHolding]],
    holdings: list[Position],
    policy: ExitPolicy,
    now: datetime | None = None,
) -> list[WatchlistEntry]:
    """Watchlist entries for a set of monitors against an already-fetched batch of records.

    `bad` is the codes the Provider rejected as unknown. `now` is injectable so a test can state the
    date rather than wait for it. `policy` is REQUIRED rather than optional: a schedule that silently
    does not appear because a caller forgot to pass the policy is the shape of bug this project keeps
    finding. `holdings` is every OPEN holding, linked to a rule or not — what `held` is decided against —
    and required for the same reason: a row that says "nothing held" because a caller passed nothing is
    the very misfiling the field exists to prevent.

    Combo entries carry their signed sum under `combo_value` and no per-contract quote: summing other
    fields under the combo's signs would fabricate plausible-but-wrong aggregates, and IV is never
    summed at all (CLAUDE.md).
    """
    # every combo in this watchlist, by the Contracts its legs name: the spreads a single Contract sits
    # in are found from these, as the holdings a rule watches are found from what is held
    combos = [_Combo(id=m.id, codes=frozenset(monitor_leg_codes(m))) for m in monitors if m.legs]
    # once for the batch: every row was priced by it, so every row carries the same index level — said
    # stale outside the regular session, when the index is not computed (#416)
    spx = session_spx(now if now is not None else datetime.now(UTC), derived_spx(list(by_code.values())))
    return [_entry(m, by_code, bad, owned, holdings, policy, now, combos, spx.price, spx.reason) for m in monitors]


class _Combo(NamedTuple):
    id: str
    codes: frozenset[str]


def _entry(
    m: MonitorForEntry,
    by_code: ByCode,
    bad: set[str],
    owned: dict[str, list[LinkedHolding]],
    holdings: list[Position],
    policy: ExitPolicy,
    now: datetime | None,
    combos: list[_Combo],
    spx: float | None,
    spx_reason: str | None,
) -> WatchlistEntry:
    is_combo = bool(m.legs)
    linked = owned.get(m.id, [])
    readable = [h.position for h in linked if h.position is not None]
    unread = len(readable) < len(linked)
    # what this row's figures are worked out from: every holding the rule is linked to, or none of them.
    # A total over the ones that can be read is a partial sum said as a whole (#566)
    positions = [] if unread else readable
    quote = None if is_combo else by_code.get(m.code)

    combo_value = monitor_value(m, by_code) if is_combo else None
    # What it would cost to buy back the options in question (CONTEXT.md) — and "in question" means
    # the Contracts this Monitor NAMES, not the holding's Legs. A Monitor watches Contracts, never a
    # Position; the holding is found afterwards.
    #
    # So an alarm on the call side of a condor costs the call side. It used to be compared against the
    # whole condor's cost: you named two options and it fired on four. For an alarm covering the
    # holding whole this is the same number it always gave.
    #
    # A single Contract reports the figure only when it IS the whole holding — otherwise the row is
    # about one option and the holding's cost belongs on the holding's own row.
    #
    # Only where you hold the Contracts: buying back something you do not have is not a cost, and an
    # unheld combo is still shown and measured on its own signed sum.
    cost_to_close: float | None = None
    if positions:
        if is_combo:
            # costed from the holding's SIDES, restricted to the Contracts this Monitor names — not from
            # the combo's own signed sum. That sum is in the Monitor's own field, which may be delta, and
            # its sign depends on which of the two leg conventions the legs were entered under (#97):
            # derived from signs this figure is inverted under one of them.
            cost_to_close = cost_to_close_of(positions, by_code, monitor_leg_codes(m))
        elif m.scope == "all":
            cost_to_close = combined_cost_to_close(positions, by_code, m.scope)
    # only a rule that covers whole positions has an entry to speak of; a leg rule watches part of a
    # structure and its P&L would be a fraction of someone else's credit
    whole = positions if m.scope == "all" else []

    entry: WatchlistEntry = {
        "id": m.id,
        "code": m.code,
        "strike_date": m.strike_date,
        "option_type": m.option_type,
        "field": m.field,
        "threshold": m.threshold,
        "direction": m.direction,
        "compare": m.compare,
        # derived below, from the figure this row actually shows
        "triggered": False,
        "quote": quote,
        "dte": days_to_expiry(m.strike_date, now),
        "scope": m.scope,
        "positions": [{"id": h.id, "name": h.name} for h in linked],
        "held": unread or holds_any_of(holdings, monitor_leg_codes(m)),
        "in_combos": [] if is_combo else _js_sorted(c.id for c in combos if m.code in c.codes),
        "cost_to_close": cost_to_close,
        "entry": combined_entry(whole) if whole else None,
        "pnl": combined_pnl(whole, by_code) if whole else None,
        # these three are derived below, from the one figure this row is about
        "fill": None,
        "watched": None,
        "distance": None,
        # ONE holding only. Two Positions put on different days have no single DTE at entry, and a
        # blended pace line would hide that rather than say it — ADR 0004 allows a rule to span them,
        # and this declines to guess rather than averaging two trades into one.
        "schedule": None,
        "spx": spx,
        "spx_reason": spx_reason,
        "short_strikes": strike_distances(
            [build_spx_code(m.strike_date, leg.option_type, leg.strike) for leg in m.legs or () if leg.sign < 0],
            by_code,
            spx,
            days_to_expiry(m.strike_date, now),
        )
        if is_combo
        else [],
    }

    if is_combo:
        entry["legs"] = list(m.legs or ())
        entry["combo_value"] = combo_value
        entry["combo_greeks"] = {f: combo_field_sum(m, by_code, f) for f in COMBO_GREEK_FIELDS}
    if any(c in bad for c in monitor_leg_codes(m)):
        entry["error"] = "unknown contract"

    # The figure this row is about, read ONCE and then used for both the fill bar and the bell. They
    # are one claim drawn twice and must not be able to disagree: the bell came from the sweep's stored
    # column while every figure beside it came from this fetch, so a row could show a value past its
    # threshold with no bell, or a bell beside a value well inside it (ADR 0010).
    #
    # It is the rule's OWN field, under the rule's own direction and compare — `monitor_value`, which is
    # the very call the sweep evaluates every rule with. A held combo used to be measured on its cost to
    # close instead, with above/abs forced: that is a PRICE, which a delta rule's threshold is not, so a
    # delta alarm rang here for ever while the sweep stayed silent. Its cost to close is still shown, in
    # its own column; it is not what any alarm is decided by.
    #
    # The price cases are unchanged: under compare 'abs' the sign washes out, so a combo summing to
    # -4.00 and a 4.00 cost to close give the same bell and the same bar.
    watched = combo_value if is_combo else monitor_value(m, by_code)
    entry["fill"] = threshold_fill(watched, m.threshold, m.direction, m.compare)
    # An unreadable figure is neither calm nor breaching, so no bell beside a dash — otherwise the
    # stored state would be back, by the other door. is_breached is the ENGINE's own predicate fed the
    # ENGINE's own value, so the bell flips at the exact threshold and cannot drift from how an alarm is
    # decided. A NaN is unreadable and rings nothing, as the sweep's own comparison says.
    entry["triggered"] = watched is not None and is_breached(watched, m.threshold, m.direction, m.compare)
    # The figure and its distance are SERVED only where JSON can write them. A NaN or an infinite reading
    # in the reply fails its schema and takes every other row of the watchlist down with it, so it is
    # served as no figure — a field the quote schema does not type can carry either. The bar and the bell
    # above are still decided on it: an infinite reading rings, as the sweep alarms on it, and its row
    # shows a bell with no figure and no distance beside it.
    served = _servable(watched)
    entry["watched"] = served
    entry["distance"] = (
        None if served is None else _servable(threshold_distance(served, m.threshold, m.direction, m.compare))
    )

    # Built from THIS entry's own cost to close, so the gap is the gap against the figure the row
    # shows. Fetching /positions/values beside it on the dashboard would compute it against a different
    # instant, which is the fault ADR 0010 settled.
    held = whole[0] if len(whole) == 1 else None
    if held is not None and held.opened_at:
        opened_dte = dte_at_open(held.strike_date, held.opened_at)
        levels = exit_levels(held.entry, opened_dte, entry["dte"], policy, entry["cost_to_close"])
        if levels is not None:
            entry["schedule"] = {"dte_at_open": opened_dte, "position_id": cast(str, held.id), **levels.model_dump()}
    return entry


def _servable(value: float | None) -> float | None:
    """A figure as the reply can carry it: a finite number, or None."""
    return value if value is not None and math.isfinite(value) else None


def _js_sorted(values: Iterable[str]) -> list[str]:
    """`[...values].sort()`: by UTF-16 code unit, which is how JavaScript compares two strings."""
    return sorted(values, key=lambda s: s.encode("utf-16-be", "surrogatepass"))


def codes_for(monitors: list[MonitorForEntry], owned: dict[str, list[LinkedHolding]]) -> list[str]:
    """Every code a batch has to carry for these monitors and the positions they watch.

    A Position can hold legs no Monitor names — a rule watching one wing of a condor, say. Without them
    the cost to close would be a partial sum, so they join the batch instead."""
    codes: set[str] = set()
    for m in monitors:
        codes.update(monitor_leg_codes(m))
    for linked in owned.values():
        for h in linked:
            if h.position is not None:
                codes.update(position_leg_codes(h.position))
    return _js_sorted(codes)
