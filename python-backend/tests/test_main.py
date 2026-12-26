"""The process, booted. Port of backend/src/main.test.ts, test for test; what only the Python can get
wrong is after it.

Booting it is the only honest check of the one module that IS the service, so that is what this does:
spawn `python -m optionality_backend` with a setting it must refuse, and read what it says. That proves
three things at once — the module and everything it imports load, a fatal misconfiguration is fatal
rather than a service running on a default, and the message names what to fix. CLAUDE.md calls a boot
failure "fatal on purpose": launchd keeps trying, so the log is the only thing that tells the owner why.

Each refusal must die BEFORE anything is served. The order in `__main__` is the port (it is the lock
between two backends, ADR 0021), then settings, then the database, then the vendors, and only then is
the app attached — so a taken port touches nothing, a refused setting never opens a file, and a refused
Provider opens only the throwaway database named here. The environment is built from nothing rather
than inherited: no bot flag and no Telegram token, so a boot cannot become a second `getUpdates`
consumer or send the owner a message (CLAUDE.md), and `PORT=0` by default, so the port each case takes
first is never the live one.

**The bot** has no boot test in the TypeScript — `main.test.ts` never starts it, because the only
Telegram its process can reach is the real one. `TestTheBot` boots it against a fake Telegram on
127.0.0.1 instead, with a fake token, through a script that points `telegram.API` there before `main`
runs: what it holds is `main.ts`'s condition — the flag AND both of Telegram's settings, or no bot and
not one call to Telegram — and that a started bot publishes its menu, drains the backlog and answers.

**What only the Python can get wrong** is a process that will not stop. Node's `process.exit` ends the
process whatever is still running; Python's exit joins every thread that is not a daemon, and a vendor
that blocks — the moomoo SDK, whose connect retries a dead OpenD for ever inside its constructor —
runs on one (`vendors.Worker`). `TestStopping` boots the service against an OpenD that is not there and
stops it mid-retry. That case is the one in this suite that runs the real SDK: against TEST-NET-1 (RFC
5737), which nothing answers, so nothing is reached, with a HOME of its own for the SDK's log files.
"""

import http.server
import json
import os
import re
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from collections.abc import Iterator, Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sweep import insert_combo, insert_monitor

from optionality_backend.db.open import create_database, open_database

#: the time every entry of the log starts with (#576), in `environment`'s zone
TIME = r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\+08:00"

#: what the service says once it is up, as `main.ts` says it
STARTED = re.compile(
    rf"^{TIME} "
    r"optionality backend on 127\.0\.0\.1:(?P<port>\d+) — reading (?P<provider>\S+), "
    r"sweeping every (?P<every>\d+)s \((?P<sweep_source>[^)]+)\), "
    r"references from (?P<sources>[^,]+(?:, [^,]+)*), bot (?P<bot>.+)$"
)
#: the last thing it says, on every way out
EXITING = re.compile(rf"^{TIME} " + r"process exiting with code (?P<code>-?\d+) \(pid (?P<pid>\d+)\)$")


@pytest.fixture
def occupy() -> Iterator:
    """A port some other process already holds, as a second backend would find it."""
    held: list[socket.socket] = []

    def take() -> int:
        other = socket.socket()
        other.bind(("127.0.0.1", 0))
        other.listen()
        held.append(other)
        return other.getsockname()[1]

    yield take
    for s in held:
        s.close()


def environment(env: dict[str, str | None]) -> dict[str, str]:
    """Built from nothing, as the TypeScript's is: no bot flag, no Telegram token, port 0. A variable
    given as None is left out altogether."""
    base = {"PATH": os.environ.get("PATH", ""), "PORT": "0", "TZ": "UTC", "DISPLAY_TZ": "Asia/Singapore"}
    return {k: v for k, v in {**base, **env}.items() if v is not None}


