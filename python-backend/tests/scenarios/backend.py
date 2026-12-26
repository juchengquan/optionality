"""THE SEAM: where the runner meets the Python backend (ADR 0021, phase 2; filled from phase 3).

The TypeScript replayer builds its service on a world in three places in `doors.ts`: the sweeper
in `open`, the HTTP app in `runHttp` (`createApp(deps).request`) and the bot in `runBot`. The
Python runner asks for all three at once, through `build`: the backend constructed on an open
world, with only the vendors, Telegram, the clock and the id minter faked — the real routes, the
real bot, the real engine.

**What is built** (phase 4): all three doors. `build` reads Settings from the world's `.env` lines
with the backend's own `env.settings_from_env`, as `world.ts` does, and builds a `MonitorSweeper` on
`world.db` with the world's clock, its Provider and its Telegram, as `doors.ts`'s `open` does; then
`create_app` on the same database with the world's id minter and sources, and the sweeper's own
health account as the `SweeperPort` — as `runHttp` hands the app `sweeper.health`, so a `/health`
after the earlier sweeps reads what they did; and a `TelegramBot` on the same, as `runBot` builds
one, answering through the world's Telegram API.

This file is the one outside `src/` that reaches the engine's door, declared in
`tests/test_seams.py` with its reason, as `doors.ts` is in `check-seams`: a sweep scenario is one tick
of the REAL engine on a stated world, so the file that builds it must build a `MonitorSweeper` as
`__main__` does. It gets the door's exports and nothing more — `SweepHealth` stays withheld.

**An unported door RAISES; it never does nothing.** Two scenarios expect nothing at all to happen —
`bot/a-message-from-any-other-chat-gets-no-reply.json` and
`sweep/an-empty-book-is-swept-without-asking-the-provider-anything.json` — and a backend whose
methods are empty passes both. Measured, by plugging one in here: the backlog's rule then failed
them with "take it off the backlog", which is the rule working and the stub lying. Every door is
built now, and `NotPorted` stays for the next one a backend grows.

**One loop, the caller's thread.** The service runs on ONE asyncio loop (ADR 0021, Decision 6), and
its database connection refuses any thread but the one that opened it — `world.db`, opened in the
runner's. So a `Service` owns an `asyncio.Runner` for its whole life, in the caller's thread, and
every door runs on it: a request goes through `httpx2.ASGITransport` there, a sweep is the engine's
coroutine run there, and so is the bot's update handler. FastAPI's `TestClient` cannot be used: it runs the
app on a loop in a thread of its own, where the first query fails with sqlite3's "objects created in
a thread can only be used in that same thread" (measured). The runner itself stays synchronous, so
it never grows an event loop of its own to keep in step with the backend's; `close` ends the loop,
and `doors.opened` calls it.
"""

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol

import httpx2
from optionality.quote import Batch
from optionality.quotes import QuoteFetcher as LibraryFetcher

from optionality_backend.engine import MonitorSweeper, SweeperDeps
from optionality_backend.entrypoints.bot.bot import BotDeps, TelegramApi, TelegramBot
from optionality_backend.entrypoints.http import Deps, Surfaces, create_app
from optionality_backend.entrypoints.mcp import McpOptions, mcp_server
from optionality_backend.env import settings_from_env
from optionality_backend.notify import Outbox, OutboxDeps
from optionality_backend.ports import QuoteFetcher, QuoteGradeReading

from .world import OpenWorld


class NotPorted(Exception):
    """A door, or a part of the service behind one, that the Python backend does not have yet."""


@dataclass(frozen=True)
class Response:
    """What the HTTP door answered: its status, its Content-Type ("" when it sent none) and its body
    as text. The runner parses it, as `runHttp` does, so every backend is read the same way."""

    status: int
    content_type: str
    text: str


class Service(Protocol):
    """The Python backend, built on an open world."""

    def sweep(self) -> None:
        """One tick of the sweep at `world.clock.now`, its Provider failing while `world.outage`
        says so, delivering through `world.send`."""

    def request(self, method: str, path: str, headers: dict[str, str], body: str | None) -> Response:
        """One request through the HTTP door. `body` is JSON text, and `headers` already carries
        `Content-Type: application/json` when there is one; None is no body at all."""

    def handle_update(self, update: dict[str, Any]) -> None:
        """One Telegram update through the bot's update handler — not the long poll — answering
        through `world.api`."""

    def close(self) -> None:
        """Let go of whatever the backend holds — its loop — before the world is removed."""


