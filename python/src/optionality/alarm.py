"""Whether a reading alarms, and what to say about it. Mirrors typescript/src/domain/alarm.ts.

Ported under ADR 0017, which extended the golden cases past the arithmetic to the DECISIONS. The
notice is compared exactly, emoji and all: the direction (`fell ≤` against `crossed ≥`), the
recovery (`back above`, `back below`), the reminder suffix, and the rule, figure and distance in the
short form (#388) — `rule_short`, `figure_short`, `distance_short`, which the dashboard writes too.
Two implementations agreeing on that sentence agree about far more than two agreeing on a boolean.

Nothing here sends anything. `alarm_policy` is deliberately absent: it reads the service's Settings,
so this package takes the two knobs directly, exactly as `exit.ExitPolicy` does.
"""

import math
from datetime import datetime

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from optionality.contract import compact_strike_date, contract_name
from optionality.exit import captured
from optionality.js import js_string, math_round, to_fixed
from optionality.monitor import Monitor, is_breached, threshold_distance
from optionality.position import Leg
from optionality.timefmt import display_time


class AlarmState(BaseModel):
    """What the database says about this rule right now. Accepts camelCase too, as the cases write it."""

    model_config = ConfigDict(frozen=True, alias_generator=to_camel, populate_by_name=True)
    triggered: bool
    last_alarm_at: datetime | None


class AlarmPolicy(BaseModel):
    model_config = ConfigDict(frozen=True, alias_generator=to_camel, populate_by_name=True)
    cooldown_seconds: float
    repeat_seconds: float


class AlarmDecision(BaseModel):
    model_config = ConfigDict(frozen=True)
    #: the flag's new value, or None when this reading does not change it
    triggered: bool | None
    #: what to send, or None for nothing. Non-None is also exactly when the stamp moves.
    notice: str | None


UNCHANGED = AlarmDecision(triggered=None, notice=None)


def _seconds_since(when: datetime | None, now: datetime) -> float:
    """Never alarmed counts as long ago, not as never: a rule whose first breach the cooldown
    swallowed has a flag and no stamp, and reading that as "too soon" would silence it for ever."""
    if when is None:
        return math.inf
    return (now - when).total_seconds()


class RuleShape(BaseModel):
    """A rule as its short form needs it (#388): the five facts of a Monitor its words turn on.

    `combo` rather than the legs, because the words need only whether it is one — only a spread's
    price can be a cost to close — and the expiry notice reads a row it has not hydrated.
    """

    model_config = ConfigDict(frozen=True)
    field: str
    combo: bool
    compare: str
    direction: str
    threshold: float


def rule_shape(monitor: Monitor) -> RuleShape:
    """A Monitor's shape, as `monitor_leg_codes` reads a combo: legs present and not empty."""
    return RuleShape(
        field=monitor.field,
        combo=bool(monitor.legs),
        compare=monitor.compare,
        direction=monitor.direction,
        threshold=monitor.threshold,
    )


#: What a rule watches, as a symbol: a price is `value`, a spread's and a contract's alike (#404),
#: and the Greeks are their letters. Vega is `ν`, the Greek letter the other three are, and not
#: `V`, which would read as a value. An unknown field is written as it is stored.
_SYMBOLS = {
    "mid_price": "value",
    "option_delta": "Δ",
    "option_gamma": "Γ",
    "option_theta": "Θ",
    "option_vega": "ν",
    "option_implied_volatility": "IV",
}

#: Fixed places per field, the dashboard's (ADR 0023): a price to the cent, a delta to three, gamma to four.
_PLACES = {"option_delta": 3, "option_gamma": 4}


def _places(field: str) -> int:
    return _PLACES.get(field, 2)


def _fixed(value: float, places: int) -> str:
    """`value.toFixed(places)`, through JavaScript's rounding: 0.0625 is 0.063 here and 0.062 under
    `round`, and the cases carry that difference inside the sentence. From 1e21 it is `String(value)`,
    `1e+300`, where the format below writes 301 digits (#574)."""
    if abs(value) >= 1e21:
        return js_string(value)
    return f"{to_fixed(value, places):.{places}f}"


def _is_cost_to_close(rule: RuleShape) -> bool:
    """A held credit's stop: a combo's signed mid at or below a negative figure (ADR 0013), said as
    the cost to close it watches — `close ≥ 9.44` — and its figure as that cost."""
    return (
        rule.combo
        and rule.field == "mid_price"
        and rule.compare == "signed"
        and rule.direction == "below"
        and math.isfinite(rule.threshold)
        and rule.threshold < 0
    )