def assert_every_entry_is_timed(said: str) -> None:
    """All but a traceback's own lines, which belong to the entry above them, begin with the time."""
    rest_of_an_entry = re.compile(
        r"^( |$|Traceback |The above exception|During handling|\w+(\.\w+)*(Error|Exception)\b)"
    )
    for line in said.splitlines():
        assert re.match(f"{TIME} ", line) or rest_of_an_entry.match(line), f"no time on {line!r} in:\n{said}"


def boot(env: dict[str, str | None], *args: str, cwd: Path) -> subprocess.CompletedProcess[str]:
    """Boot it, and give back what it said and how it died. It must exit on its own: killing it would
    make a hung boot look like a refusal, so a boot that does not end fails here instead."""
    try:
        return subprocess.run(
            [sys.executable, "-m", "optionality_backend", *args],
            check=False,
            env=environment(env),
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=20,
        )
    except subprocess.TimeoutExpired as e:
        pytest.fail(f"it did not exit on its own; it said:\n{e.stdout}\n{e.stderr}")


class TestBootingTheService:
    def test_refuses_a_knob_it_cannot_read_and_says_which_one(self, tmp_path):
        # the failure this is really for: a renamed or mistyped variable silently reverting a setting
        # the owner has made (env.py). It dies before the database is opened.
        died = boot({"MONITOR_INTERVAL_SECONDS": "every minute"}, cwd=tmp_path)
        assert died.returncode != 0, "a service that cannot read its settings must not start"
        assert "MONITOR_INTERVAL_SECONDS" in died.stderr

    def test_takes_the_port_before_it_touches_anything_and_stops_if_another_backend_holds_it(self, occupy, tmp_path):
        # the port is the lock between the two backends (ADR 0021): a second process must die having
        # opened nothing. The database is the witness, because `open_database` creates a missing file:
        # if this boot got as far as the database, the file below would exist afterwards.
        port = occupy()
        db = tmp_path / "never-opened.db"
        died = boot({"PORT": str(port), "OPTIONALITY_DB_PATH": str(db), "MOOMOO_WS_PORT": "1"}, cwd=tmp_path)
        assert died.returncode != 0
        assert re.search(rf"port {port} on 127\.0\.0\.1 is taken", died.stderr), died.stderr
        assert not db.exists(), "a refused boot must not have opened the database"

    def test_refuses_a_provider_no_vendor_carries_naming_the_ones_that_exist(self, tmp_path):
        # past the settings and the migrations, into `open_vendors` — so this also proves the database
        # and vendor layers load. The file is STAMPED rather than left empty, because that is what a
        # real one is: `open_database` opens an existing database and `__main__` migrates it, so an
        # empty file fails on migration 0001 with `no such table: positions` instead of reaching the
        # Provider. (Loud and fatal, as CLAUDE.md intends — but it is not what this case is about.)
        db = tmp_path / "optionality-ts.db"
        create_database(db).close()
        died = boot({"OPTIONALITY_PROVIDER": "nope", "OPTIONALITY_DB_PATH": str(db)}, cwd=tmp_path)
        assert died.returncode != 0
        assert "unknown provider 'nope'" in died.stderr
        assert "moomoo" in died.stderr, "the message must offer the names that do exist"


