"""The process: `python -m optionality_backend --env-file=.env`, which is what launchd runs when the
Python is the live backend (`tools/use-backend.mjs`). Port of backend/src/main.ts.

The whole service: the routes, the alarm engine and its sweep loop, and the bot. It runs from the
working tree, as the TypeScript does: uv installs the workspace editable, so what is checked out is
what runs (ADR 0021).

**The bot is NOT started unless OPTIONALITY_BOT=1** — and Telegram has both a token and a chat. The
token allows one getUpdates consumer (CLAUDE.md), and only the launchd plist sets the flag, so `make
serve` and every other local run cannot become a second consumer and take a random half of the owner's
commands. It is BUILT either way, as `main.ts` builds it, and stopped first on the way out.

**The order is the lock's** (`entrypoints/http/listen.py` says why each step is where it is): `.env`,
the port, settings, the database and its migrations, the vendors, the sweep built, the app attached,
the bot built, the sweep started, the bot started, the startup line.

**Every way out of this process says so on the way**, in the log and with the time: `log.py`, which is
imported first so that nothing is written, or raised, before it.

**Where the Python differs, and why.**

- **`.env` is read here**, from `--env-file=<path>`, with `env.load_env_file`: Node reads it for
  `main.ts` before `main.ts` runs, and Python has no such flag. Read first, the environment winning
  over the file and a later file over an earlier one, as Node's; a missing file is refused as Node
  refuses it — `<path>: not found`, exit 9 — before the port is taken.
- **Leaving is `os._exit`, never the interpreter's own exit.** `process.exit` ends a Node process
  whatever is still running. Python's exit first JOINS every thread that is not a daemon, and a vendor
  that blocks runs on one (`vendors.Worker`): the moomoo SDK's connect retries a dead OpenD for ever,
  inside its constructor, so a process stopped during an OpenD outage would wait for OpenD, or for
  launchd's SIGKILL — with no exit line, which is the one thing this module promises. So every way out
  goes through `exit_now`, which says so, flushes, and leaves as `process.exit` does. Nothing is lost
  that Node keeps: the stop below closes what it opened first, and the database is SQLite in WAL mode,
  as safe under an abrupt exit as under Node's. Held by `tests/test_main.py`, against a dead OpenD.
- **The stop waits for the server, at most `CLOSE_SECONDS`.** `held.server.close()` is not awaited in
  the TypeScript, and `process.exit` cuts whatever request is in flight. Stopping uvicorn is a flag and
  the task that serves (`listen.py`), so it is awaited, which lets a request answered from the database
  finish; one still waiting on a vendor after that is cut, as Node cuts every one.
- **The signal handlers are installed first**, where `main.ts` installs them just before its first sweep.
  Until they are, a SIGTERM ends a Node process without a word and an asyncio one by cancelling it from
  inside: here it is noted, and the stop runs as soon as the sweep has been started, waiting for no answer
  to the bot's first calls (`_unless_stopping`): Telegram out of reach would hold it for over a minute,
  and that is when messages wait (#576). **An error nobody caught** is Node's `uncaughtException` and
  `unhandledRejection`; asyncio's one place for both is the loop's exception handler, which by default
  only logs and carries on, so `on_loop_error` makes it fatal. A task started
  and never awaited — `void sweeper.health.recordStall(age)`, `void bot.run()` — is `unawaited`, which
  routes its failure there rather than leaving it to the garbage collector to notice, and begins it at
  once, as JavaScript begins it: the long poll has asked for its first updates by the startup line.
- **The flag is read from the environment, the rest through Settings**, as `main.ts` reads them: `"1"`
  exactly, and a token and a chat that are not blank.
- **What `argparse` prints about a flag it does not know is one entry of the log**, as every other refusal
  to start is.
- **The outbox is stopped after the server**, where `main.ts` stops it before: the server's close is waited
  for here, and a write over MCP that lands meanwhile has a notice to send. Stopped, it says in the log what
  Telegram never took, and tries nothing more (#576).
"""

