"""Building the app for a test. The Python's half of backend/testing/harness.ts.

It keeps that harness's most important property: a test can NEVER reach a real vendor, because the
moomoo SDK blocks indefinitely on a dead port and a missing fake looks like a hung suite (CLAUDE.md).
The sweeper and the Provider's probe are faked for the same reason.

Outside `src/`, as the TypeScript's is outside its `src/`: everything here is correct in a test and a
lie in production — a Provider that prices every code it is asked for, a sweeper that has never swept,
a bearer token of "tok".

A request goes through `httpx2.ASGITransport` ON THE TEST'S OWN LOOP, which is why the tests that use
this are `async def`: the service runs on one asyncio loop (ADR 0021, Decision 6) and its database
connection refuses any other thread. FastAPI's `TestClient` runs the app on a loop in a thread of its
own, and the first query fails there with sqlite3's "objects created in a thread can only be used in
that same thread" — measured, and the reason this is not built on it.

`json` is `json_body`: under its own name it would shadow the standard library's module in every
test that imports both. `body` has no counterpart: an `httpx2` response parses itself (`.json()`).

`FakeProvider` is what it is in the TypeScript: what a test's fake answers with, a function of the
codes asked for. The Provider CLIENT a harness app is built on is `HarnessProvider`, the TypeScript's
anonymous `provider` object given a name. A fake may answer at once or be awaited — a Python lambda
cannot be `async`, and most of the sweep's fakes are lambdas — and `fake_fetcher` awaits only an
answer that is awaitable, as a callback typed `Promise<T> | T` is (README); either way a fake that
raises is a Provider that rejected the batch.
"""

import inspect
import json
import shutil
import sqlite3
import sys
import tempfile
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx2
from fastapi import FastAPI
from optionality.quote import Batch, Quote

from optionality_backend.db.open import atomic, create_database
from optionality_backend.entrypoints.http import Deps, Surfaces, create_app
from optionality_backend.entrypoints.mcp import McpOptions, mcp_server
from optionality_backend.env import Settings, settings_for
from optionality_backend.notify import NotifySender, Outbox, OutboxDeps
from optionality_backend.ports import AccountSource, AlarmState, QuoteFetcher, QuoteGradeReading

TOKEN = "tok"

#: The harness's clock, fixed. A test that invents a date from the REAL clock while the app reads this
#: one is a test that breaks at midnight: derive dates from here and the gap cannot open.
NOW = datetime(2026, 10, 2, 5, 26, 6, 299000, tzinfo=UTC)


def days_from_now(n: int) -> str:
    """A date `n` days from the harness's clock, as YYYY-MM-DD."""
    return (NOW + timedelta(days=n)).date().isoformat()


class FakeSweeper:
    """A sweeper that has never swept, which is what a freshly started service looks like."""

    def __init__(self) -> None:
        self.sweep_at: datetime | None = None
        self.fetch_at: datetime | None = None
        #: None, as a service that has not asked yet: /health then falls back to the port probe
        self.fetch_ok: bool | None = None
        self.ok = True
        self.failures = 0
        self.label = "watching"
        self.bad = False

    def last_sweep_at(self) -> datetime | None:
        return self.sweep_at

    def last_fetch_at(self) -> datetime | None:
        return self.fetch_at

    def last_fetch_ok(self) -> bool | None:
        return self.fetch_ok

    def last_sweep_ok(self) -> bool:
        return self.ok

    def consecutive_failures(self) -> int:
        return self.failures

    def alarm_state(self) -> AlarmState:
        return AlarmState(label=self.label, bad=self.bad)


def priced(records: list[Quote]) -> Batch:
    """A batch in which every code was priced — what a fake Provider answers unless the test is about
    one that was not."""
    return Batch(records=records, unknown=[])


#: What a test answers with: records alone, or a whole batch.
#:
#: Nearly every test prices everything it is asked for, and writing `Batch(records, [])` forty times
#: says nothing. The tests that are ABOUT a code the Provider cannot price answer with the batch
#: itself, and read as the exception they are (#168).
type FakeProvider = Callable[[list[str]], Awaitable[list[Quote] | Batch] | list[Quote] | Batch]