class TestTheEnvFile:
    """`--env-file=.env`, which Node reads for `main.ts` before it runs and `__main__` must read before
    anything else (`entrypoints/http/listen.py`). How the file is PARSED is `tests/test_env.py`'s."""

    def test_reads_the_file_before_it_takes_the_port(self, occupy, tmp_path):
        # the plist names the port in the environment, but a `.env` may too, and either way it is the
        # port that is taken — so the file must be read before the lock, not after it. With no PORT in
        # the environment, which would win over the file.
        port = occupy()
        (tmp_path / ".env").write_text(f"PORT={port}\n")
        died = boot({"PORT": None}, "--env-file=.env", cwd=tmp_path)
        assert died.returncode != 0
        assert f"port {port} on 127.0.0.1 is taken" in died.stderr

    def test_lets_the_environment_win_over_the_file(self, tmp_path):
        # as Node does: the plist's variables beat the file's, and `make serve`'s blanks beat its token
        (tmp_path / ".env").write_text("MONITOR_INTERVAL_SECONDS=every minute\nOPTIONALITY_PROVIDER=nope\n")
        db = tmp_path / "optionality-ts.db"
        create_database(db).close()
        died = boot({"MONITOR_INTERVAL_SECONDS": "60", "OPTIONALITY_DB_PATH": str(db)}, "--env-file=.env", cwd=tmp_path)
        assert died.returncode != 0
        assert "MONITOR_INTERVAL_SECONDS" not in died.stderr
        assert "unknown provider 'nope'" in died.stderr, "the rest of the file was read"

    def test_refuses_to_start_without_the_file_as_node_does(self, tmp_path):
        # `node --env-file=.env` says `node: .env: not found` and exits 9 without running a line: a
        # service started on the defaults would sweep and alarm with Telegram blank
        db = tmp_path / "never-opened.db"
        died = boot({"OPTIONALITY_DB_PATH": str(db)}, "--env-file=.env", cwd=tmp_path)
        assert died.returncode == 9
        assert ".env: not found" in died.stderr
        assert not db.exists()


class TestDatabase:
    def test_refuses_a_database_its_migrations_cannot_be_applied_to_and_says_which(self, tmp_path):
        # "fatal on purpose" (CLAUDE.md): a service that starts on a schema it does not match is worse
        # than one that does not start, and the log is what says which migration. An EMPTY file is the
        # case `main.test.ts` steps around above; here it is the point.
        db = tmp_path / "optionality-ts.db"
        db.touch()
        died = boot({"OPTIONALITY_DB_PATH": str(db)}, cwd=tmp_path)
        assert died.returncode != 0
        assert re.search(r"migration 0001\S* failed", died.stderr), died.stderr