import argparse
import asyncio
import contextlib
import io
import logging
import os
import signal
from collections.abc import Coroutine, Sequence
from datetime import UTC, datetime
from typing import Any, NoReturn

from .log import exit_now, fatal  # first, so that nothing is written, or raised, before it

# isort: split
from optionality.js import number

from .db.migrate import migrate
from .db.open import open_database
from .engine import MonitorSweeper, Scheduler, SweeperDeps, SweepWatchdog, stale_after_seconds
from .entrypoints.bot.bot import BotDeps, TelegramBot
from .entrypoints.http import Deps, Surfaces, create_app, take_port
from .entrypoints.mcp import McpOptions, mcp_server
from .env import load_env_file, settings_from_env
from .notify import Outbox, OutboxDeps
from .sweep_interval import sweep_interval
from .telegram import telegram_api, telegram_sender
from .vendors import open_vendors

log = logging.getLogger("optionality_backend.__main__")

#: How long a stop waits for requests already in flight (see "Where the Python differs").
CLOSE_SECONDS = 5
#: `node --env-file` exits with this when the file is not there
ENV_FILE_MISSING = 9


def on_loop_error(loop: asyncio.AbstractEventLoop, context: dict[str, Any]) -> None:
    """The loop's exception handler: whatever reaches it is an error nobody caught, and fatal. A task's
    is Node's `unhandledRejection`; a callback's, a timer's included, is its `uncaughtException`."""
    event = "unhandledRejection" if "task" in context or "future" in context else "uncaughtException"
    err = context.get("exception")
    fatal(event, err if err is not None else context.get("message"), err)


#: every `unawaited` task not yet settled: the loop holds a task only weakly
_unawaited: set[asyncio.Task[Any]] = set()


def unawaited(work: Coroutine[Any, Any, Any]) -> None:
    """`void promise`: begun at once, as JavaScript begins it, held until it settles, and a failure it
    ends with handed to the loop's exception handler — Node's `unhandledRejection`, which is fatal."""
    loop = asyncio.get_running_loop()

    def settled(task: asyncio.Task[Any]) -> None:
        _unawaited.discard(task)
        if not task.cancelled() and (err := task.exception()) is not None:
            loop.call_exception_handler({"message": "an unawaited task failed", "exception": err, "task": task})

    task = asyncio.Task(work, loop=loop, eager_start=True)
    if task.done():
        settled(task)
    else:
        _unawaited.add(task)
        task.add_done_callback(settled)


async def _unless_stopping(stopping: asyncio.Event, work: Coroutine[Any, Any, None]) -> bool:
    """Wait for `work`, or until a stop is asked for, which abandons it: whether it finished with no stop
    asked for. An error it ends with is raised here, as awaiting it would."""
    task = asyncio.create_task(work)
    stop = asyncio.create_task(stopping.wait())
    await asyncio.wait({task, stop}, return_when=asyncio.FIRST_COMPLETED)
    stop.cancel()
    if task.done():
        task.result()
    else:
        task.cancel()
    return not stopping.is_set()


def _port(raw: str) -> int:
    """`Number(process.env.PORT ?? 31417)`, refused here where Node's `listen` refuses it."""
    n = number(raw)
    if not (n.is_integer() and 0 <= n < 65536):
        raise RuntimeError(f"PORT is not a port: {raw}")
    return int(n)


