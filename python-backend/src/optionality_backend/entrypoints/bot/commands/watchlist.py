"""Reading the watchlist: the stored rules, the three live tables, and one combo's legs. Port of
backend/src/entrypoints/bot/commands/watchlist.ts.

The three live tables — /quotes, /greeks, /vol — differ only in their columns and fail the same way,
which is why they are one function and three column mappers. They are three commands rather than one
wide one because a Telegram table is ~40 monospace characters and four columns at most: a new
question gets a new command, never a fifth column (CLAUDE.md).

**Where the Python differs, and why.**

- **Every figure is JavaScript's.** A quote field is `Number(v)` (`optionality.js.number`), because
  moomoo can send a string; `toFixed` is `format.fixed`; and the codes a combo asks for are sorted as
  `sort()` sorts them, which for the ASCII every built contract code is, is Python's `sorted`.
- **The exit policy is read here** from Settings, as the routes read theirs: the library's
  `ExitPolicy` takes its three knobs directly, where the TypeScript's `exitPolicy` reads Settings.
- A failed fetch is caught as `except Exception`, never wider, so a cancelled task stays cancelled.
"""

from collections.abc import Callable

from optionality.alarm import figure_short, rule_short
from optionality.contract import short_spx_code
from optionality.exit import ExitPolicy
from optionality.js import number
from optionality.monitor import monitor_leg_codes
from optionality.quote import Quote, round4

from ....db.queries import combos_named, list_monitors
from ....db.values import as_string, finite_or_none, from_sqlite_bool
from ....env import Settings
from ....hydrate import stored_shape, to_monitor
from ....monitors import watchlist_quotes
from ..format import FIELD_SHORT, fixed, fmt_value, js_text, py_number, table
from .context import EMPTY_WATCHLIST, BotContext, failed


def _exit_policy(settings: Settings) -> ExitPolicy:
    """The library's `exitPolicy`, which reads Settings: the three knobs, from `.env`."""
    return ExitPolicy(
        take_fraction=settings.exit_take_fraction,
        stop_multiple=settings.exit_stop_multiple,
        manage_by_dte=settings.exit_manage_by_dte,
    )


def _cell(value: object, render: Callable[[float], str]) -> str:
    """A figure that may not have arrived, rendered the way its own field wants."""
    return "—" if value is None else render(number(value))


def monitors(ctx: BotContext, args: list[str]) -> str:
    """The stored rules, each in the short form the alarms use (#388): its rule, its last figure and
    its state — four columns, where the field and the threshold were two of five. A held credit's
    stop reads `close ≥ 9.44` beside its last cost to close, as the dashboard says it."""
    rows = list_monitors(ctx.db)
    if not rows:
        return EMPTY_WATCHLIST
    lines: list[list[str]] = []
    for m in rows:
        # `on`, where it was `armed`: three characters a contract written whole needs (2026-11-17)
        state = "🔔" if from_sqlite_bool(m["triggered"]) else "on"
        if not from_sqlite_bool(m["enabled"]):
            state = "off"
        # a dash for a figure never swept, and for one stored as no number: a rule that is off is rewritten
        # by no sweep, so the whole list went unanswered until somebody mended it (#574)
        rule = stored_shape(m)
        swept = finite_or_none(m["last_value"])
        last = "—" if swept is None else figure_short(rule, swept)
        lines.append([short_spx_code(as_string(m["code"])), rule_short(rule), last, state])
    # `now`, where it was `state`: the heading is the column's widest cell once its words are `on`, `off`
    # and 🔔, and a contract written whole needs the two characters (2026-11-17)
    return table(["contract", "rule", "last", "now"], lines)


async def _quote_table(ctx: BotContext, label: str, headers: list[str], cells: Callable[[Quote], list[str]]) -> str:
    """One live table: one bounded call, and the columns this command asked for."""
    try:
        quotes = await watchlist_quotes(
            ctx.db, ctx.settings.display_tz, ctx.fetch_quotes, now=ctx.now(), policy=_exit_policy(ctx.settings)
        )
    except Exception as err:  # noqa: BLE001 — a Provider that is down is a sentence in the chat, never a silence
        return failed(label, err)
    if not quotes:
        return EMPTY_WATCHLIST
    return table(
        headers,
        [[short_spx_code(q["code"]) + (" 🔔" if q["triggered"] else ""), *cells(q["quote"] or {})] for q in quotes],
    )


