"""`/monitors` and `/quotes` (ADR 0009, phase 5). Port of backend/src/entrypoints/http/routes/monitors.ts.

A Monitor exists to warn, never to record what you own (CONTEXT.md). That is why creating one links it
to whatever Position already holds its contracts rather than bringing a Position into being, and why
deleting one leaves the Position alone.

**Where the Python differs, and why.**

- **An answer goes through the route's `response_model`**, strict as zod is (`routes/positions.py`
  says why), and a refused one is the 500 a zod parse failing inside `reply` is — on `/quotes` too, whose
  502 is the Provider's call failing and nothing else (#572).
- **zod's `.optional()` leaves an absent key absent**, and a model sets every field it declares: a
  watchlist row answered `"legs": null` on every single-leg rule. `/quotes` answers with
  `response_model_exclude_unset`, so what the entry did not carry stays out — and the quote is a
  LOOSE object (`extra="allow"`), whose named fields are typed and whose others pass through, as
  `z.looseObject` does.
- **PATCH reads "absent" as None.** zod omits an absent key from what it parsed and refuses an
  explicit null, and so does `MonitorPatch` (`schemas/zod.py`), so None here can only mean "not sent" —
  which is what the TypeScript's `!== undefined` asks.
- **The exit policy is read here** from Settings, as `engine/health.py` reads its two: the library's
  `exitPolicy` reader takes the service's Settings and the Python library leaves it out.
- A number is answered as a double, so `8050` may be spelled `8050.0`; the door scenarios compare
  values (`routes/positions.py`).
"""

from typing import Annotated, Any, Literal, cast

from fastapi import APIRouter, Depends, Path, Response
from optionality.exit import ExitPolicy
from optionality.monitor import Monitor, combo_field_error, monitor_leg_codes, watch_field_error
from optionality.position import Position, position_leg_codes
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from ....create_monitor import (
    ComboInput,
    ComboLeg,
    CreateDeps,
    CreateFault,
    Duplicate,
    NameTaken,
    SingleInput,
    create_combo_monitor,
    create_single_monitor,
    is_fault,
)
from ....db.queries import (
    find_monitor,
    find_same_rule,
    list_monitors,
    open_positions,
    positions_for_monitors,
    update_monitor_fields,
)
from ....db.rows import MonitorRow, PositionRow
from ....db.time import display_where_readable
from ....db.values import (
    as_string,
    finite_or_none,
    from_sqlite_bool,
    from_sqlite_json,
    text_or_none,
    to_sqlite_bool,
)
from ....env import Settings
from ....hydrate import to_monitor, to_position
from ....monitors import (
    RuleInUse,
    apply_total_entry,
    delete_rule,
    edited_monitor,
    name_taken_words,
    other_structure_named,
    same_rule_words,
    watchlist_quotes,
)
from ....schemas.monitor import (
    ComboMonitorIn,
    MonitorCreateIn,
    MonitorDeleteQuery,
    MonitorIn,
    MonitorPatch,
    TotalEntryIn,
    is_combo,
    monitor_create_member,
    patch_threshold_error,
    threshold_error,
)
from ....watch_history import contract_set_key, last_closes, rule_history, structure_key
from ....watchlist import WatchlistEntry
from ..deps import Deps
from ..errors import asking_provider, http_error, not_found
from ..validate import valid

#: zod's refusals: no coercion between types, and no number that is not finite
_AS_ZOD = ConfigDict(strict=True, allow_inf_nan=False)


class LegOut(BaseModel):
    model_config = _AS_ZOD

    sign: float
    option_type: str
    strike: float
    #: how many of the Contract one of the combo holds; absent is 1 (#351), and absent is left out, as
    #: zod leaves out an optional key that is not there
    qty: float | None = Field(default=None, exclude_if=lambda v: v is None)


class PositionRefOut(BaseModel):
    model_config = _AS_ZOD

    id: str
    name: str


class MonitorOut(BaseModel):
    model_config = _AS_ZOD

    id: str
    code: str
    strike_date: str
    option_type: str
    #: None only on a rule that cannot be read, whose stored strike no reply can hold (#574)
    strike: float | None
    field: str
    #: None only on a rule that cannot be read, whose stored threshold no reply can hold (#574)
    threshold: float | None
    direction: str
    compare: str
    #: None for a rule on one contract; empty for a combo whose stored legs no reply can hold (#574)
    legs: list[LegOut] | None
    enabled: bool
    scope: str | None
    positions: list[PositionRefOut]
    disabled_reason: str | None
    triggered: bool
    last_value: float | None
    last_checked_at: str | None
    created_at: str | None