def _says_above(rule: RuleShape) -> bool:
    """Whether the rule as SAID is at-or-above, which every arrow follows. Anything not "below" is above."""
    return _is_cost_to_close(rule) or rule.direction != "below"


def _subject(rule: RuleShape) -> str:
    if _is_cost_to_close(rule):
        return "close"
    symbol = _SYMBOLS.get(rule.field, rule.field)
    return f"|{symbol}|" if rule.compare == "abs" else symbol


def _minus(text: str) -> str:
    """The real minus, U+2212, as the pace gap writes it."""
    return f"\u2212{text[1:]}" if text.startswith("-") else text


#: What stands for a threshold or a figure that is not a finite number: a stored rule can hold one, and is
#: still named by the rest of what it says, `|value| ≥ —` (#574).
_NO_FIGURE = "—"


def _typed_places(threshold: float) -> int:
    """The places a threshold was typed with: two at least (`0.20`), and as many more as it carries (`0.125`)."""
    places = 2
    if not math.isfinite(threshold):
        return places
    while places < 10 and to_fixed(threshold, places) != threshold:
        places += 1
    return places


def _shown_places(rule: RuleShape) -> int:
    """The figure's and distance's places: the field's, or the threshold's where it was typed finer —
    a mid of 4.506 against 4.505 is not "4.51, past 0.00" (review of #388)."""
    return max(_places(rule.field), _typed_places(rule.threshold))


def _threshold_text(rule: RuleShape) -> str:
    if not math.isfinite(rule.threshold):
        return _NO_FIGURE
    t = -rule.threshold if _is_cost_to_close(rule) else rule.threshold
    return _minus(_fixed(t, _typed_places(t)))


def _size_text(size: float, places: int) -> str:
    """A distance never written as zero when it is not: "<0.001" where it rounds away at these places."""
    if to_fixed(size, places) == 0:
        return f"<{_fixed(10**-places, places)}"
    return _fixed(size, places)


def rule_short(rule: RuleShape) -> str:
    """ "|Δ| ≥ 0.20", "close ≥ 9.44", "value ≤ −1.50": a rule in symbols, with no figure (#388). A
    threshold that is no finite number is a dash, "|Δ| ≥ —"."""
    return f"{_subject(rule)} {'≥' if _says_above(rule) else '≤'} {_threshold_text(rule)}"


def figure_short(rule: RuleShape, value: float) -> str:
    """The figure as served, to its field's places, with a real minus — or, for a cost to close, that cost.
    A dash where it is no finite number."""
    if not math.isfinite(value):
        return _NO_FIGURE
    return _minus(_fixed(-value if _is_cost_to_close(rule) else value, _shown_places(rule)))


def distance_short(rule: RuleShape, distance: float) -> str:
    """ "↑2.41" — the way the figure (its SIZE under abs) must move — "▲ at", or "▲ past 0.050";
    `↓`/`▼` for a rule said `≤`. `threshold_distance` measured it; this only says it."""
    up = _says_above(rule)
    places = _shown_places(rule)
    if distance > 0:
        return f"{'↑' if up else '↓'}{_size_text(distance, places)}"
    if distance == 0:
        return f"{'▲' if up else '▼'} at"
    return f"{'▲' if up else '▼'} past {_size_text(-distance, places)}"


def _said(rule: RuleShape, word: str) -> str:
    """The rule with the message's own word in it: "|Δ| crossed ≥ 0.30", "|Δ| back below 0.30".

    Nothing is mirrored: the rule is written as what it compares, so `|Δ|` beside −0.151 is true of
    its size, and the figure stays as served (review 2026-11-01, then #388)."""
    if word.startswith("back"):
        return f"{_subject(rule)} {word} {_threshold_text(rule)}"
    return f"{_subject(rule)} {word} {'≥' if _says_above(rule) else '≤'} {_threshold_text(rule)}"


def _reading(rule: RuleShape, monitor: Monitor, value: float) -> str:
    d = threshold_distance(value, monitor.threshold, monitor.direction, monitor.compare)
    figure = figure_short(rule, value)
    return figure if d is None else f"{figure}  {distance_short(rule, d)}"


