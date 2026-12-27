"""Adding spreads in one step: each one's holding, when held, and the Monitors it starts with — all of
it, or none of it (#293, ADR 0023). Port of backend/src/create-spread.ts.

The old dashboard made a condor in four requests, a rule and a holding per spread, and a refusal half
way left half a condor behind. Here one request carries the lot, and nothing is written until
everything has passed. The order is `create_monitor.py`'s, for its reason — everything free comes
before the one step that leaves the machine:

1. what the request says about itself: more legs in all than one probe may ask for (`MAX_PROBE_LEGS`), a
   spread that would record nothing, a watched spread carrying a holding's figures, a rule on a leg the
   spread does not have, a threshold the rule refuses, a combo field that does not add up, a name or a
   rule given twice;
2. the database: a holding of that name, a combo name already meaning other legs, an exact copy of a
   rule already there — or, for a HELD spread, an exact copy of a WATCH rule, which it attaches rather
   than copies (#501);
3. ONE probe of every leg of every spread, deduplicated — strict as POST /positions and POST /monitors
   are, so one Contract the Provider refuses refuses the whole request;
4. one transaction: the holdings, then the Monitors, each linked to what holds its Contracts, then any
   older rule the new holdings now cover is adopted, as POST /positions does.

It deletes nothing (#501, ADR 0032, retiring #322's replacement): a held spread's rules are made BESIDE
any rule already on what it watches, a watch rule staying a watch rule, unadopted, and surviving the
holding's close.

It never trades. The only call that leaves the machine is the bounded market-data probe the two older
routes already make (CLAUDE.md's invariants).

Faults are values, with the status they answer as: this has one door, and the wording of every refusal
the older routes share is theirs, word for word, so a form reads the same sentence whichever route
refused it.

**Where the Python differs, and why.** The inputs are the validated request models themselves
(`schemas/spread.py`), their absent fields None where the TypeScript's are undefined. A strike is
written into a sentence through `js_string`, as JavaScript interpolates a number: a JSON `6400` is the
float 6400.0 here, and Python would say "6400.0". Every code is built by `build_spx_code` and so is
ASCII, and Python's sort is JavaScript's on it.
"""

import sqlite3
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal, TypeGuard, cast

from optionality.contract import build_spx_code
from optionality.js import js_string
from optionality.monitor import combo_field_error, threshold_fault, watch_field_error
from optionality.position import positions_holding

from .db.open import atomic
from .db.queries import (
    RuleKey,
    find_position_by_name,
    find_same_rule,
    insert_monitor,
    insert_position,
    link_monitor_to_positions,
    positions_for_monitor,
    update_monitor_fields,
)
from .db.rows import MonitorRow, PositionRow
from .db.time import to_sql_datetime
from .db.values import new_id, to_sqlite_json
from .hydrate import to_position
from .monitors import (
    adopt_orphan_monitors,
    edited_monitor,
    link_to_positions,
    name_taken_words,
    other_structure_named,
    row_short,
    same_rule_words,
)
from .ports import QuoteFetcher, verify_contracts
from .schemas.monitor import (
    DEFAULT_COMBO_FIELD,
    DEFAULT_COMPARE,
    DEFAULT_DIRECTION,
    DEFAULT_SINGLE_FIELD,
    threshold_error,
)
from .schemas.position import DEFAULT_CONTRACTS, stored_qty
from .schemas.spread import MAX_PROBE_LEGS, SpreadIn, SpreadMonitorIn, SpreadsIn


@dataclass(frozen=True)
class SpreadDeps:
    db: sqlite3.Connection
    fetch_quotes: QuoteFetcher
    #: an AWARE datetime, as `Deps.now` answers one
    now: Callable[[], datetime]
    #: the new rows' ids; uuids unless a door scenario states them (ADR 0021)
    new_id: Callable[[], str] | None = None


@dataclass(frozen=True)
class SpreadFault:
    status: Literal[409, 422]
    message: str


@dataclass
class Added:
    """What was added, by id: the page reads the book again rather than trusting an echo of it. A watch
    rule a held spread attached rather than copied (#501) was not added, and is read back from
    `/monitors`, linked to the holding."""

    positions: list[dict[str, str]] = field(default_factory=list)
    monitors: list[dict[str, str]] = field(default_factory=list)


def is_spread_fault(result: Added | SpreadFault) -> TypeGuard[SpreadFault]:
    return isinstance(result, SpreadFault)


@dataclass(frozen=True)
class _Planned:
    """One Monitor, decided: its code, what it watches, and every column it will be written with."""

    code: str
    field: str
    #: the Contracts it watches: the legs for the value, the one contract for a leg
    contracts: list[str]
    columns: dict[str, Any]