class TotalEntryOut(BaseModel):
    model_config = _AS_ZOD

    ok: Literal[True]


def _exit_policy(settings: Settings) -> ExitPolicy:
    """The library's `exitPolicy`, which reads Settings: the three knobs, from `.env`."""
    return ExitPolicy(
        take_fraction=settings.exit_take_fraction,
        stop_multiple=settings.exit_stop_multiple,
        manage_by_dte=settings.exit_manage_by_dte,
    )


#: The field a price rule watches: what a watched spread's history is drawn against (#402).
PRICE_FIELD = "mid_price"


class WatchDayOut(BaseModel):
    """One stored day of the contracts a rule watches (#402): what its history charts draw. `price` is
    the rule's PRICE that day, under its own signs and quantities, whatever field it watches; None where
    a contract had no two-sided quote (#380)."""

    model_config = _AS_ZOD

    observed_on: str
    observed_at: str | None
    timing: Literal["close", "before-open", "after-close", "unrecorded"]
    dte: float
    price: float | None
    legs_iv: dict[str, float] | None
    legs_vega: dict[str, float] | None
    legs_delta: dict[str, float] | None
    spx: float | None


class PriceRuleOut(BaseModel):
    model_config = _AS_ZOD

    id: str
    threshold: float
    direction: str
    compare: str


class WatchSamplesOut(BaseModel):
    """A watched rule's history (#402): every day the sweep stored for the contracts it watches.
    `price_rule` is the rule whose threshold the value is drawn against: this one where it watches the
    price, else the price rule on the same spread (the same code), or None."""

    model_config = _AS_ZOD

    contracts: list[str]
    price_rule: PriceRuleOut | None
    samples: list[WatchDayOut]


class LastCloseOut(BaseModel):
    """A rule's PRICE at its latest close (#402): the latest day with a price taken in a session — never
    today's while the session runs — else the latest with a price at all, said with what it is. Under
    the rule's own signs, whatever field it watches. None where no day had one, for a rule that cannot
    be read, and for a rule on contracts an open holding holds exactly (`last_closes`)."""

    model_config = _AS_ZOD

    price: float
    observed_on: str
    observed_at: str | None
    timing: Literal["close", "before-open", "after-close", "weekend", "unrecorded"]


class CloseOut(BaseModel):
    """Each rule's last close: what the page says for a watched row's value and draws its payoff at where
    there is no live price — out of the session, and while `/quotes` is failing (#402)."""

    model_config = _AS_ZOD

    id: str
    last_close: LastCloseOut | None


def _read_monitor(row: MonitorRow) -> Monitor | str:
    """A rule's row read as a rule, contracts and all, or why it cannot be: a row the hydrator refuses,
    or an expiry no contract can be built on. Both raise a `ValueError`, as the TypeScript's both throw
    an `Error`, and only that is caught."""
    try:
        monitor = to_monitor(row)
        monitor_leg_codes(monitor)
        return monitor
    except ValueError as err:
        return str(err)


_LEGS_OUT = TypeAdapter(list[LegOut])


def _legs_out(stored: Any) -> list[LegOut] | None:
    """A rule's stored legs where the reply can hold them, a leg the domain refuses included, as they were
    always served: None for a rule on one contract, and empty for legs that are no such list."""
    if stored is None:
        return None
    try:
        parsed = from_sqlite_json(as_string(stored))
        return None if parsed is None else _LEGS_OUT.validate_python(parsed)
    except ValueError:
        return []