def _awaited(fetch: LibraryFetcher) -> QuoteFetcher:
    """A world's vendor, which answers at once, as the awaitable port the backend calls."""

    async def fetch_quotes(codes: list[str]) -> Batch:
        return fetch(codes)

    return fetch_quotes


def _telegram(api: Callable[[str, dict[str, Any]], Any]) -> TelegramApi:
    """A world's Telegram API, which answers at once, as the awaitable one the bot calls."""

    async def call(method: str, params: dict[str, str]) -> Any:
        return api(method, params)

    return call


@dataclass(frozen=True)
class _Provider:
    """The world's Provider as the backend's `ProviderClient`."""

    name: str
    fetch_quotes: QuoteFetcher
    #: the world's own probe, asked each time: `/health` reads it only before any batch has been
    answers: Callable[[], bool]
    #: what the world says the Provider last read of the account's quote grade (#464)
    grade: QuoteGradeReading | None

    async def reachable(self) -> bool:
        return bool(self.answers())

    def quote_grade(self) -> QuoteGradeReading | None:
        return self.grade

    def close(self) -> None:
        """Nothing to hang up."""


class _Backend:
    def __init__(self, world: OpenWorld) -> None:
        self._loop = asyncio.Runner()
        fetchers = {name: _awaited(fetch) for name, fetch in world.sources.items()}
        provider = _Provider(
            name=world.provider.name,
            # the SAME fetcher the sources hold under its name, as `openVendors` opens a vendor once
            fetch_quotes=fetchers[world.provider.name],
            answers=world.provider.reachable,
            grade=world.provider.quote_grade,
        )
        settings = settings_from_env(world.env)
        self._outbox = Outbox(OutboxDeps(settings=settings, send=world.send, now=lambda: world.clock.now))
        self._sweeper = MonitorSweeper(
            SweeperDeps(
                db=world.db,
                settings=settings,
                fetch_quotes=provider.fetch_quotes,
                outbox=self._outbox,
                now=lambda: world.clock.now,
            )
        )
        deps = Deps(
            settings=settings,
            db=world.db,
            now=lambda: world.clock.now,
            new_id=world.new_id,
            sweeper=self._sweeper.health,
            provider=provider,
            sources=fetchers,
            account=world.account,
        )
        # the MCP door mounted as `__main__` mounts it (ADR 0026), so `/mcp` is a request like any other
        app = create_app(
            deps,
            Surfaces(
                mcp=lambda read, write: mcp_server(
                    McpOptions(
                        read=read,
                        write=write,
                        notify=self._outbox.deliver,
                        now=deps.now,
                        display_tz=settings.display_tz,
                        writes=settings.mcp_writes,
                        writes_positions=settings.mcp_writes_positions,
                        writes_per_10_min=settings.mcp_writes_per_10_min,
                    )
                )
            ),
        )
        self._client = httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), base_url="http://scenario")
        # as `runBot` builds it: the Provider, the sweeper's own health, the world's clock and ids
        self._bot = TelegramBot(
            BotDeps(
                db=world.db,
                settings=settings,
                api=_telegram(world.api),
                fetch_quotes=provider.fetch_quotes,
                sweeper=self._sweeper.health,
                now=lambda: world.clock.now,
                new_id=world.new_id,
            )
        )

    def sweep(self) -> None:
        self._loop.run(self._sweeper.sweep())

    def handle_update(self, update: dict[str, Any]) -> None:
        self._loop.run(self._bot.handle_update(update))

    def request(self, method: str, path: str, headers: dict[str, str], body: str | None) -> Response:
        answer = self._loop.run(self._client.request(method, path, headers=headers, content=body))
        return Response(answer.status_code, answer.headers.get("content-type", ""), answer.text)

    def close(self) -> None:
        self._outbox.stop()
        try:
            self._loop.run(self._client.aclose())
        finally:
            self._loop.close()


def build(world: OpenWorld) -> Service:
    """The Python backend on `world` (see the module's doc for what it has so far)."""
    return _Backend(world)