def fake_fetcher(fetch: FakeProvider) -> QuoteFetcher:
    """A fake Provider as the port wants it. `Batch` is a tuple, so a list is records alone."""

    async def fetch_quotes(codes: list[str]) -> Batch:
        answer = fetch(codes)
        if inspect.isawaitable(answer):
            answer = await answer
        return priced(answer) if isinstance(answer, list) else answer

    return fetch_quotes


async def echo_fetcher(codes: list[str]) -> Batch:
    """The permissive default: every requested contract "exists"."""
    return Batch(records=[{"code": c} for c in codes], unknown=[])


def quoting(by_code: dict[str, Quote]) -> QuoteFetcher:
    """A fetcher that returns the given figures per code, and nothing for a code it does not know."""

    async def fetch_quotes(codes: list[str]) -> Batch:
        return priced([{"code": c, **by_code[c]} for c in codes if c in by_code])

    return fetch_quotes


def poisonable(fragment: str) -> QuoteFetcher:
    """A Provider that cannot price a code containing `fragment`, and says so.

    The port carries the answer: a fake Provider reports what it could not price, and moomoo's prose
    is tested where it is spoken, in the OpenD client's suite (#168)."""

    async def fetch_quotes(codes: list[str]) -> Batch:
        unknown = [c for c in codes if fragment in c]
        return Batch(records=[{"code": c} for c in codes if c not in unknown], unknown=unknown)

    return fetch_quotes


#: a quote grade nobody has read yet (#464): what a Provider reports when the service has just started
UNREAD = QuoteGradeReading(read=None, failure=None)


@dataclass
class HarnessProvider:
    name: str
    fetch_quotes: QuoteFetcher
    answers: bool
    #: what the Provider last read of the account's quote grade (#464): unread, as a service that has
    #: just started; None for a Provider that reports none
    grade: QuoteGradeReading | None = UNREAD

    async def reachable(self) -> bool:
        return self.answers

    def quote_grade(self) -> QuoteGradeReading | None:
        return self.grade

    def close(self) -> None:
        """Nothing to hang up."""


@dataclass
class Harness:
    app: FastAPI
    db: sqlite3.Connection
    settings: Settings
    sweeper: FakeSweeper
    folder: Path
    #: what the door's writes speak through, which keeps what a failing `send` did not take (#576)
    outbox: Outbox
    #: what the clock returns. Set it to state the time rather than wait for it.
    clock: dict[str, datetime] = field(default_factory=lambda: {"now": NOW})
    #: every Telegram message the MCP door's writes delivered (ADR 0028), in order: none while Telegram is
    #: not configured, which it is not unless a test sets its two settings
    sent: list[str] = field(default_factory=list)

    @property
    def now(self) -> datetime:
        return self.clock["now"]

    @now.setter
    def now(self, value: datetime) -> None:
        self.clock["now"] = value

    async def call(
        self,
        path: str,
        *,
        method: str = "GET",
        anonymous: bool = False,
        headers: dict[str, str] | None = None,
        content: str | None = None,
    ) -> httpx2.Response:
        """A request against the app, with the bearer token unless `anonymous` is passed."""
        sent = {**({} if anonymous else {"Authorization": f"Bearer {TOKEN}"}), **(headers or {})}
        async with httpx2.AsyncClient(transport=httpx2.ASGITransport(app=self.app), base_url="http://test") as c:
            return await c.request(method, path, headers=sent, content=content)

    def close(self) -> None:
        self.outbox.stop()
        # a test may have closed it on purpose, to see what /health says when the database is gone
        self.db.close()
        shutil.rmtree(self.folder, ignore_errors=True)