def monitor_routes(deps: Deps) -> APIRouter:
    db, settings = deps.db, deps.settings
    tz = settings.display_tz

    def out(row: MonitorRow, owned: dict[str, list[PositionRow]] | None = None) -> dict[str, Any]:
        """A rule as it can be served, WHATEVER is stored in it (#574): what the reply's shape holds, as it
        is stored, and anything else left empty. Asked of every rule rather than only of one `to_monitor`
        refuses, because two of these are not its to refuse — the last figure and the last check, which the
        sweep writes again — and because what a damaged rule can still say is what it is found by."""
        return {
            "id": as_string(row["id"]),
            "code": as_string(row["code"]),
            "strike_date": as_string(row["strike_date"]),
            "option_type": as_string(row["option_type"]),
            "strike": finite_or_none(row["strike"]),
            "field": as_string(row["field"]),
            "threshold": finite_or_none(row["threshold"]),
            "direction": as_string(row["direction"]),
            "compare": as_string(row["compare"]),
            "legs": _legs_out(row["legs"]),
            "enabled": from_sqlite_bool(row["enabled"]),
            "scope": text_or_none(row["scope"]),
            # as text whatever is stored there, as `/quotes` serves them: one holding's damaged name failed
            # the response model, and the whole list with it (#572)
            "positions": [{"id": str(p["id"]), "name": str(p["name"])} for p in (owned or {}).get(row["id"], [])],
            "disabled_reason": text_or_none(row["disabled_reason"]),
            "triggered": from_sqlite_bool(row["triggered"]),
            "last_value": finite_or_none(row["last_value"]),
            "last_checked_at": display_where_readable(row["last_checked_at"], tz),
            "created_at": display_where_readable(row["created_at"], tz),
        }

    def one(row: MonitorRow) -> dict[str, Any]:
        """One row, with the holdings linked to it READ BACK rather than assumed.

        Every write answers through this. `out` alone defaults the map to empty, which is right for a
        batch — the list route reads all the links in one query — and wrong for a single reply: it
        answered `positions: []` beside the `scope: "all"` the same transaction had just set, so the
        reply contradicted itself and a client re-rendering a row from it lost the holding's name and
        its leg badge. One extra query per write, on the id that was just written.
        """
        return out(row, positions_for_monitors(db, [row["id"]]))

    #: What create_monitor.py needs, which is the database, one Provider, a clock and the ids.
    creating = CreateDeps(db=db, fetch_quotes=deps.provider.fetch_quotes, now=deps.now, new_id=deps.new_id)

    router = APIRouter()

    # `async def`, as every route here must be: a plain `def` runs in FastAPI's threadpool, off the one
    # loop, and the database refuses a thread that did not open it (db/open.py)
    @router.get("", summary="List monitors", response_model=list[MonitorOut])
    async def list_() -> list[dict[str, Any]]:
        rows = list_monitors(db)
        owned = positions_for_monitors(db, [r["id"] for r in rows])
        return [out(r, owned) for r in rows]

    @router.post("", summary="Create a monitor, single or combo", status_code=201, response_model=MonitorOut)
    async def create(
        payload: Annotated[ComboMonitorIn | MonitorIn, Depends(valid("json", MonitorCreateIn, monitor_create_member))],
    ) -> dict[str, Any]:
        # the payload shape decides: single-leg (option_type + strike) or combo (name + legs).
        # `monitor_create_member` put the same question before validating, so a refusal is the chosen
        # shape's own rather than the union's "Invalid input"
        if is_combo(payload):
            c = cast(ComboMonitorIn, payload)
            result = await create_combo_monitor(
                creating,
                ComboInput(
                    name=c.name,
                    strike_date=c.strike_date,
                    legs=[ComboLeg(sign=leg.sign, option_type=leg.option_type, strike=leg.strike) for leg in c.legs],
                    field=c.field,
                    threshold=c.threshold,
                    direction=c.direction,
                    compare=c.compare,
                    enabled=c.enabled,
                ),
            )
        else:
            p = cast(MonitorIn, payload)
            result = await create_single_monitor(
                creating,
                SingleInput(
                    strike_date=p.strike_date,
                    option_type=p.option_type,
                    strike=p.strike,
                    field=p.field,
                    threshold=p.threshold,
                    direction=p.direction,
                    compare=p.compare,
                    enabled=p.enabled,
                ),
            )
        return reply(result)

    def reply(result: MonitorRow | CreateFault) -> dict[str, Any]:
        """Both faults and the row come back as values (create_monitor.py); this is where they become
        statuses. 422 for anything the rule itself is wrong about, 409 for a rule that is already there
        — the wording is the API's, as the bot's is the bot's."""
        if not is_fault(result):
            return one(cast(MonitorRow, result))
        if isinstance(result, Duplicate):
            raise http_error(409, same_rule_words(result.there))
        if isinstance(result, NameTaken):
            raise http_error(409, name_taken_words(result.name))
        if result.kind == "threshold":
            # never None: create_monitor refused this threshold by the same rule
            raise http_error(422, cast(str, threshold_error(result.compare, result.threshold)))
        raise http_error(422, result.message)

    @router.patch("/{id}", summary="Update a monitor", response_model=MonitorOut)
    async def update(
        id_: Annotated[str, Path(alias="id")],
        given: Annotated[MonitorPatch, Depends(valid("json", MonitorPatch))],
    ) -> dict[str, Any]:
        # An absent key means "leave it", not "set it to None". zod omits an absent key from the parsed
        # object altogether, and rejects an explicit null outright, so what arrives is exactly what was
        # sent — and `MonitorPatch` refuses a null as zod does, so None below is only ever "not sent".
        if not given.model_fields_set:
            raise http_error(422, "nothing to update")
        row = find_monitor(db, id_)
        if row is None:
            raise not_found("monitor")

        changes: dict[str, Any] = {}
        if given.name is not None:
            if row["legs"] is None:
                raise http_error(
                    422, "only combo monitors can be renamed; a single-leg code is derived from its contract"
                )
            # a combo name means one structure (#501): this rule alone is renamed, and refused where the
            # name already means a combo of other legs
            if given.name != row["code"] and other_structure_named(
                db, given.name, row["strike_date"], row["legs"], [id_]
            ):
                raise http_error(409, name_taken_words(given.name))
            changes["code"] = given.name
        compare = given.compare if given.compare is not None else row["compare"]
        threshold = given.threshold if given.threshold is not None else row["threshold"]
        # a stored threshold that is no finite number is nobody's to refuse here: the rule can be switched
        # off, or mended by typing one, and the sweep is what refuses it (#574)
        judged = finite_or_none(threshold)
        why = None if judged is None else patch_threshold_error(compare, judged)
        if why:
            raise http_error(422, why)
        field = given.field if given.field is not None else row["field"]
        # POST refuses a combo on a figure that is not additive across its legs; a PATCH is the
        # same rule reached by another door, and left open it made a combo watch a summed IV that
        # the engine refuses to compute, so the rule fell silent until quarantined (#292)
        # ...and a field no quote carries as a figure is refused on either door, as POST refuses it
        unwatchable = watch_field_error(field) if given.field is not None else None
        if unwatchable:
            raise http_error(422, unwatchable)
        not_additive = combo_field_error(field) if given.field is not None and row["legs"] is not None else None
        if not_additive:
            raise http_error(422, not_additive)
        # only an exact copy of another rule is refused (#501): a second rule on one field is not
        there = find_same_rule(
            db,
            {
                "code": changes.get("code", row["code"]),
                "field": field,
                "direction": given.direction if given.direction is not None else row["direction"],
                "compare": compare,
                "threshold": threshold,
            },
            id_,
        )
        if there is not None:
            raise http_error(409, same_rule_words(there))
        if given.threshold is not None:
            changes["threshold"] = given.threshold
        if given.direction is not None:
            changes["direction"] = given.direction
        if given.field is not None:
            changes["field"] = given.field
        if given.compare is not None:
            changes["compare"] = given.compare
        if given.enabled is not None:
            changes["enabled"] = to_sqlite_bool(given.enabled)
            # re-enabling clears the reason; disabling by hand records that it was by hand, so the
            # sweeper's own quarantine and expiry notices are not overwritten by a manual toggle
            changes["disabled_reason"] = None if given.enabled else "manual"
        return one(update_monitor_fields(db, id_, edited_monitor(row, changes)))

    @router.get(
        "/closes",
        summary="Each rule's last close, from the stored history, asking no Provider",
        response_model=list[CloseOut],
    )
    async def closes() -> list[dict[str, Any]]:
        """Each rule's last close (#402), from the stored history: a database read that asks no Provider,
        so it answers while `/quotes` is failing. One bounded query per set of contracts."""
        rules: list[tuple[str, Monitor | None]] = []
        for row in list_monitors(db):
            read = _read_monitor(row)
            rules.append((row["id"], None if isinstance(read, str) else read))
        holdings: list[Position] = []
        for row in open_positions(db):
            try:
                position = to_position(row)
                position_leg_codes(position)
                holdings.append(position)
            except ValueError:
                continue
        found = last_closes(db, rules, holdings, tz, deps.now())
        return [{"id": id_, "last_close": found.get(id_)} for id_, _ in rules]

    @router.get("/{id}/samples", summary="A watched rule's daily closes", response_model=WatchSamplesOut)
    async def samples(id_: Annotated[str, Path(alias="id")]) -> dict[str, Any]:
        """A watched rule's daily closes (#402): what the sweep stored for the contracts it watches, valued
        under its signs. Stored history, so no Provider call, and asked for once when a watched row's
        history is drawn, never polled. Kept by the contracts, so it survives the rule being edited or
        replaced."""
        row = find_monitor(db, id_)
        if row is None:
            raise not_found("monitor")
        # a rule whose row cannot be read has no contracts to look up: said, in the error shape every
        # refusal has, rather than a 500
        monitor = _read_monitor(row)
        if isinstance(monitor, str):
            raise http_error(422, monitor)
        key = structure_key(monitor)

        def same(other: MonitorRow) -> bool:
            if other["field"] != PRICE_FIELD:
                return False
            read = _read_monitor(other)
            return not isinstance(read, str) and structure_key(read) == key

        price_row = row if row["field"] == PRICE_FIELD else next((m for m in list_monitors(db) if same(m)), None)
        return {
            "contracts": contract_set_key(monitor_leg_codes(monitor)).split(","),
            "price_rule": None
            if price_row is None
            else {
                "id": price_row["id"],
                "threshold": price_row["threshold"],
                "direction": price_row["direction"],
                "compare": price_row["compare"],
            },
            "samples": [
                {**{k: v for k, v in day.items() if k != "value"}, "price": day["value"]}
                for day in rule_history(db, monitor, tz)
            ],
        }

    @router.post("/{id}/total-entry", summary="Spread a total entry across the holding", response_model=TotalEntryOut)
    async def total_entry(
        id_: Annotated[str, Path(alias="id")],
        given: Annotated[TotalEntryIn, Depends(valid("json", TotalEntryIn))],
    ) -> dict[str, Any]:
        if find_monitor(db, id_) is None:
            raise not_found("monitor")
        why = await apply_total_entry(db, id_, given.entry)
        if why:
            raise http_error(422, why)
        return {"ok": True}

    @router.delete("/{id}", summary="Delete a monitor", status_code=204)
    async def remove(
        id_: Annotated[str, Path(alias="id")],
        told: Annotated[MonitorDeleteQuery, Depends(valid("query", MonitorDeleteQuery))],
    ) -> Response:
        if find_monitor(db, id_) is None:
            raise not_found("monitor")
        # 409 as for a holding already closed: the request is well formed, what is stored refuses it
        try:
            await delete_rule(db, id_, held=told.held.split(",") if told.held else ())
        except RuleInUse as err:
            raise http_error(409, str(err)) from None
        return Response(status_code=204)

    return router


