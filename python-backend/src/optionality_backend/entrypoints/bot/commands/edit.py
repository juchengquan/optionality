"""Changing or removing a rule, by whatever the owner typed to name it. Port of
backend/src/entrypoints/bot/commands/edit.ts.

`/threshold` and `/unwatch` go through `_matches`, which returns EVERY match rather than the first:
"Ambiguous" is an answer the owner can act on, and silently picking one is how the wrong alarm gets
deleted. Since one contract or spread may carry several rules on a field (#501), the answer lists each
as its id prefix and its short form, and the id prefix is what names one. `/rename` takes a combo's
name, and moves every rule under it together: a name means one structure.

**Where the Python differs, and why.** Only in spelling: a number typed into the phone is
JavaScript's `Number` (`context.require_number`), and a word that is not one is caught as `except
Exception`, the TypeScript's bare `catch`.
"""

import sqlite3

from optionality.alarm import RuleShape
from optionality.contract import expand_spx_short

from ....db.open import atomic
from ....db.queries import (
    combos_named,
    find_monitors_by_identifier,
    find_same_rule,
    update_monitor_fields,
)
from ....db.rows import MonitorRow
from ....monitors import RuleInUse, delete_rule, other_structure_named, row_short
from ..format import limit_error, rule_text, threshold_error
from .context import BotContext, require_number
from .create import already_watching, name_taken


def _matches(db: sqlite3.Connection, args: list[str]) -> list[MonitorRow]:
    """Every monitor the words might mean: the exact code, the joined-and-upcased form, an id prefix,
    or a short contract like `20260918 C8100`."""
    token = args[0] if args else ""
    joined = "".join(args).upper()
    return find_monitors_by_identifier(db, token, joined, expand_spx_short(joined))


def _ambiguous(found: list[MonitorRow]) -> str:
    """Several rules matched (#501): each as its id prefix and its short form, `b562aa49 close ≥ 3.81`,
    so the owner can name one by its id."""
    return "Ambiguous — matches: " + ", ".join(f"{m['id'][:8]} {row_short(m)}" for m in found)


def threshold(ctx: BotContext, args: list[str]) -> str:
    usage = "Usage: /threshold <name, code, id prefix, or contract> <value>"
    if len(args) < 2:
        return usage
    try:
        value = require_number(args[-1])
    except Exception:  # noqa: BLE001 — the TypeScript's bare `catch`: a value it cannot read is a usage error
        return usage
    identifier = args[:-1]
    found = _matches(ctx.db, identifier)
    if not found:
        return f"No monitor matches '{' '.join(identifier)}'."
    if len(found) > 1:
        return _ambiguous(found)
    monitor = found[0]
    bad = limit_error("Threshold", value) or threshold_error(monitor["compare"], value)
    if bad:
        return bad
    there = find_same_rule(ctx.db, {**monitor, "threshold": value}, monitor["id"])
    if there is not None:
        return already_watching(there)
    update_monitor_fields(ctx.db, monitor["id"], {"threshold": value})
    return rule_text(
        monitor["code"],
        RuleShape(
            field=monitor["field"],
            combo=monitor["legs"] is not None,
            compare=monitor["compare"],
            direction=monitor["direction"],
            threshold=value,
        ),
    )


async def rename(ctx: BotContext, args: list[str]) -> str:
    if len(args) != 2:
        return "Usage: /rename <old combo name> <new name>"
    old, new = args
    # every rule of the combo, together: a name means one structure (#501)
    found = combos_named(ctx.db, old)
    if not found:
        return f"No combo named '{old}'."
    ids = [m["id"] for m in found]
    if other_structure_named(ctx.db, new, found[0]["strike_date"], found[0]["legs"], ids) is not None:
        return name_taken(new)
    for m in found:
        there = find_same_rule(ctx.db, {**m, "code": new}, m["id"])
        if there is not None and there["id"] not in ids:
            return already_watching(there)

    def move() -> None:
        for m in found:
            update_monitor_fields(ctx.db, m["id"], {"code": new})

    await atomic(ctx.db, move)
    return f"Renamed {old} → {new} (alarm state and history kept)."


async def unwatch(ctx: BotContext, args: list[str]) -> str:
    if not args:
        return "Usage: /unwatch <name, code, id prefix, or contract like 20260918 C8100>"
    found = _matches(ctx.db, args)
    if not found:
        return f"No monitor matches '{' '.join(args)}'."
    if len(found) > 1:
        return _ambiguous(found)
    monitor = found[0]
    # a holding's rule is refused, and pointed to the page, which asks before it deletes one (#553):
    # here a mistyped name would take a stop with no question asked
    try:
        await delete_rule(ctx.db, monitor["id"])
    except RuleInUse as err:
        why = str(err)
        return f"{why[0].upper()}{why[1:]}. A holding's rule is deleted on the page."
    return f"Removed monitor for {monitor['code']}."