def alarm_transition(
    monitor: Monitor,
    value: float,
    name: str,
    state: AlarmState,
    policy: AlarmPolicy,
    now: datetime,
) -> AlarmDecision:
    rule = rule_shape(monitor)
    breached = is_breached(value, monitor.threshold, monitor.direction, monitor.compare)
    if breached == state.triggered:
        # the flag already says this; the only thing left to decide is whether to re-remind
        if not breached:
            return UNCHANGED
        repeat = policy.repeat_seconds
        if not repeat or _seconds_since(state.last_alarm_at, now) < repeat:
            return UNCHANGED
        return AlarmDecision(
            triggered=None,
            notice=f"⚠️ {name}: {_said(rule, 'still')} — {_reading(rule, monitor, value)} (reminder)",
        )

    # the state changed, and it is written whether or not the owner hears about it
    if _seconds_since(state.last_alarm_at, now) < policy.cooldown_seconds:
        return AlarmDecision(triggered=breached, notice=None)
    above = _says_above(rule)
    if breached:
        words = f"⚠️ {name}: {_said(rule, 'crossed' if above else 'fell')} — {_reading(rule, monitor, value)}"
    else:
        words = f"✅ {name}: {_said(rule, 'back below' if above else 'back above')} — {_reading(rule, monitor, value)}"
    return AlarmDecision(triggered=breached, notice=words)


class AgentRule(RuleShape):
    """A rule as the notice of an agent's write reads it (#456, ADR 0028): its short form's five facts,
    the code it is named by, and whether it is on."""

    code: str
    enabled: bool
    #: the names of the holdings the rule watches, as the route links it; empty for none
    holdings: list[str] = []


def agent_notice(before: AgentRule | None, after: AgentRule) -> str:
    """The one line the owner's phone gets for a write an agent made over MCP (#456, ADR 0028): `before`
    None for a rule added, else the rule as it was and as the write left it. In the alarms' short form
    (#388), the rule named as every alarm names it (`contract_name`), prefixed `🤖 agent` — see
    `agentNotice` in alarm.ts for every form it takes, a rule added on holdings naming them sorted."""

    def name_of(rule: AgentRule) -> str:
        return contract_name(rule.code, rule.code)

    if before is None:
        # sorted as JavaScript's `sort` orders strings: by UTF-16 code unit, which UTF-16BE's bytes follow
        held = sorted(after.holdings, key=lambda name: name.encode("utf-16-be", "surrogatepass"))
        return f"🤖 agent added {name_of(after)} {rule_short(after)}{f' on {", ".join(held)}' if held else ''}"
    if before.enabled and not after.enabled:
        verb: str | None = "muted"
    elif not before.enabled and after.enabled:
        verb = "unmuted"
    else:
        verb = None
    name = name_of(after) if before.code == after.code else f"{name_of(before)} → {name_of(after)}"
    was = rule_short(before)
    now = rule_short(after)
    # the relation alone where the subject is the same, else the whole rule
    then = (
        f"{'≥' if _says_above(after) else '≤'} {_threshold_text(after)}" if _subject(before) == _subject(after) else now
    )
    rule = now if was == now else f"{was} → {then}"
    changed = verb is not None or before.code != after.code or was != now
    head = "🤖 agent:" if verb is None else f"🤖 agent {verb}"
    return f"{head} {name} {rule}{'' if changed else ', unchanged'}"


class AgentHolding(BaseModel):
    """A holding as the notice of an agent's write to the book reads it (#458, ADR 0029): what it was
    recorded with, and its close. Dates as the route serves them, YYYY-MM-DD (either spelling reads)."""

    model_config = ConfigDict(frozen=True)
    name: str
    strike_date: str
    legs: list[Leg]
    entry: float | None
    #: None where what is stored is no count a reply can hold (#574)
    contracts: float | None
    opened_at: str | None
    exit: float | None
    closed_on: str | None


def _leg_short(leg: Leg) -> str:
    """A leg as every place writes it: `−2P6800`, `+C7350` — a quantity of one not written."""
    many = "" if leg.qty == 1 else js_string(leg.qty)
    sign = "\u2212" if leg.side == "short" else "+"
    return f"{sign}{many}{'C' if leg.option_type == 'CALL' else 'P'}{js_string(leg.strike)}"


def _typed_price(value: float) -> str:
    """A price a person typed — an entry, an exit — to its typed places (two at least), a real minus."""
    return _minus(_fixed(value, _typed_places(value)))


def _listed(items: list[str]) -> str:
    """ "A", "A and B", "A, B and C"."""
    return "".join(items) if len(items) <= 1 else f"{', '.join(items[:-1])} and {items[-1]}"


def _utf16_key(text: str) -> bytes:
    """Sorted as JavaScript's `sort` orders strings: by UTF-16 code unit, which UTF-16BE's bytes follow."""
    return text.encode("utf-16-be", "surrogatepass")


def _count_text(count: float | None) -> str:
    """A holding's count, or a dash where none can be read."""
    return _NO_FIGURE if count is None else js_string(count)