class Running:
    """The service, booted and left running: what it has said so far on each stream, as it says it."""

    def __init__(self, env: dict[str, str], cwd: Path, command: Sequence[str] = ("-m", "optionality_backend")) -> None:
        self.process = subprocess.Popen(
            [sys.executable, *command],
            env=environment(env),
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.said: dict[str, list[str]] = {"stdout": [], "stderr": []}
        self._readers = [
            threading.Thread(target=self._read, args=(name, getattr(self.process, name)), daemon=True)
            for name in self.said
        ]
        for reader in self._readers:
            reader.start()

    def _read(self, name: str, stream) -> None:
        for line in stream:
            self.said[name].append(line.rstrip("\n"))

    def wait_for(self, name: str, pattern: re.Pattern[str] | str, timeout: float = 20) -> re.Match[str]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            for line in list(self.said[name]):
                if found := re.search(pattern, line):
                    return found
            if self.process.poll() is not None:
                break
            time.sleep(0.05)
        self.kill()
        pytest.fail(f"never said {pattern!r} on {name}; it said:\n{self.transcript()}")

    def stop(self, sig: signal.Signals, timeout: float = 10) -> int:
        """Signal it, and give back its exit code. It must stop on its own, within `timeout`."""
        self.process.send_signal(sig)
        try:
            code = self.process.wait(timeout)
        except subprocess.TimeoutExpired:
            self.kill()
            pytest.fail(f"still running {timeout}s after {sig.name}; it said:\n{self.transcript()}")
        for reader in self._readers:
            reader.join(5)
        return code

    def kill(self) -> None:
        if self.process.poll() is None:
            self.process.kill()
            self.process.wait()

    def transcript(self) -> str:
        return "\n".join(f"{name}: {line}" for name, lines in self.said.items() for line in lines)


@pytest.fixture
def running(tmp_path) -> Iterator:
    started: list[Running] = []

    def start(env: dict[str, str], command: Sequence[str] = ("-m", "optionality_backend")) -> Running:
        service = Running(env, tmp_path, command)
        started.append(service)
        return service

    yield start
    for service in started:
        service.kill()


class TestStopping:
    """Up, and down again: the startup line, the app attached, and every way out saying so. The
    TypeScript has no boot test that gets this far — one needs a database and a vendor that answers
    nothing — and the Python needs one more than it does (see the module docstring)."""

    @pytest.mark.parametrize("sig", [signal.SIGTERM, signal.SIGINT])
    def test_says_it_is_up_serves_and_stops_on_a_signal_exiting_0_and_saying_so(self, sig, running, tmp_path):
        # an empty watchlist, so the sweep at once has no codes to ask anybody for
        db = tmp_path / "optionality-ts.db"
        create_database(db).close()
        service = running({"OPTIONALITY_DB_PATH": str(db)})
        started = service.wait_for("stdout", STARTED)
        assert started["provider"] == "moomoo"
        assert started["every"] == "60"
        assert started["sweep_source"] == "MONITOR_INTERVAL_SECONDS", "nothing was chosen from the page"
        assert started["sources"] == "moomoo, yahoo", "IBKR_HOST is blank, so ibkr is absent"
        assert started["bot"] == "not started (set OPTIONALITY_BOT=1)"
        port = int(started["port"])
        assert port != 0, "the port actually bound, not the one asked for"
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=5) as answer:
            assert answer.status == 200, "the app is attached by the time it says it is up"

        assert service.stop(sig) == 0
        assert re.fullmatch(f"{TIME} {sig.name}: stopping", service.said["stdout"][-1]), service.transcript()
        assert EXITING.match(service.said["stderr"][-1]), service.transcript()
        assert EXITING.match(service.said["stderr"][-1])["code"] == "0"

    def test_a_vendor_thread_that_never_returns_cannot_keep_a_stopping_process_alive(self, running, tmp_path):
        # The moomoo SDK's connect retries a dead OpenD for ever, inside its constructor, on the vendor's
        # worker thread — which the interpreter's own exit would wait for, for ever, and launchd would
        # have to kill. The fetch gives up at its login deadline and the thread does not, so once the
        # sweep has said so, the thread is certainly still in there.
        db = tmp_path / "optionality-ts.db"
        conn = create_database(db)
        insert_monitor(conn, strike_date="2099-12-18")
        conn.close()
        home = tmp_path / "home"
        home.mkdir()
        service = running({"OPTIONALITY_DB_PATH": str(db), "OPEND_HOST": "192.0.2.1", "HOME": str(home)})
        service.wait_for("stdout", STARTED)
        service.wait_for("stderr", r"OpenD login timed out after 8000ms")

        assert service.stop(signal.SIGTERM, timeout=5) == 0
        assert EXITING.match(service.said["stderr"][-1])["code"] == "0"
        # the SDK's own console lines among them, which it writes through a logger of its own (log.py)
        for name in ("stdout", "stderr"):
            assert_every_entry_is_timed("\n".join(service.said[name]))


#: `python -m optionality_backend` with Telegram's API at the address given rather than at
#: api.telegram.org: `telegram.API` is read on every call, so replacing it before `main` runs is enough
WITH_TELEGRAM = """
import sys
from optionality_backend import telegram
telegram.API = sys.argv[1]
from optionality_backend.__main__ import main
main([])
"""


