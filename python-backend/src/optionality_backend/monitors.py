"""Monitor operations that are more than a query (ADR 0009, phase 5). Port of backend/src/monitors.ts.

The non-sweeper half of the old Python's monitor.py; the sweeper itself is the engine's.

**Where the Python differs, and why.**

- **A total is summed left to right, by hand.** The TypeScript reduces the other wings' credits with
  `+` from 0; Python's `sum` of floats has compensated for rounding since 3.12, and would write a
  different last digit into a credit the owner reads back.
- **Hydrating validates** (`hydrate.py`, issue #266): a row the TypeScript would cast and carry is
  refused here, where it is read, and both leave it out and say so in the log (#574).
- `watchlist_quotes`' options are keyword arguments, and `now` defaults to None, which means now.
"""

import json
import logging
import sqlite3
from collections.abc import Collection
from datetime import UTC, datetime
from typing import Any

from optionality.alarm import RuleShape, rule_short
from optionality.exit import ExitPolicy
from optionality.monitor import monitor_contracts
from optionality.position import Position, positions_holding
from optionality.quote import display_records, round4

from .db.open import atomic
from .db.queries import (
    clear_monitor_links,
    combos_named,
    delete_monitor_row,
    enabled_monitors,
    held_rule_fields,
    link_monitor_to_positions,
    open_holdings_using,
    open_positions,
    orphan_monitors,
    positions_for_monitor,
    positions_for_monitors,
    set_monitor_scope,
    set_position_entry,
    solely_watched_positions,
    update_monitor_fields,
)
from .db.rows import MonitorRow
from .hydrate import can_be_read, to_monitor, to_position
from .limits import MAX_FIGURE
from .ports import QuoteFetcher
from .watchlist import LinkedHolding, MonitorForEntry, WatchlistEntry, build_entries, codes_for

log = logging.getLogger(__name__)


def edited_monitor(row: MonitorRow, changes: dict[str, Any]) -> dict[str, Any]:
    """The changes an edit writes, with the alarm state it must forget (#292).

    `triggered` and `last_alarm_at` are the sweep's verdict on the rule AS IT WAS: the next sweep
    compares the new figure against that flag. Kept across a change of what the rule watches, its
    direction or its compare, a ringing rule edited onto a breach never said it crossed, and one
    edited off said "back below" about a rule that was never above. So a change that ACTUALLY
    differs from what is stored makes it a new rule, unrung. So does switching a rule that was off
    back on: muted while ringing, or off with its holding, it comes back as new. A threshold moved
    alone keeps the state, as it always has — the bell then flips at the new line on the next sweep.
    """
    differs = any(k in changes and changes[k] != row[k] for k in ("field", "direction", "compare"))
    reenabled = changes.get("enabled") == 1 and row["enabled"] == 0
    return {**changes, "triggered": 0, "last_alarm_at": None} if differs or reenabled else changes


def row_short(row: MonitorRow) -> str:
    """A stored rule in its short form (#388): `|Δ| ≥ 0.20`, `close ≥ 3.81`, as every surface says one."""
    return rule_short(
        RuleShape(
            field=row["field"],
            combo=row["legs"] is not None,
            compare=row["compare"],
            direction=row["direction"],
            threshold=row["threshold"],
        )
    )


def same_rule_words(there: MonitorRow) -> str:
    """The refusal of an exact copy of a rule (#501): one already there with the same code, field,
    direction, compare and threshold, which would send every alarm twice. It names the rule, and keeps
    the words the page reads a taken field by ("already exists"). One sentence for every door that
    answers with a status — `POST /monitors`, its PATCH, `POST /spreads` — as before."""
    return f"monitor for ({there['code']}, {there['field']}) already exists: {row_short(there)}"


def name_taken_words(name: str) -> str:
    """The refusal of a combo name already meaning another structure (#501)."""
    return f"'{name}' already names a combo with other legs"


class RuleInUse(Exception):
    """A rule an open holding is using, which a delete that did not name that holding leaves alone (#553,
    #565): raised from inside `delete_rule`'s transaction, so nothing has changed when a door says its
    words. They are about this one rule, since other rules may have gone before it."""

    def __init__(self, holdings: list[str]) -> None:
        named = ", ".join(f"'{name}'" for name in holdings)
        super().__init__(f"this rule watches the holding{'s' if len(holdings) > 1 else ''} {named}: it was not deleted")


async def delete_rule(db: sqlite3.Connection, id_: str, *, held: Collection[str] = ()) -> None:
    """Delete a rule for the owner, from either door that takes one: `DELETE /monitors/{id}` and
    `/unwatch`. Refused with `RuleInUse`, which says every open holding linked to it, unless `held` has
    the id of each: the holdings the owner was asked about (#553, #565, ADR 0033). An id in `held` that is
    not one of them, a holding closed since, refuses nothing.

    Who is using it is read INSIDE the transaction that deletes it. Read before, a rule that became a
    holding's stop in between, or another holding's, would go.

    The links go first or the foreign key refuses the delete (#70). The Position itself stays: it is a
    holding, and nothing in this service deletes one as a side effect (ADR 0001).

    Not the sweep's: expiry clean-up calls `delete_monitor_row` itself, linked rules included, because a
    refusal there would raise inside every sweep, which is how the alarm engine once stopped (#81)."""

    def remove() -> None:
        using = open_holdings_using(db, id_)
        if any(holding not in held for holding, _ in using):
            raise RuleInUse([name for _, name in using])
        clear_monitor_links(db, id_)
        delete_monitor_row(db, id_)

    await atomic(db, remove)