class QuoteOut(BaseModel):
    """The contract's live figures, as a watchlist row carries them.

    A loose object: the fields named here are the ones the dashboard and the bot read, and they are
    typed because the service KNOWS they are numbers — each Provider maps its own vendor's figures onto
    these names. Whatever else the Provider returns passes through untouched, for a human reading
    JSON.

    Declared at all because of what phase 8 found: the frontend used to declare `mid_price?: number`
    while the service promised nothing of the kind, so the hand-written interface was a claim rather
    than a fact."""

    model_config = ConfigDict(strict=True, allow_inf_nan=False, extra="allow")

    code: str | None = None
    name: str | None = None
    update_time: str | None = None
    fetched_at: str | None = None
    mid_price: float | None = None
    bid_price: float | None = None
    ask_price: float | None = None
    last_price: float | None = None
    option_delta: float | None = None
    option_gamma: float | None = None
    option_theta: float | None = None
    option_vega: float | None = None
    option_implied_volatility: float | None = None
    option_contract_size: float | None = None


class ScheduleOut(BaseModel):
    """The exit schedule, None where there is no single declared holding to schedule (ADR 0011)."""

    model_config = _AS_ZOD

    dte_at_open: float
    #: the holding this schedule is FOR, so a client never has to infer it from `positions`
    position_id: str
    on_pace: float | None
    pace_gap: float | None
    target: float | None
    stop: float | None
    target_dte: float | None
    manage_by_dte: float
    #: which Level the Cost to close has reached, None for neither (CONTEXT.md: Level)
    reached: Literal["target", "stop"] | None
    manage_by_due: bool