def agent_holding_notice(before: AgentHolding | None, after: AgentHolding, taken: list[AgentRule] | None = None) -> str:
    """The one line the owner's phone gets for a write an agent made to the BOOK over MCP (#458, ADR 0029;
    #523): `before` None for a holding recorded, else the holding as it was and as the write left it, whose
    close or quantity was corrected — see `agentHoldingNotice` in alarm.ts for every form it takes."""
    if before is None:
        legs = [leg for leg in after.legs if leg.side == "short"] + [leg for leg in after.legs if leg.side != "short"]
        head = (
            f"🤖 agent recorded {after.name} {compact_strike_date(after.strike_date)} "
            f"{' '.join(_leg_short(leg) for leg in legs)} ×{_count_text(after.contracts)}"
        )
        if after.entry is not None:
            head += f" @ {_typed_price(after.entry)}"
        parts = [head]
        if after.opened_at is not None:
            parts.append(f"opened {compact_strike_date(after.opened_at)}")
        rules = sorted((f"{contract_name(r.code, r.code)} {rule_short(r)}" for r in taken or []), key=_utf16_key)
        if rules:
            parts.append(f"taking over {_listed(rules)}")
        return ", ".join(parts)

    def exit_text(value: float | None) -> str:
        return "—" if value is None else _typed_price(value)

    def day_text(day: str | None) -> str:
        return "—" if day is None else compact_strike_date(day)

    changed: list[str] = []
    if before.exit != after.exit:
        changed.append(f"exit {exit_text(before.exit)} → {exit_text(after.exit)}")
    if day_text(before.closed_on) != day_text(after.closed_on):
        changed.append(f"closed {day_text(before.closed_on)} → {day_text(after.closed_on)}")

    # a quantity corrected (#523): the count, then each leg whose quantity changed, in the order the
    # holding writes its legs, named by its sign, type and strike (the structure is the same before
    # and after: the route corrects a quantity in place, never a different leg)
    def qty_of(leg: Leg) -> int:
        return leg.qty if leg.qty is not None else 1

    def same_leg(a: Leg, b: Leg) -> bool:
        return a.side == b.side and a.option_type == b.option_type and a.strike == b.strike

    def leg_name(leg: Leg) -> str:
        return (
            f"{'−' if leg.side == 'short' else '+'}{'C' if leg.option_type == 'CALL' else 'P'}{js_string(leg.strike)}"
        )

    quantities: list[str] = []
    if before.contracts != after.contracts:
        quantities.append(f"contracts {_count_text(before.contracts)} → {_count_text(after.contracts)}")
    for was in before.legs:
        now = next((leg for leg in after.legs if same_leg(was, leg)), None)
        if now is not None and qty_of(was) != qty_of(now):
            quantities.append(f"{leg_name(was)} qty {js_string(qty_of(was))} → {js_string(qty_of(now))}")
    if quantities:
        return f"🤖 agent corrected {after.name}: {', '.join(changed + quantities)}"
    return f"🤖 agent corrected the close of {after.name}: {', '.join(changed) if changed else 'unchanged'}"


def late_notice(text: str, meant_for: datetime, tz_name: str = "") -> str:
    """A message Telegram took only when it was tried again (#576): when it was meant for, on a first line
    of its own — `⏱ from 22:14`, in the zone given — then the message as it was."""
    return f"⏱ from {display_time(meant_for, tz_name)[11:16]}\n{text}"


class TargetReached(BaseModel):
    """A holding at its Target, as the notice of it reads one (#578): the Levels' own `target`, and the
    figures of the one reading that reached it."""

    model_config = ConfigDict(frozen=True)
    name: str
    target: float
    entry: float
    #: the Cost to close now
    cost: float
    dte: int


def target_notice(held: TargetReached) -> str:
    """The one message a holding gets for reaching its Target (#578, ADR 0011): its name and the Target,
    then the Entry, the cost now, the share captured and the DTE. The words only: whether it IS there is
    `exit_levels`' `reached`. Every price to two places, an Entry typed finer included, and the share a whole
    percent, as the page rounds it."""

    def price(value: float) -> str:
        # a cost a hair under zero is no cost: `now 0.00`, never `now −0.00`
        text = _fixed(value, 2)
        return "0.00" if text == "-0.00" else _minus(text)

    share = captured(held.entry, held.cost)
    kept = _NO_FIGURE if share is None else f"{_minus(js_string(math_round(share * 100)))}%"
    return (
        f"🎯 {held.name} has reached its target {price(held.target)}"
        f"\nentry {price(held.entry)} · now {price(held.cost)} · {kept} captured · {held.dte} DTE"
    )
