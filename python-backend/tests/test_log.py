"""The time at the start of every entry in the process's log (#576). Port of backend/src/log.test.ts, test for
test; what only the Python can get wrong is after it.

Each case is a process of its own: importing `log.py` changes the root logger and the way out for good, which
is what it is for and what a test runner must not have done to it. `tests/test_main.py` boots the service.
"""

import os
import re
import subprocess
import sys
from datetime import UTC, datetime

import pytest

#: the time in Singapore, whatever the zone of the machine the test runs on
TIME = r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\+08:00"

#: the log imported first, and a logger of the service's
PREAMBLE = """
import optionality_backend.log
import logging, sys, threading, warnings
log = logging.getLogger("optionality_backend.engine.sweeper")
"""


def run(code: str, **env: str) -> subprocess.CompletedProcess[str]:
    """What a process that imports the log first, then does `code`, writes and how it ends."""
    return subprocess.run(
        [sys.executable, "-c", PREAMBLE + code],
        check=False,
        env={"PATH": os.environ.get("PATH", ""), "TZ": "UTC", "DISPLAY_TZ": "Asia/Singapore", **env},
        capture_output=True,
        text=True,
        timeout=20,
    )


class TestTheTimeAtTheStartOfEveryEntry:
    def test_is_before_the_words_at_every_level_each_still_going_where_it_went(self):
        said = run('log.info("one"); log.info("two"); log.warning("three"); log.error("four")')
        assert re.fullmatch(rf"{TIME} one\n{TIME} two\n", said.stdout), said.stdout
        assert re.fullmatch(rf"{TIME} three\n{TIME} four\n", said.stderr), said.stderr

    def test_is_the_time_the_entry_was_written_in_display_tz(self):
        before = datetime.now(UTC).replace(microsecond=0)
        said = datetime.fromisoformat(run('log.info("now")').stdout[:25])
        assert before <= said <= datetime.now(UTC)
        assert re.fullmatch(r"\S+ \S+-0[45]:00 now\n", run('log.info("now")', DISPLAY_TZ="America/New_York").stdout)

    def test_is_in_the_machines_own_zone_where_display_tz_names_none_it_knows_or_is_not_set(self):
        assert re.fullmatch(r"\S+ \S+\+00:00 now\n", run('log.info("now")', DISPLAY_TZ="Nowhere/Land").stdout)
        assert re.fullmatch(r"\S+ \S+\+00:00 now\n", run('log.info("now")', DISPLAY_TZ="").stdout)

    def test_leaves_a_percent_sign_in_a_message_as_it_is(self):
        said = run('log.info("%s", "100%s %d %% of 7"); log.info("%s")')
        assert re.fullmatch(rf"{TIME} 100%s %d %% of 7\n{TIME} %s\n", said.stdout), said.stdout

    def test_prints_an_error_as_logging_does_with_one_time_for_the_whole_entry(self):
        said = run(
            'log.error("telegram send failed", exc_info=ConnectionError("fetch failed")); log.error("two\\nlines")'
        )
        assert re.fullmatch(
            rf"{TIME} telegram send failed\nConnectionError: fetch failed\n{TIME} two\nlines\n", said.stderr
        ), said.stderr

    def test_is_on_a_warning_python_prints(self):
        said = run('warnings.warn("old thing", DeprecationWarning)')
        assert re.match(rf"{TIME} \S+ DeprecationWarning: old thing\n", said.stderr), said.stderr
        assert said.stderr.count("\n") == said.stderr.rstrip("\n").count("\n") + 1, "no blank line after it"

    def test_is_on_what_ends_the_process_and_the_last_entry_says_it_ended(self):
        said = run('raise RuntimeError("out")')
        assert said.returncode == 1
        assert re.match(rf"{TIME} FATAL uncaughtException — exiting: out\nTraceback", said.stderr), said.stderr
        assert re.search(rf"\n{TIME} process exiting with code 1 \(pid \d+\)\n$", said.stderr), said.stderr


class TestWhatOnlyThePythonCanGetWrong:
    def test_says_what_the_typescript_says_where_node_says_it_and_keeps_a_librarys_chatter_out(self):
        # A library logs at INFO only what Node's libraries never print — and httpx2's request line carries the
        # Telegram URL, which carries the bot token, into a log file.
        said = run("""
log.info("an info line")
log.error("an error line")
logging.getLogger("httpx2").info('HTTP Request: POST https://api.telegram.org/botSECRET/sendMessage "200 OK"')
logging.getLogger("uvicorn.error").info("Started server process [1]")
logging.getLogger("uvicorn.error").error("Exception in ASGI application")
""")
        assert said.returncode == 0, said.stderr
        assert re.fullmatch(rf"{TIME} an info line\n", said.stdout), said.stdout
        assert re.fullmatch(rf"{TIME} an error line\n{TIME} Exception in ASGI application\n", said.stderr), said.stderr

    @pytest.mark.parametrize(
        ("code", "words"),
        [
            (
                (
                    "def fails(): raise ValueError('in here')\n"
                    "t = threading.Thread(target=fails, name='vendor'); t.start(); t.join()"
                ),
                r"Exception in thread vendor:\nTraceback[^\0]*\nValueError: in here\n",
            ),
            (
                "class Gone:\n    def __del__(self): raise ValueError('at the end')\nGone()\n",
                r"Exception ignored[^\n]*__del__[^\0]*\nValueError: at the end\n",
            ),
        ],
        ids=["thread", "finalizer"],
    )
    def test_is_on_an_error_python_prints_itself_which_ends_nothing(self, code, words):
        said = run(code + '\nlog.info("still here")')
        assert said.returncode == 0
        assert re.fullmatch(f"{TIME} {words}", said.stderr), said.stderr
        assert re.fullmatch(rf"{TIME} still here\n", said.stdout), said.stdout

    def test_replaces_the_time_the_moomoo_sdk_puts_on_its_own_console_lines(self):
        # its logger as `moomoo.common.ft_logger` makes it, after ours was set up and out of the root's reach
        said = run("""
sdk = logging.getLogger("FTConsoleLog")
sdk.propagate = False
handler = logging.StreamHandler(sys.stdout)
handler.setFormatter(logging.Formatter("%(asctime)s | %(process)d | %(message)s"))
sdk.addHandler(handler)
sdk.warning("connect fail: %s", "ECONNREFUSED")
""")
        assert re.fullmatch(rf"{TIME} \d+ \| \d+ \| connect fail: ECONNREFUSED\n", said.stdout), said.stdout