class FakeTelegram:
    """Telegram's bot API, on 127.0.0.1, and every call a booted service made to it.

    `getUpdates` answers what a real one would after a restart: one update already waiting when the
    backlog is drained, which must never be answered, and then `/health` from the owner. After that a
    poll waits a moment and finds nothing, as a long poll does, rather than spinning."""

    TOKEN = "t"
    CHAT = "42"

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, str]]] = []
        self.answered = threading.Event()
        #: refuse a message, and leave every call of the bot's hanging
        self.out_of_reach = False
        self.asked_for_the_menu = threading.Event()
        self._closing = threading.Event()
        fake = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode()
                params = {k: v[0] for k, v in urllib.parse.parse_qs(body, keep_blank_values=True).items()}
                method = self.path.rsplit("/", 1)[-1]
                fake.calls.append((method, params))
                if fake.out_of_reach:
                    if method == "setMyCommands":
                        fake.asked_for_the_menu.set()
                    if method != "sendMessage":
                        fake._closing.wait(60)
                    self.close_connection = True
                    return  # the connection dropped with no answer
                payload = json.dumps({"ok": True, "result": fake.result(method, params)}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *args: object) -> None:
                """Quiet: the calls are recorded above."""

        self._server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        self.api = f"http://127.0.0.1:{self._server.server_address[1]}/bot"

    def result(self, method: str, params: dict[str, str]) -> object:
        if method == "getUpdates" and params.get("offset") == "-1":
            return [{"update_id": 7, "message": {"chat": {"id": 42}, "text": "/unwatch everything"}}]
        if method == "getUpdates" and params.get("offset") == "8":
            return [{"update_id": 8, "message": {"chat": {"id": 42}, "text": "/health"}}]
        if method == "getUpdates":
            self._closing.wait(0.2)
            return []
        if method == "sendMessage":
            self.answered.set()
            return {}
        return True

    def methods(self) -> list[str]:
        return [method for method, _ in self.calls]

    def close(self) -> None:
        self._closing.set()
        self._server.shutdown()
        self._server.server_close()


@pytest.fixture
def telegram() -> Iterator[FakeTelegram]:
    fake = FakeTelegram()
    yield fake
    fake.close()


class TestTheSweepsIntervalAtBoot:
    """The sweep's interval at boot (#442). Port of main.test.ts's describe of the same name."""

    @staticmethod
    def database(tmp_path, seconds) -> Path:
        """An empty watchlist, so the sweep at once asks nobody for anything, and `sweep_interval` as given."""
        path = tmp_path / "optionality-ts.db"
        db = create_database(path)
        if seconds is not None:
            db.execute("insert into sweep_interval values (1, ?, '2026-11-17 10:00:00.000000')", (seconds,))
        db.close()
        return path

    def test_sweeps_at_the_interval_the_page_chose_and_says_where_it_came_from(self, running, tmp_path):
        db = self.database(tmp_path, 30)
        service = running({"OPTIONALITY_DB_PATH": str(db), "MONITOR_INTERVAL_SECONDS": "15"})
        started = service.wait_for("stdout", STARTED)
        assert started["every"] == "30"
        assert started["sweep_source"] == "set from the page"
        assert service.stop(signal.SIGTERM) == 0

    def test_refuses_a_stored_interval_that_is_not_a_preset_says_so_and_sweeps_at_env_s_rather_than_crashing(
        self, running, tmp_path
    ):
        db = self.database(tmp_path, 2)
        service = running({"OPTIONALITY_DB_PATH": str(db), "MONITOR_INTERVAL_SECONDS": "15"})
        started = service.wait_for("stdout", STARTED)
        assert started["every"] == "15"
        assert started["sweep_source"] == "MONITOR_INTERVAL_SECONDS"
        service.wait_for("stderr", r"sweep_interval in the database is 2, not one of the presets: sweeping every 15s")
        assert service.stop(signal.SIGTERM) == 0