def _refuse(message: str, status: Literal[409, 422] = 422) -> SpreadFault:
    return SpreadFault(status=status, message=message)


def _plan(strike_date: str, spread: SpreadIn, m: SpreadMonitorIn, index: int) -> _Planned | SpreadFault:
    """A Monitor of `spread`, as the row it would be, or why it cannot be."""
    which = f"monitor {index + 1} of '{spread.name}'"
    on_leg = m.option_type is not None or m.strike is not None
    compare = DEFAULT_COMPARE if m.compare is None else m.compare
    common = {
        "threshold": m.threshold,
        "direction": DEFAULT_DIRECTION if m.direction is None else m.direction,
        "compare": compare,
    }

    if on_leg:
        if m.option_type is None or m.strike is None:
            return _refuse(f"{which} names a leg: give both its option_type and its strike")
        type_, strike = m.option_type, m.strike
        if not any(leg.option_type == type_ and leg.strike == strike for leg in spread.legs):
            return _refuse(f"{which} watches {type_} {js_string(strike)}, which is not one of its legs")
        field_ = DEFAULT_SINGLE_FIELD if m.field is None else m.field
        unwatchable = watch_field_error(field_)
        if unwatchable:
            return _refuse(unwatchable)
        if threshold_fault(compare, m.threshold):
            return _refuse(cast(str, threshold_error(compare, m.threshold)))
        code = build_spx_code(strike_date, type_, strike)
        return _Planned(
            code=code,
            field=field_,
            contracts=[code],
            columns={
                "code": code,
                "strike_date": strike_date,
                "option_type": type_,
                "strike": strike,
                "field": field_,
                **common,
            },
        )

    if len(spread.legs) < 2:
        return _refuse(f"'{spread.name}' has one leg, so its value is that contract's: watch the leg instead")
    field_ = DEFAULT_COMBO_FIELD if m.field is None else m.field
    unwatchable = watch_field_error(field_)
    if unwatchable:
        return _refuse(unwatchable)
    not_additive = combo_field_error(field_)
    if not_additive:
        return _refuse(not_additive)
    if threshold_fault(compare, m.threshold):
        return _refuse(cast(str, threshold_error(compare, m.threshold)))
    # minus is short (ADR 0013): a credit spread's value is the negative of its cost to close, which
    # `compare: abs` is indifferent to. A leg's quantity goes with it, so the rule values the structure
    # the holding is (#351)
    legs = [
        {
            "sign": -1 if leg.side == "short" else 1,
            "option_type": leg.option_type,
            "strike": leg.strike,
            **stored_qty(leg.qty),
        }
        for leg in spread.legs
    ]
    return _Planned(
        code=spread.name,
        field=field_,
        # a multiset, each leg as many times as its quantity (`monitor_contracts`), so the rule is "all" of a
        # holding only where it values the structure the holding is (#351)
        contracts=[
            build_spx_code(strike_date, leg.option_type, leg.strike)
            for leg in spread.legs
            for _ in range(1 if leg.qty is None else leg.qty)
        ],
        columns={
            "code": spread.name,
            "strike_date": strike_date,
            "option_type": "CMB",
            "strike": 0,
            "field": field_,
            "legs": to_sqlite_json(legs),
            **common,
        },
    )


#: Where each attached rule goes: (the spread's index, the planned rule's index) to the WATCH rule
#: already set exactly so, which the held spread's holding takes as it is (#501).
type _Attaching = dict[tuple[int, int], MonitorRow]


def _in_the_way(
    db: sqlite3.Connection, spreads: list[SpreadIn], planned: list[list[_Planned]], attaching: bool
) -> _Attaching | SpreadFault:
    """Step 2, the database: the first clash it finds, or the WATCH rules a held spread attaches.

    Only an exact copy clashes (#501): a planned rule with the same code, field, direction, compare and
    threshold as one already there. Anything else is made beside what is there, a watch rule's or another
    holding's alike. The exact copy is a 409 — unless the spread is held and the rule is linked to no
    open holding: a WATCH rule already set on what the owner has now sold, which is linked to the new
    holding as it is, its bell kept, rather than made twice. One another open holding owns is refused,
    asking for another threshold: a rule is never linked to two holdings that way. And a combo name means
    one structure: a spread named as a combo of other legs is refused. `attaching=False` asks for the 409
    alone, which is how a clash the write itself ran into is answered."""
    for spread in spreads:
        if spread.held and find_position_by_name(db, spread.name) is not None:
            return _refuse(f"position '{spread.name}' already exists", 409)
    attached: _Attaching = {}
    for i, (spread, mine) in enumerate(zip(spreads, planned, strict=True)):
        for j, p in enumerate(mine):
            legs = p.columns.get("legs")
            if legs and other_structure_named(db, p.code, p.columns["strike_date"], legs) is not None:
                return _refuse(name_taken_words(p.code), 409)
            there = find_same_rule(db, cast(RuleKey, p.columns))
            if there is None:
                continue
            owner = next((h for h in positions_for_monitor(db, there["id"]) if h["closed_on"] is None), None)
            if owner is not None:
                return _refuse(
                    f"holding '{owner['name']}' already has the rule {row_short(there)} on ({p.code}, {p.field}): "
                    "give this one a different threshold",
                    409,
                )
            if not (attaching and spread.held):
                return _refuse(same_rule_words(there), 409)
            attached[(i, j)] = there
    return attached