class StrikeDistanceOut(BaseModel):
    """A spread's short strike placed against SPX (`strike_distances`, #297): what the strike strip
    draws. Shared with `/positions/values`, whose holdings carry the same list."""

    model_config = _AS_ZOD

    code: str
    option_type: Literal["CALL", "PUT"]
    strike: float
    #: the leg's own delta from the same batch, or None where it served none
    delta: float | None
    #: how far SPX has still to move to reach the strike: positive while it has not, negative by how far
    #: past. None where there is no SPX, which `spx_reason` explains.
    points: float | None
    #: `points` in sigma to expiry, from the leg's own IV: points / (SPX × IV% / 100 × √(DTE / 365)).
    #: None without points, an IV, or a day left to expiry.
    sigma: float | None
    #: one sigma of SPX to expiry, in points, from the leg's own IV: SPX × IV% / 100 × √(DTE / 365)
    #: (`one_sigma`, #298) — the price map's ±1 sigma band. None without an SPX, an IV, or a day left.
    one_sigma: float | None


class EntryOut(BaseModel):
    """One watchlist row: everything needed to draw it, with no arithmetic left for the client.

    `option_type` is CALL or PUT, and CMB for a combo — named here as well as on the entry because the
    model DROPS what it does not list: a field computed in the service and left out of the schema
    vanishes between the two with nothing failing. `triggered` is breaching NOW, by the figures in this
    same row; the engine's own verdict and its last value live on /monitors, which is what that
    endpoint is for (ADR 0010)."""

    model_config = _AS_ZOD

    id: str
    code: str
    strike_date: str
    option_type: str
    field: str
    threshold: float
    direction: str
    compare: str
    triggered: bool
    quote: QuoteOut | None
    legs: list[LegOut] | None = None
    combo_value: float | None = None
    combo_greeks: dict[str, float | None] | None = None
    error: str | None = None
    dte: float
    scope: str | None
    positions: list[PositionRefOut]
    #: whether any Contract this rule watches is a Leg of an OPEN holding, linked or not — a fact about
    #: Contracts, true on a roll day where `positions` names nothing, and true for a candidate sharing one
    #: Contract with a holding. What tells a risk alarm from an entry signal (ADR 0023).
    held: bool
    #: the ids of the combos in this watchlist whose legs include this row's Contract, sorted; empty on a
    #: combo's row. DISCOVERED from the legs each combo names, as `positions` is from what is held, and
    #: recorded nowhere: it is what sits a short leg's rule under its spread (ADR 0023).
    in_combos: list[str]
    cost_to_close: float | None
    schedule: ScheduleOut | None
    entry: float | None
    pnl: float | None
    fill: float | None
    #: the figure this row is about: the one reading `fill` and `triggered` are drawn from, raw and SIGNED —
    #: under compare "abs" those measure its magnitude. None where it was not priced, or where JSON cannot
    #: write it; an infinite reading still rings.
    watched: float | None
    #: how far `watched` has still to move to breach, in the field's own units: wherever it is a number, at
    #: or below zero exactly when `triggered`, and negative by how far past. None wherever `watched` is,
    #: which says nothing about the bell.
    distance: float | None
    #: SPX's price as this response's one batch implies it, from its options' premiums (ADR 0024): the
    #: same on every row. None where the batch cannot give it, never a Reference's figure.
    spx: float | None
    #: why `spx` is None, in words — or, beside a figure, why it is not current: outside the regular session
    #: the index is not computed, and the figure is its last close's level (`session_spx`, #416)
    spx_reason: str | None
    #: a combo's short legs placed against `spx` (#297); empty for a single contract
    short_strikes: list[StrikeDistanceOut]


