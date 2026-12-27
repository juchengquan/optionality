"""The alarm engine. Port of backend/src/engine/sweeper.ts.

One batched call per sweep for the WHOLE watchlist. The dashboard does NOT render those records: it
polls `/quotes` for a live batch of its own, one per poll per open tab (ADR 0010). A row's value and
its 🔔 still come from the same instant — `build_entries` reads the watched figure once and derives
both the fill bar and the bell from it with `is_breached`, this engine's own predicate — but that
instant is the poll's, not the sweep's, so the dashboard's bell may lead or lag what has been sent.
This engine therefore keeps NO cached view of its last batch: a cached pair was built as the
dashboard's path, the dashboard was wired to the live `/quotes` instead, and after three weeks of no
route calling either they were deleted.

WHETHER a reading alarms is `optionality.alarm` and not this file: the threshold rule, the cooldown
that throttles flapping and the cadence a persisting breach re-reminds on are one decision, and it
takes a reading and two knobs rather than a database. What is left here is the engine — getting the
quotes, deciding which rules are evaluable at all, writing the rows and sending the words. Two more
things left with it: how healthy the engine says it is, which is `health.py` and the whole of the
`SweeperPort` the HTTP layer reads, and the Telegram send itself, which is `notify.py` because the
sweep, the health account, `positions.py` and the MCP door all speak through one outbox, which keeps a
message that did not get through and tries it again.

Nothing here is auto-deleted except an expired monitor past its retention window. A rule the engine
cannot evaluate is quarantined — disabled with a notice, kept for inspection — and never removed.
There are THREE such faults, and the decision in each is `optionality.lifecycle`'s so a notebook can
ask what the next sweep would do without a sweep running (ADR 0017): a contract the Provider does not
recognise (`unknown_contract_verdict`), a figure that never arrives for one it does
(`silence_verdict`), and a row this service cannot hydrate at all (`unreadable_notice`). The first two
are symmetrical in their answer and differ only in how long it takes to be sure. The second used to
be a log line and a `continue`, which is the quietest failure this service had: an alarm that cannot
fire reads exactly like one that is not breached (#167).

One absence is NOT a fault: a price rule whose legs all came back but not all with a two-sided quote
is HELD (`holds_without_quote`, #380) — not evaluated, not counted, nothing said. That is the market
shut or not yet quoting, every evening and every open.

**Where the Python differs, and why.**

- **The alarm policy is read here.** The TypeScript takes `alarmPolicy` from the library's domain; the
  Python library leaves it out because it reads the service's Settings (its docstring says so) and
  takes the two knobs directly, so `_alarm_policy` below reads them into the same fields — as
  `health.py` does for the degraded and flapping policies.
- **JavaScript's sort, and JavaScript's `String`.** The batch's codes are sorted by UTF-16 code unit,
  as `Array.prototype.sort` sorts them, where Python's `sorted` compares code points; the two agree on
  every contract code there is and differ past the Basic Multilingual Plane. A record's `code` and the
  Provider's `name` are whatever the Provider sent, so they are made text as `String` makes it.
- **A row a pydantic model refuses is unreadable here** where the TypeScript casts it and sweeps it
  (`hydrate.py`, issue #266): it is quarantined with `unreadable_notice` by the same guard.
- **`catch (err)` is `except Exception`**, never wider: `asyncio.CancelledError` is the loop stopping
  the sweep on the way out of the process, which ends it rather than counting as a failed sweep. An
  error is logged with its stack (`log.exception`, or `exc_info` at warning level), as Node prints one.
- `SweeperDeps` is a frozen dataclass, `silent_sweeps` a dict, and `now` a `None` that means the real
  clock, as `deps.now?.() ?? new Date()` does.
"""

import logging
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime

from optionality.alarm import AlarmPolicy, AlarmState, alarm_transition
from optionality.contract import contract_name
from optionality.js import js_string
from optionality.js import truthy as js_truthy
from optionality.lifecycle import (
    ExpiringMonitor,
    expiry_verdict,
    holds_without_quote,
    silence_verdict,
    unknown_contract_verdict,
    unreadable_notice,
)
from optionality.monitor import monitor_leg_codes, monitor_value
from optionality.position import position_leg_codes
from optionality.quote import ByCode

from ..db.open import atomic
from ..db.queries import (
    clear_monitor_links,
    delete_monitor_row,
    enabled_monitors,
    find_monitor,
    list_monitors,
    open_positions,
    update_monitor_fields,
)
from ..db.rows import MonitorRow, PositionRow
from ..db.time import from_sql_datetime, to_sql_datetime
from ..db.values import as_string, to_sqlite_bool
from ..env import Settings
from ..hydrate import reads_as_a_date, stored_shape, to_monitor, to_position
from ..notify import Outbox
from ..ports import QuoteFetcher
from ..schemas.monitor import DisabledReason
from ..sweep_interval import at_interval, refusal_words, sweep_interval
from .health import SweepHealth, SweepHealthDeps
from .positions import PositionSweepDeps, notice_manage_by, notice_target, record_samples
from .watching import record_watch_samples

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class SweeperDeps:
    db: sqlite3.Connection
    settings: Settings
    fetch_quotes: QuoteFetcher
    #: the process's one outbox, the MCP door's too, so that the messages of both keep their order
    outbox: Outbox
    now: Callable[[], datetime] | None = None


#: What makes a rule the rule it is: the contract or legs it values, the figure, and the line.
_DEFINITION = (
    "code",
    "strike_date",
    "option_type",
    "strike",
    "legs",
    "field",
    "threshold",
    "direction",
    "compare",
)


def _redefined(before: MonitorRow, now: MonitorRow) -> bool:
    """Whether a rule changed what it watches between the read a batch was valued for and now."""
    return any(before[k] != now[k] for k in _DEFINITION)  # type: ignore[literal-required]


def _still_the_rule(db: sqlite3.Connection, before: MonitorRow) -> bool:
    """Whether a rule read before the fetch is, now, still on and still the rule it was: neither
    deleted, muted nor redefined while the batch was out. Read inside the caller's transaction."""
    current = find_monitor(db, before["id"])
    return current is not None and bool(current["enabled"]) and not _redefined(before, current)


def _utc_date(when: datetime) -> str:
    """The date a sweep reckons expiry against: the UTC day, as the Python's `utcnow().date()` gave.

    Deliberately NOT the market date, even though `dte` on the dashboard is. The two genuinely differ
    for the hours when New York is a day behind UTC, so a contract can read `dte: 0` while the sweep
    already calls it expired. Carried across unchanged: changing it would mute a monitor on a
    different day from the one the other backend would have, and that is a decision, not a port."""
    return when.astimezone(UTC).date().isoformat()


def _last_alarm_at(monitor: MonitorRow) -> datetime | None:
    return None if monitor["last_alarm_at"] is None else from_sql_datetime(monitor["last_alarm_at"])


def _alarm_policy(settings: Settings) -> AlarmPolicy:
    return AlarmPolicy(cooldown_seconds=settings.alarm_cooldown_seconds, repeat_seconds=settings.alarm_repeat_seconds)


def _js_sorted(codes: set[str]) -> list[str]:
    """`[...codes].sort()`: by UTF-16 code unit, which is the order JavaScript's default sort uses.
    Big-endian UTF-16 bytes compare as the code units they encode."""
    return sorted(codes, key=lambda code: code.encode("utf-16-be", "surrogatepass"))


#: a key a record does not have, which JavaScript reads as `undefined`
_ABSENT = object()


def _js_text(value: object) -> str:
    """`String(value)` for a field of a quote, which is whatever the Provider sent."""
    if value is _ABSENT:
        return "undefined"
    if isinstance(value, str):
        return value
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return js_string(value)
    return str(value)