def _structure_of(strike_date: str, legs: str | None) -> tuple[Any, ...]:
    """A combo's structure, to compare: its expiry, then each leg with its sign and quantity, in any
    order. Legs that will not read compare as the text they are."""
    try:
        parsed = json.loads(legs if legs is not None else "null")
        mine: list[Any] = sorted(
            (
                leg["option_type"],
                float(leg["strike"]),
                float(leg["sign"]),
                float(1 if leg.get("qty") is None else leg["qty"]),
            )
            for leg in parsed
        )
    except Exception:  # noqa: BLE001 — the TypeScript's bare `catch`: legs that will not read compare as their text
        mine = [str(legs)]
    return (strike_date, *mine)


def other_structure_named(
    db: sqlite3.Connection, name: str, strike_date: str, legs: str | None, except_ids: list[str] | None = None
) -> MonitorRow | None:
    """The combo rule already named `name` over ANOTHER structure than the one given, if there is one:
    a combo name means one structure (#501), so two rules of a name are two rules on one spread, and a
    name over different legs would let the book say one spread's figures under the other's name. The
    same legs under the same name are allowed. `except_ids` is the rules being renamed, which are not in
    their own way."""
    mine = _structure_of(strike_date, legs)
    skip = except_ids or []
    return next(
        (
            m
            for m in combos_named(db, name)
            if m["id"] not in skip and _structure_of(m["strike_date"], m["legs"]) != mine
        ),
        None,
    )


def link_to_positions(db: sqlite3.Connection, monitor_id: str, contracts: list[str]) -> None:
    """Attach a new Monitor to whatever Position already holds its contracts.

    Without this a monitor created through the API is linked to nothing, and everything the Position
    work built — entry, P&L, the derived total — applies only to monitors that predate the migration
    which backfilled these rows. See `positions_holding` for the two cases that deliberately link
    nothing: a contract nothing holds, and a contract something holds twice.
    """
    # only what is still held: a rule watching a contract of a closed holding watches an option, not a
    # holding anyone has any more (ADR 0022) — and only what can be read: one holding that cannot failed
    # every rule's creation (#422's review)
    positions = readable_open_positions(db)
    holding = positions_holding(positions, contracts)
    if not holding.found:
        return
    update_monitor_fields(db, monitor_id, {"scope": holding.scope})
    link_monitor_to_positions(db, monitor_id, list(holding.found))


async def apply_total_entry(db: sqlite3.Connection, monitor_id: str, total: float) -> str | None:
    """Record a credit taken in across everything a rule spans, by deriving the one wing that has no
    rule of its own — the one that cannot be edited directly.

    Returns an error message, or None on success. The per-wing credits stay the single source of truth:
    the total is a way of REACHING them, not a second place to keep them, so the two can never
    disagree.

    Another wing whose record cannot be read refuses the total, by name (#572): what would be left after a
    credit nobody can read is not a credit, and it was written over the one wing's own. An Entry only empty
    is not damage, and is asked for as it always was.
    """
    positions = positions_for_monitor(db, monitor_id)
    if not positions:
        return "no holdings attached to this rule"
    editable = solely_watched_positions(db)
    targets = [p for p in positions if p["id"] not in editable]
    if len(targets) != 1:
        return (
            "every wing here has a rule of its own — set them individually"
            if not targets
            else f"cannot split a total across {len(targets)} wings that have no rule of their own"
        )
    target = targets[0]
    wings = [p for p in positions if p["id"] != target["id"]]
    damaged = next((p for p in wings if not can_be_read(p)), None)
    if damaged is not None:
        return f"cannot split a total: '{damaged['name']}' is under this rule too, and its record cannot be read"
    rest = 0.0
    for credit in (p["entry"] for p in wings):
        if credit is None:
            return "set the other wings' credits first"
        rest += credit
    entry = round4(total - rest)
    # each credit is inside the limit and what is left may still not be, which nobody could read back (#574)
    if abs(entry) > MAX_FIGURE:
        return f"cannot split a total: '{target['name']}' would be left with an Entry past {MAX_FIGURE} either way"
    await atomic(db, lambda: set_position_entry(db, target["id"], entry))
    return None


def _for_entry(row: MonitorRow) -> MonitorForEntry:
    """A monitor row in the shape `build_entries` needs — which no longer includes the engine's
    `triggered` or `last_value`. An entry describes the row as of the batch it is built from, and those
    two describe the last sweep (ADR 0010)."""
    return MonitorForEntry(**dict(to_monitor(row)), scope=row["scope"])