class TestTheBot:
    """`main.ts`'s condition, which the TypeScript holds with no test: the bot is started only when
    OPTIONALITY_BOT=1 — which only the plist sets — AND Telegram has both a token and a chat, because
    the token allows ONE getUpdates consumer (CLAUDE.md)."""

    def test_starts_with_the_flag_and_telegram_configured_drains_the_backlog_and_answers_the_owner(
        self, running, telegram, tmp_path
    ):
        db = tmp_path / "optionality-ts.db"
        create_database(db).close()
        env = {"OPTIONALITY_BOT": "1", "TELEGRAM_BOT_TOKEN": telegram.TOKEN, "TELEGRAM_CHAT_ID": telegram.CHAT}
        service = running({"OPTIONALITY_DB_PATH": str(db), **env}, ("-c", WITH_TELEGRAM, telegram.api))
        started = service.wait_for("stdout", STARTED)
        assert started["bot"] == "polling"
        assert telegram.answered.wait(10), service.transcript()

        # the menu, the backlog drained, then the long poll from one past it: the waiting /unwatch is
        # never obeyed, and the owner's /health is answered once
        assert telegram.methods()[:4] == ["setMyCommands", "getUpdates", "getUpdates", "sendMessage"]
        assert [p for m, p in telegram.calls if m == "getUpdates"][:2] == [
            {"offset": "-1", "timeout": "0"},
            {"offset": "8", "timeout": "25"},
        ]
        replies = [p for m, p in telegram.calls if m == "sendMessage"]
        assert len(replies) == 1
        assert replies[0]["chat_id"] == "42"
        assert replies[0]["text"].startswith("Service is up.\nalarms: ")
        assert any(re.fullmatch(f"{TIME} telegram bot polling started", said) for said in service.said["stdout"])

        # mid-poll, as it always is: the stop does not wait for Telegram
        assert service.stop(signal.SIGTERM, timeout=5) == 0
        assert EXITING.match(service.said["stderr"][-1])["code"] == "0"

    @pytest.mark.parametrize(
        "env",
        [
            {"OPTIONALITY_BOT": "1"},
            {"OPTIONALITY_BOT": "1", "TELEGRAM_BOT_TOKEN": FakeTelegram.TOKEN},
            {"OPTIONALITY_BOT": "1", "TELEGRAM_CHAT_ID": FakeTelegram.CHAT},
            {"TELEGRAM_BOT_TOKEN": FakeTelegram.TOKEN, "TELEGRAM_CHAT_ID": FakeTelegram.CHAT},
            # "1" exactly, as `main.ts` compares it: a flag that is merely set is not the plist's
            {
                "OPTIONALITY_BOT": "true",
                "TELEGRAM_BOT_TOKEN": FakeTelegram.TOKEN,
                "TELEGRAM_CHAT_ID": FakeTelegram.CHAT,
            },
        ],
        ids=["no-telegram", "no-chat", "no-token", "no-flag", "flag-not-1"],
    )
    def test_starts_none_without_the_flag_and_both_of_telegram_s_settings_and_asks_telegram_nothing(
        self, env, running, telegram, tmp_path
    ):
        db = tmp_path / "optionality-ts.db"
        create_database(db).close()
        service = running({"OPTIONALITY_DB_PATH": str(db), **env}, ("-c", WITH_TELEGRAM, telegram.api))
        started = service.wait_for("stdout", STARTED)
        assert started["bot"] == "not started (set OPTIONALITY_BOT=1)"
        assert service.stop(signal.SIGTERM) == 0
        assert telegram.calls == [], "no menu, no drain, no poll: nothing that could take the owner's updates"


#: a script that installs `__main__`'s loop error handler and lets something go uncaught
UNCAUGHT = """
import asyncio, sys
from optionality_backend.__main__ import _unless_stopping, on_loop_error, unawaited

async def fails():
    await asyncio.sleep(0)
    raise RuntimeError("nobody caught this")

async def go():
    asyncio.get_running_loop().set_exception_handler(on_loop_error)
    if sys.argv[1] == "callback":
        asyncio.get_running_loop().call_soon(lambda: 1 / 0)
    elif sys.argv[1] == "start":
        await _unless_stopping(asyncio.Event(), fails())
    else:
        unawaited(fails())
    await asyncio.sleep(10)
    print("still running")

asyncio.run(go())
"""


class TestUncaughtErrors:
    """Node's `uncaughtException` and `unhandledRejection` handlers, which exit 1: a server that keeps
    serving after an error nobody caught is in a state nobody has reasoned about. asyncio's equivalent
    of both is the loop's exception handler, which by default only logs."""

    @pytest.mark.parametrize(
        ("kind", "event", "error"),
        [
            ("callback", "uncaughtException", "ZeroDivisionError"),
            ("start", "uncaughtException", "nobody caught this"),
            ("task", "unhandledRejection", "nobody caught this"),
        ],
    )
    def test_an_error_nobody_catches_is_fatal_and_says_so(self, kind, event, error, tmp_path):
        died = subprocess.run(
            [sys.executable, "-c", UNCAUGHT, kind],
            check=False,
            env=environment({}),
            cwd=tmp_path,
            capture_output=True,
            text=True,
            timeout=20,
        )
        assert died.returncode == 1
        assert "still running" not in died.stdout
        assert f"FATAL {event} — exiting:" in died.stderr
        assert error in died.stderr
        assert EXITING.match(died.stderr.splitlines()[-1]), died.stderr