def twice_over_words(label: str, legs: Iterable[tuple[str, str, float]]) -> str | None:
    """Two legs on one contract: a typo, or a leg that cancels itself. Held twice over is ONE leg with a
    quantity (#351), so that "a Contract held twice" stays a fact about two holdings — a roll day.

    The words alone, for whatever names the legs, each `(side, option_type, strike)`: `'<name>'` here,
    `spread <n>` where `GET /spreads/quote` refuses the same two things (#452, the owner's decision) — one
    set of refusals, so the two routes cannot word them apart."""
    seen: dict[str, str] = {}
    for side, option_type, strike in legs:
        key = f"{option_type} {js_string(strike)}"
        before = seen.get(key)
        if before is not None:
            return (
                f"{label} names {key} twice: give the one leg a quantity"
                if before == side
                else f"{label} is both short and long {key}"
            )
        seen[key] = side
    return None


def _twice_over(spread: SpreadIn) -> SpreadFault | None:
    words = twice_over_words(f"'{spread.name}'", ((leg.side, leg.option_type, leg.strike) for leg in spread.legs))
    return None if words is None else _refuse(words)


class _AttachRaced(Exception):
    """A watch rule the checks chose to attach was attached to another open holding before the write: a
    second save landing between this one's checks and its transaction. Raised inside the transaction so
    it rolls back and is answered as the checks would answer it, never linking one rule to two holdings
    (#501)."""


def _is_unique_clash(err: BaseException) -> bool:
    return isinstance(err, sqlite3.IntegrityError) and "UNIQUE constraint failed" in str(err)


async def create_spreads(deps: SpreadDeps, given: SpreadsIn) -> Added | SpreadFault:
    db = deps.db
    date = given.strike_date

    # 1. what the request says about itself, starting with its size: the one probe is bounded. LEGS, not
    # legs times quantity: a quantity asks the Provider for nothing more, and a spread names a Contract
    # once (`_twice_over`), so legs are at least the codes the probe asks for (#351)
    leg_count = sum(len(spread.legs) for spread in given.spreads)
    if leg_count > MAX_PROBE_LEGS:
        return _refuse(f"this request has {leg_count} legs: at most {MAX_PROBE_LEGS} in one request")
    names: set[str] = set()
    planned: list[list[_Planned]] = []
    watched: set[tuple[str, str]] = set()
    for spread in given.spreads:
        if not spread.held and len(spread.monitors) == 0:
            return _refuse(f"'{spread.name}' is neither held nor watched: nothing would be recorded")
        holding_figures = spread.entry is not None or spread.contracts is not None or spread.opened_at is not None
        if not spread.held and holding_figures:
            return _refuse(f"'{spread.name}' is watched, not held: an entry, a count and an Opened belong to a holding")
        if spread.name in names:
            return _refuse(f"'{spread.name}' is named twice")
        names.add(spread.name)
        twice = _twice_over(spread)
        if twice is not None:
            return twice
        mine: list[_Planned] = []
        for i, m in enumerate(spread.monitors):
            p = _plan(date, spread, m, i)
            if isinstance(p, SpreadFault):
                return p
            # an exact copy only: two rules on one field, an entry signal and a stop, are two rules (#501)
            c = p.columns
            key = (p.code, p.field, c["direction"], c["compare"], c["threshold"])
            if key in watched:
                return _refuse(f"the monitor for ({p.code}, {p.field}) is given twice")
            watched.add(key)
            mine.append(p)
        planned.append(mine)

    # 2. the database
    attaching = _in_the_way(db, given.spreads, planned, True)
    if isinstance(attaching, SpreadFault):
        return attaching

    # 3. one probe, last: the one step that leaves the machine
    codes = sorted(
        {build_spx_code(date, leg.option_type, leg.strike) for spread in given.spreads for leg in spread.legs}
    )
    missing = await verify_contracts(codes, deps.fetch_quotes)
    if missing:
        return _refuse(missing)

    # 4. all of it, in one transaction
    make_id = deps.new_id or new_id
    created_at = to_sql_datetime(deps.now())
    try:
        return await atomic(db, lambda: _write(db, given, planned, attaching, make_id, created_at))
    except (sqlite3.IntegrityError, _AttachRaced) as err:
        # Something got in after the checks — a second save of the same spread, landing between this
        # one's checks and its transaction. The transaction is rolled back, and the clash is answered as
        # the checks would have answered it, rather than as a 500.
        if isinstance(err, sqlite3.IntegrityError) and not _is_unique_clash(err):
            raise
        clash = _in_the_way(db, given.spreads, planned, False)
        if isinstance(clash, SpreadFault):
            return clash
        raise