async def watchlist_quotes(
    db: sqlite3.Connection,
    display_tz: str,
    fetch: QuoteFetcher,
    *,
    policy: ExitPolicy,
    include_combos: bool = False,
    now: datetime | None = None,
) -> list[WatchlistEntry]:
    """Live quotes for every enabled monitor — one call for the whole watchlist.

    Used by the bot's `/quotes` family AND by the dashboard, which polls it. The TypeScript's comment
    said the opposite for as long as the route existed: that the dashboard rendered the sweeper's
    cached records instead. It never did, and the sweeper's cached view has since been deleted for
    exactly that reason. The owner ratified the live reading in ADR 0010, so a row's figures come from
    THIS call and its bell is derived from them rather than from the engine's stored verdict.

    `policy` has no default, so a caller that would silently produce entries with no schedule fails
    instead (ADR 0011).

    A rule that cannot be read is left out, not shown as a blank row, and costs no other rule its price
    (#574): the next sweep switches it off, and the page then lists it with its reason.
    """
    monitors = _readable_monitors(enabled_monitors(db, include_combos))
    if not monitors:
        return []
    # A linked holding is an open one (ADR 0022), so it is looked up among those already read rather than
    # read again: one that cannot be read is warned of once, and costs its own figures and not every
    # rule's price (#566). Its id and name are served from the row, as text whatever is stored there, as
    # `/positions/values` serves them.
    holdings = readable_open_positions(db)
    read = {p.id: p for p in holdings}
    owned = {
        id_: [LinkedHolding(id=str(p["id"]), name=str(p["name"]), position=read.get(p["id"])) for p in ps]
        for id_, ps in positions_for_monitors(db, [m.id for m in monitors]).items()
    }
    at = now if now is not None else datetime.now(UTC)
    batch = await fetch(codes_for(monitors, owned))
    return build_entries(
        monitors=monitors,
        by_code=display_records(batch.records, display_tz, at),
        bad=set(batch.unknown),
        owned=owned,
        holdings=holdings,
        now=at,
        policy=policy,
    )


def _readable_monitors(rows: list[MonitorRow]) -> list[MonitorForEntry]:
    """The rules of these that can be read, each as an entry is built from it. One that cannot is said in
    the log, in the sweep's words, and left out (#574)."""
    readable: list[MonitorForEntry] = []
    for row in rows:
        try:
            readable.append(_for_entry(row))
        except Exception:
            log.warning("cannot read monitor %s:", row["code"], exc_info=True)
    return readable


def readable_open_positions(db: sqlite3.Connection) -> list[Position]:
    """Every OPEN holding that can be read: whether a rule watches anything held, and the figures of the
    rules linked to one (`watchlist_quotes`).

    It reads holdings no rule is linked to, so one that cannot be read costs its own Contracts and nothing
    else, as it does in the sweep: a watchlist that failed over a holding it never shows would be the
    larger harm."""
    readable: list[Position] = []
    for row in open_positions(db):
        try:
            readable.append(to_position(row))
        except Exception:
            log.warning("cannot read position %s:", row["name"], exc_info=True)
    return readable


def adopt_orphan_monitors(db: sqlite3.Connection) -> None:
    """Link monitors that watch something now held, and never unlink anything.

    The link is worked out when a thing is created, which handled only one order: position first, then
    monitor. Set the alarm before recording the holding and the monitor stayed orphaned for ever. This
    is the mirror image, so either order works.

    It looks ONLY at monitors that have no link. The tempting alternative — recompute every link on a
    schedule — is worse than the bug: rolling a spread leaves the old and the new sharing a strike for
    a day, a recomputing job would call that contract ambiguous, and a monitor that had worked for
    weeks would silently lose its entry and P&L mid-session. What you already have cannot be taken
    away by something you subsequently hold.

    And never a rule BESIDE a holding's own (#501): one linked to no holding, on a (code, field) a rule
    linked to an open holding watches — a watch rule kept when what it watched was recorded as held —
    stays a watch rule. Worked out once, before any is linked, from the links as they stand, so two
    watch rules on one field are adopted together as one would be; and derived each time, so once that
    holding closes and its rules are unlinked the watch rule is adoptable like any other.
    """
    beside = held_rule_fields(db)
    orphans = [m for m in orphan_monitors(db) if (m["code"], m["field"]) not in beside]
    if not orphans:
        return
    # never onto a closed holding: closing one is what ORPHANED the rules it took (ADR 0022), and
    # adopting them straight back would undo the close — and never onto one that cannot be read, which
    # failed every close and delete beside it (#422's review)
    positions = readable_open_positions(db)
    for row in orphans:
        try:
            contracts = monitor_contracts(to_monitor(row))
        except Exception:
            # a rule that cannot be read watches nothing anyone can name, and failed the recording, closing
            # and deleting of every holding (#574)
            log.warning("cannot read monitor %s:", row["code"], exc_info=True)
            continue
        holding = positions_holding(positions, contracts)
        if not holding.found:
            continue
        set_monitor_scope(db, row["id"], holding.scope)
        link_monitor_to_positions(db, row["id"], list(holding.found))