def harness(
    *,
    settings: dict[str, Any] | None = None,
    opend: bool = False,
    provider_name: str = "moomoo",
    fetch_quotes: FakeProvider | None = None,
    reference_sources: dict[str, QuoteFetcher] | None = None,
    send: NotifySender | None = None,
    quote_grade: QuoteGradeReading | None = UNREAD,
    account: AccountSource | None = None,
) -> Harness:
    folder = Path(tempfile.mkdtemp(prefix="optionality-http-"))
    db = create_database(folder / "test.db")
    s = settings_for(
        **{
            "api_token": TOKEN,
            # the owner's own zone, so that a UTC-only test cannot pass by coincidence
            "display_tz": "Asia/Singapore",
            # the dashboard refresh floor; low so tests can pick any interval
            "monitor_interval_seconds": 5,
            **(settings or {}),
        }
    )
    sweeper = FakeSweeper()
    provider = HarnessProvider(
        name=provider_name,
        fetch_quotes=fake_fetcher(fetch_quotes) if fetch_quotes else echo_fetcher,
        answers=opend,
        grade=quote_grade,
    )
    clock = {"now": NOW}
    deps = Deps(
        settings=s,
        db=db,
        now=lambda: clock["now"],
        sweeper=sweeper,
        provider=provider,
        # what the vendor door assembles in the service: every reachable vendor by name, the Provider
        # among them under its own
        sources={provider.name: provider.fetch_quotes, **(reference_sources or {})},
        # IB Gateway's account, held while asked (#477); None, IB Gateway is not configured
        account=account,
    )
    # with the MCP door mounted as `__main__` mounts it (ADR 0026), so the app a test drives is the whole
    # of what the server serves
    sent: list[str] = []
    outbox = Outbox(OutboxDeps(settings=s, send=send if send is not None else sent.append, now=deps.now))
    app = create_app(
        deps,
        Surfaces(
            mcp=lambda read, write: mcp_server(
                McpOptions(
                    read=read,
                    write=write,
                    notify=outbox.deliver,
                    now=deps.now,
                    display_tz=s.display_tz,
                    writes=s.mcp_writes,
                    writes_positions=s.mcp_writes_positions,
                    writes_per_10_min=s.mcp_writes_per_10_min,
                )
            )
        ),
    )
    return Harness(app=app, db=db, settings=s, sweeper=sweeper, folder=folder, clock=clock, sent=sent, outbox=outbox)


#: the mid each leg of the position tests' condor is priced at, by the end of its code
_MIDS = {"C8050": 5.0, "C8075": 2.0, "P7100": 3.0, "P7075": 1.5}


async def priced_fetcher(codes: list[str]) -> Batch:
    """The fetcher the position tests want: every leg priced, so cost to close and P&L are real."""

    def record(code: str) -> Quote:
        hit = next((mid for suffix, mid in _MIDS.items() if code.endswith(f"{suffix}000")), None)
        return {
            "code": code,
            "mid_price": hit if hit is not None else 1.0,
            "option_delta": 0.2,
            "option_contract_size": 100.0,
        }

    return priced([record(c) for c in codes])


def json_body(payload: Any) -> dict[str, Any]:
    """POST JSON, the shape nearly every write test needs: `h.call(path, **json_body({...}))`."""
    return {
        "method": "POST",
        "content": json.dumps(payload, separators=(",", ":"), ensure_ascii=False),
        "headers": {"Content-Type": "application/json"},
    }


def link_before_the_transaction(monkeypatch: Any, link: Callable[[], object]) -> list[int]:
    """Run `link` just before the next transaction begins, once: a change made after a door has found its
    row and before it writes (#553). Answers the list it counts itself in, `[1]` once it has run.

    The TypeScript's tests spy on `db.exec` for the BEGIN; a `sqlite3.Connection` takes no spy, so this
    replaces `atomic` in every module of the service that has it, wherever the delete lives."""
    taken: list[int] = []

    async def late(db: sqlite3.Connection, fn: Callable[[], Any]) -> Any:
        if not taken:
            taken.append(1)
            link()
        return await atomic(db, fn)

    for name, module in list(sys.modules.items()):
        if name.startswith("optionality_backend.") and getattr(module, "atomic", None) is atomic:
            monkeypatch.setattr(module, "atomic", late)
    return taken