def _write(
    db: sqlite3.Connection,
    given: SpreadsIn,
    planned: list[list[_Planned]],
    attaching: _Attaching,
    make_id: Callable[[], str],
    created_at: str,
) -> Added:
    date = given.strike_date
    added = Added()
    links: list[tuple[str, list[str], PositionRow | None]] = []
    for i, (spread, mine) in enumerate(zip(given.spreads, planned, strict=True)):
        holding: PositionRow | None = None
        if spread.held:
            holding = {
                "id": make_id(),
                "name": spread.name,
                "strategy": None,
                "strike_date": date,
                "contracts": DEFAULT_CONTRACTS if spread.contracts is None else spread.contracts,
                "entry": spread.entry,
                "legs": to_sqlite_json(
                    [
                        {"side": leg.side, "option_type": leg.option_type, "strike": leg.strike, **stored_qty(leg.qty)}
                        for leg in spread.legs
                    ]
                ),
                "created_at": created_at,
                "opened_at": spread.opened_at,
                "manage_notified_at": None,
                "closed_on": None,
                "exit": None,
                "qty_corrected_at": None,
                "target_notified_at": None,
            }
            insert_position(db, holding)
            added.positions.append({"id": holding["id"], "name": holding["name"]})
        for j, p in enumerate(mine):
            # a watch rule already set exactly so is the holding's as it is, its bell kept (#501)
            there = attaching.get((i, j))
            if there is not None:
                if any(h["closed_on"] is None for h in positions_for_monitor(db, there["id"])):
                    raise _AttachRaced(f"monitor {there['id']} was attached to another holding after the checks")
                # muted by hand, it is switched back on with the holding it now watches for; switched off by
                # the service — quarantine, expiry, a holding's close — it stays off (#501, the owner's
                # decision). Switched on as a PATCH switches one on (`edited_monitor`, #292)
                if there["enabled"] == 0 and there["disabled_reason"] == "manual":
                    update_monitor_fields(
                        db, there["id"], edited_monitor(there, {"enabled": 1, "disabled_reason": None})
                    )
                links.append((there["id"], p.contracts, holding))
                continue
            monitor = cast(
                MonitorRow,
                {
                    "id": make_id(),
                    "code": "",
                    "strike_date": "",
                    "option_type": "",
                    "strike": 0,
                    "field": "",
                    "threshold": 0,
                    "direction": DEFAULT_DIRECTION,
                    "compare": DEFAULT_COMPARE,
                    "legs": None,
                    "scope": None,
                    "enabled": 1,
                    "disabled_reason": None,
                    "triggered": 0,
                    "last_value": None,
                    "last_checked_at": None,
                    "last_alarm_at": None,
                    "created_at": created_at,
                    **p.columns,
                },
            )
            insert_monitor(db, monitor)
            added.monitors.append({"id": monitor["id"], "code": p.code, "field": p.field})
            links.append((monitor["id"], p.contracts, holding))
    for monitor_id, contracts, holding in links:
        if holding is not None:
            # A held spread's rules are ITS rules, so they are linked to it and to nothing else, scoped as
            # against that one holding. Worked out against the whole book, a contract another open holding
            # shares — a neighbouring spread, or scaling in on the same strikes — reads as ambiguous, and
            # the new holding's own stop and delta rule came out linked to nothing.
            owned = positions_holding([to_position(holding)], contracts)
            if not owned.found:
                continue
            update_monitor_fields(db, monitor_id, {"scope": owned.scope})
            link_monitor_to_positions(db, monitor_id, list(owned.found))
        else:
            # a watched spread's rule is linked as POST /monitors links one: to whatever holds its contracts
            link_to_positions(db, monitor_id, contracts)
    # and a rule set before these holdings were recorded is adopted by them, as POST /positions does —
    # all but a watch rule beside one of their own (#501), which stays a watch rule
    adopt_orphan_monitors(db)
    return added