class MonitorSweeper:
    def __init__(self, deps: SweeperDeps) -> None:
        self._deps = deps
        #: Consecutive sweeps a monitor's figure has failed to arrive for, by monitor id.
        #:
        #: In memory, like everything `health.py` remembers and for its reason: the claim is about a
        #: RUN of sweeps, and a restart genuinely breaks the run — nothing was being swept while the
        #: service was down, so a count carried across it would be about a stretch of time the engine
        #: did not observe. The cost is that a deploy gives a silent rule its N sweeps again, which is
        #: the conservative direction.
        self.silent_sweeps: dict[str, int] = {}
        #: The refusal last said in the log, so it is said once (`every_seconds`).
        self._refusal_said: str | None = None
        #: The engine's account of itself, and the `SweeperPort` the HTTP layer reads (health.py). It
        #: is the sweep's own, rather than a dependency, because nothing else may write to it: a sweep
        #: is the only thing that knows whether a sweep succeeded.
        self.health = SweepHealth(
            SweepHealthDeps(
                settings=deps.settings, notify=self._notify, now=self._now, every_seconds=self.every_seconds
            )
        )

    def every_seconds(self) -> int:
        """The interval the sweep runs at now: the page's choice, or `.env`'s (#442, ADR 0025). Read from
        the database every time it is asked — by the scheduler at every tick, and by the counts below —
        so a choice made on the page is in force at the next sweep with no restart."""
        at = sweep_interval(self._deps.db, self._deps.settings)
        # a stored value refused (a hand edit, or a database it could not read) is said ONCE when it
        # appears — at boot, or whenever it is edited in — and once when it clears, never per tick
        # (#442's review): asked at every tick and every reading, a line each time would bury the log
        if at.refused != self._refusal_said:
            if at.refused is not None:
                log.error("%s", refusal_words(at))
            else:
                log.info(
                    "sweep_interval is no longer refused: sweeping every %ss, %s",
                    at.seconds,
                    "set from the page" if at.source == "settings" else "MONITOR_INTERVAL_SECONDS",
                )
            self._refusal_said = at.refused
        return at.seconds

    def _now(self) -> datetime:
        return self._deps.now() if self._deps.now is not None else datetime.now(UTC)

    async def _notify(self, text: str) -> None:
        """Tell the owner. What became of it is the outbox's business: it keeps what did not get through and
        tries it again, so nothing in a sweep waits for more than the first attempt (notify.py)."""
        await self._deps.outbox.deliver(text)

    # --- the sweep -------------------------------------------------------------------------------
    async def sweep(self) -> None:
        """One sweep, and an honest account of whether it happened.

        The account is the whole point of the wrapper. `_run_sweep` below records success on its LAST
        line, because everything between the batch and that line — quarantine, the alarm loop, the
        samples, the holdings' notices — is work the sweep exists to do, and a sweep that did not do it
        has not succeeded however cleanly the quotes arrived. Success used to be recorded the moment
        the batch came back, which put all of that outside any failure path: a raise reached
        `scheduler`, which logs and returns, and `/health` went on saying `last_sweep_ok: true` and
        `alarms: "active"` with nothing being evaluated. `_stale_for()` cannot see it either, since
        `sweep_at` is stamped at the START of a sweep — one that begins every 15 seconds and raises
        every time is never stale. The watchdog covers a sweep that HANGS, not one that raises.

        It still returns rather than raising: a broken sweep must not kill the loop, which is
        `scheduler`'s rule and the reason its own catch stays where it is.
        """
        try:
            await self._run_sweep()
        except Exception as err:
            log.exception("monitor sweep failed:")
            await self.health.failure(f"the sweep threw: {err}")

    async def _run_sweep(self) -> None:
        db = self._deps.db
        # held as a local as well as on the account: a sweep takes real time, and every date the sweep
        # reckons — expiry, and the samples' market day — must come from ONE instant or a sweep
        # straddling midnight disagrees with itself
        at = self._now()
        self.health.started_sweep(at)
        today = _utc_date(at)

        active = await self._run_expiry_lifecycle(today)
        self._forget_silence_but(active)

        # positions join the batch even when nothing alarms on them: the dashboard values them from
        # this same fetch, and a held position must not read as "—" merely because you happen not to
        # be watching it. This widens the batch only — the alarm loop below still runs over `active`.
        # The rows, not only their codes: the same list is what the samples below are written from, so
        # a Position cannot be in the batch and missing from the record.
        #
        # HYDRATED PER ROW, inside a try. This ran as two bare flatMaps in the TypeScript, so a corrupt
        # row took the whole sweep down — every minute, with the healthy rules never evaluated and no
        # alarm ever sent, which is #81's failure mode through a different door (review 2026-11-01).
        #
        # Filtering here also protects `_quarantine_unknown`, which hydrates again inside a transaction.
        legible: list[MonitorRow] = []
        unreadable: list[MonitorRow] = []
        monitor_codes: list[str] = []
        for monitor in active:
            try:
                monitor_codes.extend(monitor_leg_codes(to_monitor(monitor)))
                legible.append(monitor)
            except Exception:
                log.warning("cannot read monitor %s:", monitor["code"], exc_info=True)
                unreadable.append(monitor)
        if unreadable:
            await self._quarantine_unreadable(unreadable)
        active = legible

        # positions join the batch for the dashboard's sake, so an unreadable one costs its own figures
        # and nothing else. A holding is not a rule and cannot be quarantined; the panel shows the gap.
        #
        # Only those still HELD. A closed holding is kept with its history (ADR 0022), but it is not
        # valued, sampled or told it is due a manage-by: its last sample is the record of how it ended,
        # and a sweep writing one more would rewrite that record with a market it was no longer in.
        position_rows: list[PositionRow] = []
        position_codes: list[str] = []
        for position in open_positions(db):
            try:
                position_codes.extend(position_leg_codes(to_position(position)))
                position_rows.append(position)
            except Exception:
                log.warning("cannot read position %s:", position["name"], exc_info=True)
        codes = _js_sorted({*monitor_codes, *position_codes})
        if not codes:
            await self.health.success()
            return

        try:
            records, bad_codes = await self._deps.fetch_quotes(codes)
        except Exception:
            self.health.fetched(False)
            log.exception("monitor sweep snapshot failed:")
            await self.health.failure()
            return
        self.health.fetched(True, self._now())

        surviving = active
        if bad_codes:
            surviving = await self._quarantine_unknown(active, set(bad_codes))

        by_code: ByCode = {_js_text(r.get("code", _ABSENT)): r for r in records}
        refused = await self._evaluate(surviving, by_code)
        # These are about POSITIONS, not about alarms. They live here only because this is where the
        # batch is, so they take it as an argument instead (positions.py).
        #
        # The holdings were read BEFORE the call, and a close can land while it is in flight. The rules are
        # checked again by now (a rule muted mid-fetch is not alarmed on); the holdings are too, so a holding
        # closed during the fetch gets no sample dated after it ended and no notice about a trade
        # that is over (ADR 0022).
        still_open = {p["id"] for p in open_positions(db)}
        held_rows = [p for p in position_rows if p["id"] in still_open]
        record_samples(db, held_rows, by_code, at)
        # ...and the close of what is WATCHED, from the same batch (#402): the rules as they stand now,
        # so one switched off mid-fetch records nothing
        record_watch_samples(db, enabled_monitors(db, True), held_rows, by_code, at)
        # `once`, not the outbox's line: an unsent one is owed, and the next sweep works it out afresh
        deps = PositionSweepDeps(db=db, settings=self._deps.settings, notify=self._deps.outbox.once)
        await notice_target(deps, held_rows, by_code, at)
        await notice_manage_by(deps, held_rows, by_code, at)
        # A watchlist evaluated in part is not a swept watchlist. The rules that COULD be evaluated have
        # been, which is what the containment in `_evaluate` buys; saying so here is what stops the
        # rest from going quiet without a word.
        if refused:
            await self.health.failure(f"could not evaluate {', '.join(refused)}")
            return
        await self.health.success()

    def _forget_silence_but(self, active: list[MonitorRow]) -> None:
        """Drop the silence counts of rules this sweep is not evaluating.

        Left behind, the map grows for ever and a rule unmuted weeks later resumes mid-count. Called
        from the sweep rather than from the alarm loop because a sweep with nothing to fetch returns
        before the loop — and that is precisely the sweep after the last rule was deleted.
        """
        sweeping = {m["id"] for m in active}
        for id_ in [i for i in self.silent_sweeps if i not in sweeping]:
            del self.silent_sweeps[id_]

    async def _run_expiry_lifecycle(self, today: str) -> list[MonitorRow]:
        """Mute with a notice on expiry; delete quietly after the grace period.

        Nothing else is ever auto-deleted, and an unknown-contract quarantine is kept for inspection
        rather than removed (CLAUDE.md)."""
        db, settings = self._deps.db, self._deps.settings
        retention = settings.expired_retention_days
        active: list[MonitorRow] = []
        notices: list[str] = []

        def apply() -> None:
            for monitor in list_monitors(db):
                # a strike date that is no date still sorts, and `''` and `'12/18/2026'` sort before any
                # cutoff: the rule was DELETED as long expired, a holding's as well (#574). So it is not
                # asked whether it expired. One still on goes to the read after this, which refuses it,
                # logs why and switches it off; one already off is left as it is, with no line about it at
                # every sweep.
                if not reads_as_a_date(monitor["strike_date"]):
                    if monitor["enabled"]:
                        active.append(monitor)
                    continue
                # the decision is `optionality.lifecycle.expiry_verdict` (ADR 0017); this applies it. The
                # row is not hydrated here, and need not be: an unreadable one still expires (#388), said
                # by what it does say
                verdict = expiry_verdict(
                    ExpiringMonitor(
                        code=as_string(monitor["code"]),
                        strike_date=monitor["strike_date"],
                        enabled=bool(monitor["enabled"]),
                        rule=stored_shape(monitor),
                    ),
                    today,
                    retention,
                )
                if verdict.notice is not None:
                    notices.append(verdict.notice)
                if verdict.action == "remove":
                    # the links go FIRST. monitor_positions is not managed for us, and deleting a
                    # linked monitor raises FOREIGN KEY constraint failed — inside the sweep, every
                    # minute, so the alarm engine stops altogether (#81). The Position stays: it is a
                    # holding.
                    clear_monitor_links(db, monitor["id"])
                    delete_monitor_row(db, monitor["id"])
                elif verdict.action == "mute":
                    reason: DisabledReason = "expired"
                    update_monitor_fields(
                        db, monitor["id"], {"enabled": to_sqlite_bool(False), "disabled_reason": reason}
                    )
                elif monitor["enabled"]:
                    active.append(monitor)

        await atomic(db, apply)
        # after the writes have committed, so a failed send cannot roll back a mute
        for text in notices:
            await self._notify(text)
        return active

    async def _quarantine_unreadable(self, rows: list[MonitorRow]) -> None:
        """A row the engine cannot hydrate: disabled with a notice, kept for inspection.

        The same treatment an unknown contract gets, and for the same reason — a rule the engine cannot
        evaluate is quarantined, never deleted (CLAUDE.md).
        """
        db = self._deps.db
        notices: list[str] = []

        def apply() -> None:
            for monitor in rows:
                # re-read, as the other two quarantines do: the expiry notices were sent after these rows
                # were read, and a rule muted meanwhile keeps the reason it was muted for
                if not _still_the_rule(db, monitor):
                    continue
                reason: DisabledReason = "unreadable"
                update_monitor_fields(db, monitor["id"], {"enabled": to_sqlite_bool(False), "disabled_reason": reason})
                # the words are `optionality.lifecycle.unreadable_notice`'s (ADR 0017); this applies it
                notices.append(unreadable_notice(as_string(monitor["code"])))

        await atomic(db, apply)
        for text in notices:
            await self._notify(text)

    async def _quarantine_unknown(self, active: list[MonitorRow], bad: set[str]) -> list[MonitorRow]:
        """Disable — never delete — monitors whose contracts the Provider does not recognise. Its twin
        is the silence count in `_evaluate`: the same answer to the other half of "cannot evaluate"."""
        db = self._deps.db
        surviving: list[MonitorRow] = []
        notices: list[str] = []

        def apply() -> None:
            for monitor in active:
                # the decision is `optionality.lifecycle.unknown_contract_verdict` (ADR 0017); this
                # applies it
                verdict = unknown_contract_verdict(to_monitor(monitor), bad)
                if not verdict.quarantine:
                    surviving.append(monitor)
                    continue
                # re-read, as `_evaluate` does: this row was read before the fetch, and a rule muted,
                # deleted or redefined while it was out is not the rule the batch answered about.
                # Muted, it would come back disabled as "unknown-contract", its own reason overwritten
                # and a notice sent about a rule nobody is watching; redefined, the next sweep asks anew
                if not _still_the_rule(db, monitor):
                    continue
                reason: DisabledReason = "unknown-contract"
                update_monitor_fields(db, monitor["id"], {"enabled": to_sqlite_bool(False), "disabled_reason": reason})
                if verdict.notice is not None:
                    notices.append(verdict.notice)

        await atomic(db, apply)
        for text in notices:
            await self._notify(text)
        return surviving

    async def _evaluate(self, monitors: list[MonitorRow], by_code: ByCode) -> list[str]:
        """The alarm loop: a figure per rule, `optionality.alarm`'s verdict on it, the write — and, for
        a rule with no figure to evaluate at all, the count toward quarantine.

        The count lives here rather than beside `_quarantine_unknown` because this is the only place
        that knows a figure did not arrive: the fetch succeeded, the contract was priced, and
        `monitor_value` still answered None.

        Answers the rules this sweep could not evaluate at all, named for the record the caller leaves.
        """
        db, settings = self._deps.db, self._deps.settings
        now = self._now()
        stamp = to_sql_datetime(now)
        notices: list[str] = []
        # sized at .env's interval and kept as that TIME at the one in force (#442)
        limit = at_interval(settings, self.every_seconds()).quarantine_after_silent_sweeps
        refused: list[str] = []

        def apply() -> None:
            for row in monitors:
                # Per ROW, inside the transaction, which is the only place it contains anything: one
                # unreadable row — corrupt `legs`, an unparseable date, a write SQLite refuses — used to
                # abort the whole batch and take every other rule's alarm with it. The rules that can be
                # evaluated are, and the sweep reports itself failed rather than clean.
                #
                # NOT a quarantine. That is reserved for the faults the engine can diagnose, and
                # disabling a rule over a fault nobody has read yet would silence it for a reason that
                # might be a bug in here.
                #
                # Where this row's messages start, so a row that fails takes its own back: it queued a
                # "crossed" the instant before its write was refused, and sending that would announce a
                # breach the database has no record of — which re-announces on every sweep after, since
                # `triggered` never got written.
                mark = len(notices)
                try:
                    monitor = to_monitor(row)
                    value = monitor_value(monitor, by_code)
                    if value is None and holds_without_quote(monitor, by_code):
                        # HELD (#380): every leg came back, one without a two-sided quote — moomoo's
                        # 0/0 out of hours, IB Gateway's empty sides, the open quoting one leg first.
                        # Neither evaluated nor counted: the bell, the figure and the last check stay
                        # as the last quoted sweep left them, and nothing is said.
                        self.silent_sweeps.pop(row["id"], None)
                        continue
                    if value is None:
                        # a rule muted, deleted or redefined mid-fetch is counted toward nothing: the
                        # silence was the old rule's, and quarantining it would overwrite the reason it
                        # was muted for
                        if not _still_the_rule(db, row):
                            self.silent_sweeps.pop(row["id"], None)
                            continue
                        # the decision is `optionality.lifecycle.silence_verdict` (ADR 0017); this
                        # applies it
                        verdict = silence_verdict(
                            monitor, set(by_code), self.silent_sweeps.get(row["id"], 0), limit, by_code
                        )
                        if verdict.count is None:
                            self.silent_sweeps.pop(row["id"], None)
                        else:
                            self.silent_sweeps[row["id"]] = verdict.count
                        if verdict.quarantine:
                            reason: DisabledReason = "no-figure"
                            update_monitor_fields(
                                db, row["id"], {"enabled": to_sqlite_bool(False), "disabled_reason": reason}
                            )
                        if verdict.notice is not None:
                            notices.append(verdict.notice)
                        else:
                            log.warning(
                                "silent: %s (%s%s)", monitor.code, verdict.count, f"/{limit}" if limit > 0 else ""
                            )
                        continue
                    # it arrived: the run of silence is over, and a run is what the limit counts
                    self.silent_sweeps.pop(row["id"], None)
                    # re-read: the fetch was awaited, and a request may have changed the row in the
                    # meantime
                    current = find_monitor(db, row["id"])
                    if not current:
                        continue
                    # INCLUDING whether it is still on. Harvesting `triggered` and `last_alarm_at` alone
                    # meant muting a flapping rule while a sweep was out got you the message anyway — and
                    # left the flag on, so the eventual unmute re-fired it (review 2026-11-01). Deleted
                    # and muted are the same answer here: this reading is about a rule that is no longer
                    # being watched.
                    if not current["enabled"]:
                        continue
                    # ...and whether it is still the rule this batch was valued for. A held leg's quantity
                    # corrected (#359) rewrites its value rule's legs, and a PATCH may change its field or
                    # threshold (#292); the figure above answers the OLD definition, and writing or alarming
                    # it onto the new one says a 1×2 crossed on a 1×3's value. The next sweep reads it anew.
                    if _redefined(row, current):
                        continue

                    changes: dict[str, object] = {"last_value": value, "last_checked_at": stamp}
                    # an SPXW contract as the owner reads it everywhere, `20261218 P6800`; anything
                    # else by the Provider's name where it has one — a combo's code IS its name
                    # (`contract_name`)
                    record = by_code.get(monitor.code)
                    named = None if record is None else record.get("name")
                    name = contract_name(monitor.code, _js_text(named) if js_truthy(named) else monitor.code)
                    # the decision is `optionality.alarm`'s; what is left here is turning it into a row
                    # and a message
                    decision = alarm_transition(
                        monitor,
                        value,
                        name,
                        AlarmState(triggered=current["triggered"] != 0, last_alarm_at=_last_alarm_at(current)),
                        _alarm_policy(settings),
                        now,
                    )
                    if decision.triggered is not None:
                        changes["triggered"] = to_sqlite_bool(decision.triggered)
                    if decision.notice is not None:
                        # one condition, not two: the stamp is the record of having SPOKEN, and moving
                        # it for a message that was never queued is what would mute the next reminder
                        changes["last_alarm_at"] = stamp
                        notices.append(decision.notice)
                    update_monitor_fields(db, row["id"], changes)
                except Exception:
                    del notices[mark:]
                    refused.append(row["code"])
                    log.exception("monitor %s could not be evaluated:", row["code"])

        await atomic(db, apply)
        for text in notices:
            await self._notify(text)
        return refused
