"""The process's log: every entry starts with the time, to the second, in the zone the owner reads (#576).
Port of backend/src/log.ts.

Imported FIRST by `__main__`, and by nothing else: it works by being loaded. Whatever the process writes
afterwards goes through it, a vendor's own library included, so no caller asks for the time, and none can
forget it. launchd puts both streams in one file and adds nothing of its own: the bot's connection to
Telegram failed 104 times in three days of December 2026, and the log could not say when one of them was.

An entry is one call, and has one time however many lines it runs to. The words after the time are the ones
the caller gave, and are never a format: a message may hold a `%`.

`DISPLAY_TZ` is read from the environment and not from Settings, because the first entry may be the one
saying that the Settings could not be read, or that the port is taken (`__main__`).

What it cannot reach is what is written before any of our code runs: an interpreter or a package that is not
there.

**Every way out of this process says so on the way.**

On 2026-10-16 the service restarted at 15:55:45 and nothing in its own log said why: no
`SIGTERM: stopping`, no crash report for it, no launchd record.

Explained on 2026-10-17, and it was not this service: the MACHINE panicked. The report is
/Library/Logs/DiagnosticReports/panic-full-2026-10-16-155443.0002.panic — "userspace watchdog timeout:
no successful checkins from WindowServer in 120 seconds" — after half an hour of memory pressure. A
panic signals nothing, so no handler here could have logged it. It did not heal itself either:
LaunchAgents load at GUI login, not at boot, and FileVault is on, which disables automatic login, so
nothing ran until the console login 22 minutes later. For the next unexplained restart, look first at
`last` (a reboot with no shutdown) and at DiagnosticReports for a `.panic`.

What IS this process's is readable: `exit_now` writes `process exiting with code N (pid P)` on every
path out — a clean stop, a refusal at boot, an error nobody caught — so the log always ends with a line
saying which. An error nobody caught still exits non-zero: a server that keeps serving after one is in
a state nobody has reasoned about, which is worse than a restart launchd will perform anyway.

**Where the Python differs, and why.**

- **`logging`, where the TypeScript wraps `console`**: a `Formatter` puts the time before the words, INFO
  and below going to stdout and WARNING and above to stderr, as `console.log` and `console.error` split
  them. The service's own loggers speak at INFO; a library's only at WARNING, because what Node's
  libraries never print, Python's do — httpx2 logs every request at INFO, and Telegram's URL carries the
  bot token. This module's logger is named, not `__name__`: its lines are the process's, `__main__`'s own.
- **What Python prints beside `logging` is sent through it**: a warning (`captureWarnings`), an error in a
  thread and one in a finalizer (`threading.excepthook`, `sys.unraisablehook`), each in the words Python
  gives it; and an error while the service is still being imported (`sys.excepthook`), which is fatal.
- **The moomoo SDK writes its own console lines**, with its own time in the machine's zone, through a logger
  it keeps from every other (`FTConsoleLog`, which does not propagate) and sets up when it is first imported.
  Its handlers are given our time in place of theirs as each line is written. A bare `print` in a library
  is beyond this, as `process.stdout.write` is beyond the TypeScript's.
- **The zone is asked at every entry**, because `.env` is read by `__main__` itself, after this module is
  loaded, where Node reads it before.
"""

import contextlib
import logging
import os
import sys
import threading
from datetime import UTC, datetime
from types import TracebackType
from typing import NoReturn, TextIO

from optionality.timefmt import display_time

from .env import known_zone

log = logging.getLogger("optionality_backend.__main__")

#: the logger the moomoo SDK prints to the console with, and its line without its own time
_SDK_CONSOLE = "FTConsoleLog"
_SDK_LINE = "%(process)d | %(thread)d | %(message)s"


class _Timed(logging.Formatter):
    """The entry as it is, after the time it was written."""

    def format(self, record: logging.LogRecord) -> str:
        at = display_time(datetime.fromtimestamp(record.created, UTC), known_zone(os.environ.get("DISPLAY_TZ", "")))
        # a captured warning, and argparse's words, bring their own newline, and the handler adds one
        words = super().format(record).removesuffix("\n")
        return f"{at} {words}"


def configure_logging(stdout: TextIO | None = None, stderr: TextIO | None = None) -> None:
    """Where the logs go, as `console` sends them: `log`/`info` to stdout and `warn`/`error` to stderr, each
    entry after its time. The service's loggers at INFO, everyone else's at WARNING."""
    out = logging.StreamHandler(stdout or sys.stdout)
    out.addFilter(lambda record: record.levelno < logging.WARNING)
    err = logging.StreamHandler(stderr or sys.stderr)
    err.setLevel(logging.WARNING)
    for handler in (out, err):
        handler.setFormatter(_Timed("%(message)s"))
    root = logging.getLogger()
    root.handlers[:] = [out, err]
    root.setLevel(logging.WARNING)
    logging.getLogger("optionality_backend").setLevel(logging.INFO)

    logging.captureWarnings(True)
    sys.excepthook = _uncaught
    threading.excepthook = _in_a_thread
    sys.unraisablehook = _in_a_finalizer
    logging.getLogger(_SDK_CONSOLE).addFilter(_timed_sdk)


def _timed_sdk(record: logging.LogRecord) -> bool:
    """Not a filter but the one place the SDK's logger passes on its way to handlers the SDK made."""
    for handler in logging.getLogger(_SDK_CONSOLE).handlers:
        if not isinstance(handler.formatter, _Timed):
            handler.setFormatter(_Timed(_SDK_LINE))
    return True


def _uncaught(kind: type[BaseException], err: BaseException, trace: TracebackType | None) -> None:
    fatal("uncaughtException", err, err)


def _in_a_thread(args: threading.ExceptHookArgs) -> None:
    if args.exc_type is SystemExit:  # a thread ending itself, which Python says nothing about either
        return
    name = args.thread.name if args.thread is not None else threading.get_ident()
    log.error("Exception in thread %s:", name, exc_info=args.exc_value or args.exc_type(None))


def _in_a_finalizer(args: "sys.UnraisableHookArgs") -> None:
    said = args.err_msg or "Exception ignored in"
    log.error("%s: %r", said, args.object, exc_info=args.exc_value or args.exc_type(None))


def exit_now(code: int) -> NoReturn:
    """`process.exit(code)`, saying so as `log.ts`'s `exit` handler does. Leaves at once, threads and all:
    `__main__`'s docstring says why it must."""
    log.error("process exiting with code %d (pid %d)", code, os.getpid())
    for stream in (sys.stdout, sys.stderr):
        with contextlib.suppress(Exception):
            stream.flush()
    os._exit(code)


def fatal(event: str, message: object, err: BaseException | None) -> NoReturn:
    """An error nobody caught, under the name Node gives it."""
    log.error("FATAL %s — exiting: %s", event, message, exc_info=err)
    exit_now(1)


configure_logging()