#: a script that asks for a stop while the bot's start waits for its first answer, then lets that answer come
ABANDONED = """
import asyncio
from optionality_backend.__main__ import _unless_stopping

async def go():
    stopping, answer = asyncio.Event(), asyncio.Event()

    async def start():
        print("first call")
        stopping.set()
        await answer.wait()
        print("second call")

    print("started:", await _unless_stopping(stopping, start()))
    answer.set()
    await asyncio.sleep(0.05)

asyncio.run(go())
"""


class TestTheLogAndAStopWhileAMessageWaits:
    """The log of a process that ran, and the way out of one that owes the owner a message (#576). Port of
    main.test.ts's describe of the same name. Telegram is a port on 127.0.0.1 that nothing listens on, put in
    its place before `main` runs: the real one cannot be reached from here, whatever the code under test does."""

    #: port 1 is never listened on, so every connection is refused at once
    NOBODY = ("-c", WITH_TELEGRAM, "http://127.0.0.1:1/bot")

    def test_starts_with_the_time_where_the_port_is_taken_and_on_the_way_out(self, occupy, tmp_path):
        port = occupy()
        died = boot({"PORT": str(port)}, cwd=tmp_path)
        assert re.fullmatch(
            rf"{TIME} port {port} on 127\.0\.0\.1 is taken.*\n{TIME} process exiting with code 1 \(pid \d+\)\n",
            died.stderr,
        ), died.stderr

    def test_starts_with_the_time_where_a_setting_is_refused_once_for_the_whole_entry(self, tmp_path):
        died = boot({"MONITOR_INTERVAL_SECONDS": "every minute"}, cwd=tmp_path)
        assert re.match(rf"{TIME} FATAL \w+ — exiting: [^\0]*MONITOR_INTERVAL_SECONDS", died.stderr), died.stderr
        assert_every_entry_is_timed(died.stderr)

    @staticmethod
    def expired(tmp_path) -> dict[str, str]:
        """A watchlist with one rule already past its expiry, so that the sweep at boot has something to say,
        and Telegram's two settings, neither of them real."""
        path = tmp_path / "optionality-ts.db"
        db = create_database(path)
        long_gone = (datetime.now(UTC) - timedelta(days=2)).date().isoformat()
        insert_combo(db, code="100%s-%d", strike_date=long_gone)
        # and one switched off, which asks no Provider for anything and an agent can still edit
        insert_monitor(db, id="switched-off", strike_date="2099-12-18", enabled=0, disabled_reason="manual")
        db.close()
        return {"OPTIONALITY_DB_PATH": str(path), "TELEGRAM_BOT_TOKEN": "not-a-token", "TELEGRAM_CHAT_ID": "1"}

    def test_has_one_line_of_messages_the_sweeps_and_an_agents_writes_in_the_order_they_were_made(
        self, running, tmp_path
    ):
        service = running({**self.expired(tmp_path), "MCP_WRITES": "1", "API_TOKEN": "tok"}, self.NOBODY)
        port = int(service.wait_for("stdout", STARTED)["port"])
        service.wait_for("stderr", r"telegram send failed, trying again for up to 10 minutes: .*100%s-%d")
        ask = urllib.request.Request(
            f"http://127.0.0.1:{port}/mcp",
            data=json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": "edit_monitor", "arguments": {"id": "switched-off", "threshold": 0.7}},
                }
            ).encode(),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
                "Authorization": "Bearer tok",
            },
        )
        with urllib.request.urlopen(ask, timeout=5) as answer:
            assert json.load(answer)["result"].get("isError") is not True
        service.wait_for("stdout", r"telegram message waiting behind 1 more: 🤖 agent")
        service.wait_for("stdout", r"mcp edit_monitor .*, its notice failed and is being retried")

    def stopped(self, service: Running) -> None:
        """SIGTERM, and how it ended: it must be the process's own exit, and prompt."""
        asked = time.monotonic()
        assert service.stop(signal.SIGTERM) == 0
        assert time.monotonic() - asked < 2, "a deploy waits for this"
        assert re.fullmatch(f"{TIME} SIGTERM: stopping", service.said["stdout"][-1]), service.transcript()
        said = "\n".join(service.said["stderr"])
        assert re.search(
            rf"\n{TIME} telegram message not delivered before the stop, meant for {TIME}: ℹ️ monitor 100%s-%d .*\n"
            rf"{TIME} process exiting with code 0 \(pid \d+\)$",
            said,
        ), said
        assert "not-a-token" not in said

    def test_says_it_as_well_at_a_stop_while_the_bot_is_still_starting_which_polls_nothing_afterwards(
        self, running, telegram, tmp_path
    ):
        # Telegram out of reach as it is in life: a send fails, and the bot's calls hang until their timeout
        telegram.out_of_reach = True
        service = running({**self.expired(tmp_path), "OPTIONALITY_BOT": "1"}, ("-c", WITH_TELEGRAM, telegram.api))
        service.wait_for("stderr", r"telegram send failed, trying again for up to 10 minutes: .*100%s-%d")
        assert telegram.asked_for_the_menu.wait(10), service.transcript()
        self.stopped(service)
        assert set(telegram.methods()) == {"sendMessage", "setMyCommands"}
        assert not any("polling" in line for line in service.said["stdout"]), service.transcript()

    def test_asks_telegram_nothing_more_once_a_stop_has_abandoned_the_bot_s_start(self, tmp_path):
        # its next call would be the drain, made while the service closes
        done = subprocess.run(
            [sys.executable, "-c", ABANDONED],
            check=False,
            env=environment({}),
            cwd=tmp_path,
            capture_output=True,
            text=True,
            timeout=20,
        )
        assert done.stdout.splitlines()[:2] == ["first call", "started: False"], done.stdout + done.stderr
        assert "second call" not in done.stdout

    def test_says_it_as_well_at_a_stop_while_the_first_sweep_still_waits_for_the_provider(self, running, tmp_path):
        env = self.expired(tmp_path)
        db = open_database(env["OPTIONALITY_DB_PATH"])
        insert_monitor(db, strike_date="2099-12-18", threshold=0.7)
        db.close()
        home = tmp_path / "home"
        home.mkdir()
        # an OpenD nothing answers for (`TestStopping`), whose login gives up only after 8 seconds
        service = running({**env, "OPEND_HOST": "192.0.2.1", "HOME": str(home)}, self.NOBODY)
        service.wait_for("stderr", r"telegram send failed, trying again for up to 10 minutes: .*100%s-%d")
        time.sleep(1)
        assert not any("OpenD login timed out" in line for line in service.said["stderr"]), "the sweep still waits"
        self.stopped(service)

    def test_says_what_was_still_waiting_at_a_stop_a_percent_sign_in_it_as_it_is_and_stops_at_once(
        self, running, tmp_path
    ):
        service = running(self.expired(tmp_path), self.NOBODY)
        service.wait_for("stderr", r"telegram send failed, trying again for up to 10 minutes: .*100%s-%d")
        service.wait_for("stdout", STARTED)

        self.stopped(service)
        for name in ("stdout", "stderr"):
            assert_every_entry_is_timed("\n".join(service.said[name]))

    def test_starts_with_the_time_where_a_flag_is_unknown_and_the_usage_is_the_same_entry(self, tmp_path):
        died = boot({}, "--nope", cwd=tmp_path)  # only the Python has flags of its own to refuse
        assert died.returncode == 2
        assert re.fullmatch(
            rf"{TIME} usage: [^\0]*unrecognized arguments: --nope\n{TIME} process exiting with code 2 \(pid \d+\)\n",
            died.stderr,
        ), died.stderr