def _quotes_cells(snap: Quote) -> list[str]:
    bid = snap.get("bid_price")
    ask = snap.get("ask_price")
    bid_ask = f"{py_number(number(bid))}/{py_number(number(ask))}" if bid is not None and ask is not None else "—"
    return [_cell(snap.get("mid_price"), py_number), bid_ask]


async def quotes(ctx: BotContext, args: list[str]) -> str:
    return await _quote_table(ctx, "Quotes", ["contract", "mid", "bid/ask"], _quotes_cells)


async def greeks(ctx: BotContext, args: list[str]) -> str:
    return await _quote_table(
        ctx,
        "Greeks",
        ["contract", "delta", "gamma", "theta"],
        lambda snap: [
            _cell(snap.get("option_delta"), lambda n: fmt_value("option_delta", n)),
            # SPX gammas are ~1e-4, so five decimals; three would render every gamma as 0.000
            _cell(snap.get("option_gamma"), lambda n: fixed(n, 5)),
            _cell(snap.get("option_theta"), lambda n: fixed(n, 2)),
        ],
    )


async def vol(ctx: BotContext, args: list[str]) -> str:
    return await _quote_table(
        ctx,
        "Vol",
        ["contract", "IV", "vega"],
        lambda snap: [
            _cell(snap.get("option_implied_volatility"), lambda n: fmt_value("option_implied_volatility", n)),
            _cell(snap.get("option_vega"), lambda n: fixed(n, 2)),
        ],
    )


async def combo(ctx: BotContext, args: list[str]) -> str:
    """One combo, leg by leg, with the signed total it is watched on.

    NO partial sums: any missing leg makes the total "incomplete" rather than a number computed from
    part of a structure (CLAUDE.md).
    """
    if not args:
        return "Usage: /combo <name>"
    # the oldest rule of the name: every rule of a name is on one structure (#501), and the table is the
    # structure's, valued on that rule's field
    found = next(iter(combos_named(ctx.db, args[0])), None)
    if not found:
        return f"No combo named '{args[0]}'."
    # a rule the reader refuses is said in its words (#574): raised, it left the message unanswered
    try:
        monitor = to_monitor(found)
    except Exception as err:  # noqa: BLE001 — as the live tables say it
        return failed("Combo", err)
    codes = monitor_leg_codes(monitor)
    try:
        records = (await ctx.fetch_quotes(sorted(set(codes)))).records
    except Exception as err:  # noqa: BLE001 — as the live tables say it
        return failed("Combo", err)
    by_code = {js_text(r.get("code")): r for r in records}

    rows: list[list[str]] = []
    total = 0.0
    complete = True
    for index, leg in enumerate(monitor.legs or ()):
        code = codes[index]
        record = by_code.get(code)
        value = None if record is None else record.get(monitor.field)
        # a quantity beside its sign, `-2`, as the dashboard writes one (#351); one says nothing more
        # the real minus, as /help writes a short leg and every table writes a figure (#388)
        sign = ("+" if leg.sign > 0 else "\u2212") + ("" if leg.qty == 1 else str(leg.qty))
        if value is None:
            rows.append([sign, short_spx_code(code), "—"])
            complete = False
        else:
            total += leg.sign * leg.qty * number(value)
            rows.append([sign, short_spx_code(code), fmt_value(monitor.field, number(value))])
    # 4dp on the total, as the old Python rounded it: a signed sum of three-decimal mids otherwise shows
    # float noise in a figure read as a price
    total_cell = fmt_value(monitor.field, round4(total)) if complete else "incomplete"
    rows.append(["", "total", total_cell])
    return table(["", "leg", FIELD_SHORT.get(monitor.field, monitor.field)], rows)