async def _run() -> NoReturn:
    loop = asyncio.get_running_loop()
    loop.set_exception_handler(on_loop_error)

    # launchd sends SIGTERM on `kickstart -k`, which is how every deploy restarts this. Stopping in
    # order matters: the scheduler must not arm another sweep while the database is closing.
    stopping = asyncio.Event()

    def on_signal(sig: signal.Signals) -> None:
        if stopping.is_set():
            return
        stopping.set()
        log.info("%s: stopping", sig.name)

    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, on_signal, sig)

    # The port, before anything else: it is the lock between the two backends (ADR 0021). Either may
    # be the live one and they share the database, the bot token and the gateway client id, so a second
    # process must stop having touched none of them. Until the app is attached below, requests are
    # answered 503 rather than refused (`listen.py`). `PORT` is read here rather than through Settings
    # so that not even a settings error can come first.
    raw_port = os.environ.get("PORT", "31417")
    try:
        held = await take_port(_port(raw_port))
    except RuntimeError as err:
        log.error("%s: stopping before the database, the vendors or Telegram are touched", err)
        exit_now(1)

    settings = settings_from_env()
    db = open_database(settings.db_path)

    # Before anything serves. The schema and the code that reads it travel together in the working tree
    # (ADR 0009), so they must not be able to get out of step — and a failure here is fatal on purpose:
    # a service that starts on a schema it does not match is worse than one that does not start.
    # launchd's KeepAlive will keep trying, and the log will say which migration.
    applied = migrate(db)
    if applied:
        log.info("applied %d migration(s): %s", len(applied), ", ".join(applied))

    # The one way a message leaves for the owner's phone, for the sweep and the MCP door alike: one, so that
    # what waits for Telegram to come back goes out in the order it was said (#576).
    outbox = Outbox(
        OutboxDeps(
            settings=settings,
            send=telegram_sender(settings.telegram_bot_token, settings.telegram_chat_id),
            now=lambda: datetime.now(UTC),
        )
    )

    # Every vendor this build can reach, opened once (ADR 0019): the Provider the alarms read from, and
    # every vendor a Reference may name — the Provider among them, under its own name, so its Reference
    # rows come from the same client. An unknown or unconfigured Provider is fatal here; a Reference
    # vendor that is simply not configured is absent, and a row naming it says so.
    #
    # Everything below takes the port rather than this: only `/health` and the shutdown need the
    # Provider itself.
    vendors = open_vendors(settings)
    provider = vendors.provider

    # The sweep's interval as the page set it, or `.env`'s (#442, ADR 0025), for the line below. Read
    # again at every tick; a stored value that is not a preset got in by hand, and the sweeper says so in
    # the log when it first sees it — here at boot, or whenever it appears — never a crash, since the knob
    # is the owner's to fix from the page.
    interval = sweep_interval(db, settings)

    scheduler = Scheduler()
    sweeper = MonitorSweeper(SweeperDeps(db=db, settings=settings, fetch_quotes=provider.fetch_quotes, outbox=outbox))

    deps = Deps(
        settings=settings,
        db=db,
        now=lambda: datetime.now(UTC),
        # the engine's health account, which is exactly what `SweeperPort` asks for (health.py): the
        # routes get the account and not the engine, so no route can start a sweep
        sweeper=sweeper.health,
        provider=provider,
        sources=vendors.sources,
        account=vendors.account,
    )

    # 127.0.0.1 (take_port's default): reachable only via the tailscale serve proxy and localhost,
    # never the LAN. Requests stop being answered 503 from here.
    # `/mcp` beside the routes (ADR 0026): the MCP door, handed a GET of the app's own, a write it holds to
    # four routes and makes none of unless MCP_WRITES is on (ADR 0028) — none to the book unless
    # MCP_WRITES_POSITIONS is on beside it (ADR 0029) — and the owner's Telegram
    held.serve(
        create_app(
            deps,
            Surfaces(
                mcp=lambda read, write: mcp_server(
                    McpOptions(
                        read=read,
                        write=write,
                        notify=outbox.deliver,
                        now=deps.now,
                        display_tz=settings.display_tz,
                        writes=settings.mcp_writes,
                        writes_positions=settings.mcp_writes_positions,
                        writes_per_10_min=settings.mcp_writes_per_10_min,
                    )
                )
            ),
        )
    )

    bot = TelegramBot(
        BotDeps(
            db=db,
            settings=settings,
            api=telegram_api(settings.telegram_bot_token),
            fetch_quotes=provider.fetch_quotes,
            sweeper=sweeper.health,
        )
    )

    # Sweep at once as well as on the interval. Without that every restart left the alarm engine quiet
    # for a whole MONITOR_INTERVAL_SECONDS — and restarts happen after every merge.
    # the interval is ASKED at every tick, so a choice made on the page is in force at the next sweep
    scheduler.start_sweep(
        sweeper.every_seconds,
        sweeper.sweep,
        SweepWatchdog(
            # the same age at which the engine calls itself stalled, so the two agree: /health says it,
            # and the next tick does something about it rather than coalescing behind a sweep that is
            # not coming back. The vendor's request deadline should mean this never fires; it fired on
            # 2026-10-16 because nothing bounded the ask.
            stall_after_seconds=lambda: stale_after_seconds(settings, sweeper.every_seconds()),
            on_stall=lambda age: unawaited(sweeper.health.record_stall(age)),
        ),
    )

    # one getUpdates consumer per token: only the plist sets the flag
    bot_wanted = os.environ.get("OPTIONALITY_BOT") == "1" and bool(
        settings.telegram_bot_token and settings.telegram_chat_id
    )
    if bot_wanted and await _unless_stopping(stopping, bot.start()):
        unawaited(bot.run())

    if not stopping.is_set():
        log.info(
            "optionality backend on 127.0.0.1:%d — reading %s, sweeping every %ss (%s), references from %s, bot %s",
            held.port,
            provider.name,
            interval.seconds,
            "set from the page" if interval.source == "settings" else "MONITOR_INTERVAL_SECONDS",
            # every vendor that opened, so the log says which Reference sources this build actually has
            ", ".join(sorted(vendors.sources)),
            "polling" if bot_wanted else "not started (set OPTIONALITY_BOT=1)",
        )

    await stopping.wait()
    # in `main.ts`'s order, the outbox apart: the bot, the scheduler, the server, the vendors, the database
    bot.stop()
    scheduler.stop_sweep()
    try:
        async with asyncio.timeout(CLOSE_SECONDS):
            await held.close()
    except TimeoutError:
        log.warning("the server had requests in flight after %ds: they are cut", CLOSE_SECONDS)
    outbox.stop()  # says what was still waiting, and tries nothing more
    # one loop over everything that opened, the Provider included: a vendor cannot be forgotten here by
    # growing a connection later
    vendors.close()
    db.close()
    exit_now(0)