def _as_json(entry: WatchlistEntry) -> dict[str, Any]:
    """An entry as the JSON the schema reads: its legs and its short strikes are the library's models."""
    out: dict[str, Any] = {**entry, "short_strikes": [s.model_dump() for s in entry["short_strikes"]]}
    if "legs" in entry:
        out["legs"] = [leg.model_dump() for leg in entry["legs"]]
    return out


def quote_routes(deps: Deps) -> APIRouter:
    """`/quotes` — a live call for the whole watchlist, and the DASHBOARD is its main caller: one batch
    per poll per open tab, which is what makes polling faster cost something (ADR 0010). The bot's
    `/quotes`, `/greeks` and `/vol` answer the same question but go straight to `watchlist_quotes`
    rather than through this route."""
    router = APIRouter()

    @router.get(
        "/quotes",
        summary="Live quotes for the whole watchlist",
        response_model=list[EntryOut],
        response_model_exclude_unset=True,
    )
    async def quotes() -> list[dict[str, Any]]:
        entries = await asking_provider(
            deps.provider,
            lambda fetch_quotes: watchlist_quotes(
                deps.db,
                deps.settings.display_tz,
                fetch_quotes,
                include_combos=True,
                now=deps.now(),
                policy=_exit_policy(deps.settings),
            ),
        )
        return [_as_json(e) for e in entries]

    return router