async def _serve() -> NoReturn:
    try:
        await _run()
    except BaseException as err:  # noqa: BLE001 — every way out says so; this is an error nobody caught
        fatal("uncaughtException", err, err)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m optionality_backend", description="The optionality service.")
    parser.add_argument(
        "--env-file",
        action="append",
        default=[],
        metavar="PATH",
        help="read variables from this file, as node --env-file does; the environment wins over it",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> NoReturn:
    said = io.StringIO()
    try:
        with contextlib.redirect_stderr(said):
            args = _parser().parse_args(argv)
    except SystemExit as refused:
        if said.getvalue():  # argparse's words, usage and all: nothing where it was asked for `--help`
            log.error("%s", said.getvalue())
        exit_now(refused.code if isinstance(refused.code, int) else 2)
    try:
        # `.env` before anything, as Node reads it before `main.ts` runs: the last file wins over the
        # ones before it, and the environment over every file
        for path in reversed(args.env_file):
            try:
                load_env_file(path)
            except FileNotFoundError:
                log.error("%s: not found", path)
                exit_now(ENV_FILE_MISSING)
        asyncio.run(_serve())
    except BaseException as err:  # noqa: BLE001 — every way out says so; this is an error nobody caught
        fatal("uncaughtException", err, err)
    exit_now(1)  # not reached: `_serve` always leaves through `exit_now`


if __name__ == "__main__":
    main()
