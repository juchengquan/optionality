"""Telling the owner: a message Telegram did not take is kept and tried again (#576). Port of
backend/src/notify.test.ts, on a loop whose clock is virtual (`virtual_time.py`), which the outbox's own
clock follows; the sender is a list, so nothing here waits and nothing reaches Telegram.

The TypeScript's "the retry's timer never keeps the process alive" has no port: a loop's timer keeps no
Python process alive, and `tests/test_main.py` stops a real one with a message waiting. What only Python can
get wrong is `TestCancellation`: a task may be stopped while it waits.
"""

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from virtual_time import on_virtual_time

from optionality_backend.notify import Outbox, OutboxDeps
from optionality_backend.telegram import TelegramRefusal

TELEGRAM = {"telegram_bot_token": "t", "telegram_chat_id": "42", "display_tz": "Asia/Singapore"}
#: 22:14:30 in Singapore
START = datetime(2026, 12, 26, 14, 14, 30, tzinfo=UTC)


def down() -> Exception:
    return ConnectionError("fetch failed")


def refusal(code: int, retry_after: int | None = None) -> TelegramRefusal:
    return TelegramRefusal(
        {"error_code": code, **({} if retry_after is None else {"parameters": {"retry_after": retry_after}})}
    )


class Phone:
    """The owner's phone, the way to it and the log. `fault` is what the sender raises at a message, or a
    function saying so of each; None, and it takes it. `hangs` says which messages it neither takes nor
    refuses."""

    def __init__(self, caplog: pytest.LogCaptureFixture) -> None:
        self.sent: list[str] = []
        #: every send asked for, taken or not, by the seconds since START
        self.tried: list[tuple[float, str]] = []
        self.fault = None
        self.hangs = lambda text: False
        self.slept = timedelta(0)
        self._caplog = caplog
        caplog.set_level(logging.INFO, logger="optionality_backend.notify")
        self.outbox = self.open()

    def now(self) -> datetime:
        return START + self.slept + timedelta(seconds=asyncio.get_running_loop().time())

    async def send(self, text: str) -> None:
        self.tried.append((asyncio.get_running_loop().time(), text))
        if self.hangs(text):
            await asyncio.get_running_loop().create_future()
        err = self.fault(text) if callable(self.fault) else self.fault
        if err is not None:
            raise err
        self.sent.append(text)

    def open(self, send=None, **over: str) -> Outbox:
        self.outbox = Outbox(
            OutboxDeps(settings=SimpleNamespace(**{**TELEGRAM, **over}), send=send or self.send, now=self.now)
        )
        return self.outbox

    def times(self) -> list[float]:
        return [at for at, _ in self.tried]

    def said(self) -> list[str]:
        """The log's entries, each with the last line of its error where it has one."""

        def entry(record: logging.LogRecord) -> str:
            err = record.exc_info[1] if record.exc_info else None
            return record.getMessage() + (f" {type(err).__name__}: {err}" if err else "")

        return [entry(r) for r in self._caplog.records]

    def forget(self) -> None:
        self._caplog.clear()


@pytest.fixture
def phone(caplog) -> Phone:
    return Phone(caplog)


async def seconds(n: float) -> None:
    await asyncio.sleep(n)


def timers() -> int:
    """How many timers the loop holds, those given up apart."""
    return sum(1 for t in asyncio.get_running_loop()._scheduled if not t.cancelled())


class TestAMessageToTheOwner:
    @on_virtual_time
    async def test_that_works_first_time_is_sent_as_it_is_and_nothing_is_said_about_it(self, phone):
        assert await phone.outbox.deliver("hello") == "sent"
        assert phone.sent == ["hello"]
        assert phone.said() == []
        assert timers() == 0

    @on_virtual_time
    async def test_is_not_sent_where_telegram_is_not_configured_and_nothing_waits(self, phone):
        for blank in [{"telegram_bot_token": ""}, {"telegram_chat_id": ""}]:
            quiet = phone.open(**blank)
            assert await quiet.deliver("hello") == "unconfigured"
            assert await quiet.once("hello") is True, "nothing to retry, so it counts as delivered"
        assert phone.tried == []
        assert phone.said() == ["telegram not configured; alarm suppressed: hello"] * 4

    @on_virtual_time
    async def test_that_fails_twice_and_then_works_arrives_once_saying_when_it_was_meant_for(self, phone):
        phone.fault = down()
        assert await phone.outbox.deliver("⚠️ crossed\nsecond line") == "waiting"
        await seconds(6)
        phone.fault = None
        await seconds(60)
        assert phone.sent == ["⏱ from 22:14\n⚠️ crossed\nsecond line"]
        assert phone.times() == [0, 5, 15]
        assert phone.said() == [
            (
                "telegram send failed, trying again for up to 10 minutes: ⚠️ crossed\nsecond line "
                "ConnectionError: fetch failed"
            ),
            "telegram still failing, next try in 10s: ConnectionError: fetch failed",
            "telegram message delivered late, meant for 2026-12-26 22:14:30+08:00: ⚠️ crossed\nsecond line",
        ]
        assert timers() == 0

    @on_virtual_time
    async def test_is_tried_again_after_5_seconds_then_at_doubling_gaps_of_at_most_30(self, phone):
        phone.fault = down()
        await phone.outbox.deliver("hello")
        await seconds(130)
        assert phone.times() == [0, 5, 15, 35, 65, 95, 125]
        phone.outbox.stop()

    @on_virtual_time
    async def test_is_given_up_on_10_minutes_after_it_was_meant_for_with_its_text_in_the_log_and_never_sent_later(
        self, phone
    ):
        phone.fault = down()
        await phone.outbox.deliver("hello")
        await seconds(599.9)
        assert not any("given up" in line for line in phone.said())
        await seconds(0.2)
        assert phone.said()[-1] == (
            "telegram message given up on after 10 minutes, meant for 2026-12-26 22:14:30+08:00: hello"
        )
        tries = len(phone.tried)
        phone.fault = None
        await seconds(3600)
        assert len(phone.tried) == tries
        assert phone.sent == []
        assert timers() == 0

    @on_virtual_time
    async def test_is_given_up_on_by_its_own_10_minutes_not_those_of_the_one_before_it(self, phone):
        phone.fault = down()
        await phone.outbox.deliver("first")
        await seconds(300)
        await phone.outbox.deliver("second")
        await seconds(301)
        phone.fault = None
        await seconds(60)
        assert phone.sent == ["⏱ from 22:19\nsecond"]

    @on_virtual_time
    async def test_is_given_up_on_at_once_where_its_10_minutes_passed_while_the_machine_slept(self, phone):
        phone.fault = down()
        await phone.outbox.deliver("hello")
        phone.slept = timedelta(hours=1)
        phone.fault = None
        await seconds(6)
        assert phone.sent == []
        assert "given up on after 10 minutes" in phone.said()[-1]

    @on_virtual_time
    async def test_that_telegram_refuses_for_good_is_logged_as_today_and_never_tried_again(self, phone):
        for code in [400, 401, 403]:
            phone.fault = refusal(code)
            assert await phone.outbox.deliver("hello") == "failed", code
            assert phone.said()[-1] == f"telegram send failed TelegramRefusal: {phone.fault}"
        phone.fault = None
        await seconds(700)
        assert len(phone.tried) == 3
        # and nothing waits behind it: the next goes at once, unmarked
        assert await phone.outbox.deliver("next") == "sent"
        assert phone.sent == ["next"]

    @on_virtual_time
    async def test_that_a_429_turned_away_waits_at_least_the_retry_after_it_names(self, phone):
        phone.fault = refusal(429, 47)
        assert await phone.outbox.deliver("hello") == "waiting"
        phone.fault = None
        await seconds(46)
        assert phone.times() == [0]
        await seconds(2)
        assert phone.times() == [0, 47]
        assert phone.sent == ["⏱ from 22:14\nhello"]

    @on_virtual_time
    async def test_waits_its_own_gap_where_the_retry_after_is_shorter(self, phone):
        phone.fault = refusal(429, 1)
        await phone.outbox.deliver("hello")
        phone.fault = None
        await seconds(4)
        assert phone.times() == [0]
        await seconds(2)
        assert phone.times() == [0, 5]

    @on_virtual_time
    async def test_is_given_up_on_at_its_10_minutes_where_the_retry_after_is_longer_and_the_next_still_waits_it_out(
        self, phone
    ):
        phone.fault = refusal(429, 900)
        await phone.outbox.deliver("first")
        phone.fault = None
        await seconds(400)
        await phone.outbox.deliver("second")
        await seconds(201)
        assert phone.said()[-1] == (
            "telegram message given up on after 10 minutes, meant for 2026-12-26 22:14:30+08:00: first"
        )
        await seconds(298)
        assert phone.times() == [0]
        await seconds(2)
        assert phone.times() == [0, 900]
        assert phone.sent == ["⏱ from 22:21\nsecond"]

    @on_virtual_time
    async def test_still_arrives_late_where_display_tz_names_no_zone(self, phone):
        outbox = phone.open(display_tz="Asia/Nowhere")
        phone.fault = down()
        await outbox.deliver("hello")
        phone.fault = None
        await seconds(6)
        assert phone.sent == ["⏱ from 14:14\nhello"]  # the suite's own zone is UTC


class TestTheOrderOfWhatWaits:
    @on_virtual_time
    async def test_is_the_order_it_was_made_in_and_a_message_made_meanwhile_goes_after_untried(self, phone):
        phone.fault = down()
        assert await phone.outbox.deliver("one") == "waiting"
        assert await phone.outbox.deliver("two") == "waiting"
        assert phone.times() == [0], "only the first was tried"
        assert phone.said()[-1] == "telegram message waiting behind 1 more: two"
        await seconds(6)
        phone.fault = None
        assert await phone.outbox.deliver("three") == "waiting"
        assert phone.sent == []
        await seconds(10)
        assert phone.sent == ["⏱ from 22:14\none", "⏱ from 22:14\ntwo", "⏱ from 22:14\nthree"]
        # nothing waits any more: the next is a first attempt again, as it is
        assert await phone.outbox.deliver("four") == "sent"
        assert phone.sent[-1] == "four"

    @on_virtual_time
    async def test_stops_at_a_failure_until_the_next_try_5_seconds_on_where_the_one_before_it_got_through(self, phone):
        phone.fault = down()
        for text in ["one", "two", "three"]:
            await phone.outbox.deliver(text)
        await seconds(6)
        phone.fault = lambda text: down() if text.endswith("two") else None
        await seconds(10)
        assert phone.sent == ["⏱ from 22:14\none"], "`three` does not overtake `two`"
        phone.fault = None
        await seconds(5)
        assert phone.sent[1:] == ["⏱ from 22:14\ntwo", "⏱ from 22:14\nthree"]
        assert phone.times() == [0, 5, 15, 15, 20, 20]

    @on_virtual_time
    async def test_goes_on_past_a_message_telegram_refuses_for_good(self, phone):
        phone.fault = down()
        for text in ["one", "two"]:
            await phone.outbox.deliver(text)
        phone.fault = lambda text: refusal(400) if text.endswith("one") else None
        await seconds(6)
        assert phone.sent == ["⏱ from 22:14\ntwo"]
        assert any(
            line.startswith(
                "telegram send failed for good, meant for 2026-12-26 22:14:30+08:00: one "
                "TelegramRefusal: telegram sendMessage failed:"
            )
            for line in phone.said()
        )
        await seconds(700)
        assert len(phone.tried) == 3

    @on_virtual_time
    async def test_holds_between_two_first_attempts_made_at_once_one_is_sent_at_a_time(self, phone):
        taking: list[asyncio.Future[None]] = []

        async def send(text: str) -> None:
            phone.tried.append((0, text))
            taking.append(asyncio.get_running_loop().create_future())
            await taking[-1]
            phone.sent.append(text)

        outbox = phone.open(send)
        one, two = asyncio.create_task(outbox.deliver("one")), asyncio.create_task(outbox.deliver("two"))
        await asyncio.sleep(0)
        assert phone.tried == [(0, "one")]
        taking[0].set_result(None)
        assert await one == "sent"
        assert phone.tried == [(0, "one"), (0, "two")]
        taking[1].set_result(None)
        assert await two == "sent", "and neither was late"
        assert phone.sent == ["one", "two"]

    @on_virtual_time
    async def test_holds_between_two_first_attempts_made_at_once_where_the_first_fails_both_wait(self, phone):
        async def send(text: str) -> None:
            await asyncio.sleep(0)  # as a socket would, so the second is made while the first is out
            await phone.send(text)

        outbox = phone.open(send)
        phone.fault = down()
        assert await asyncio.gather(outbox.deliver("one"), outbox.deliver("two")) == ["waiting", "waiting"]
        assert phone.tried == [(0, "one")]
        assert phone.said()[-1] == "telegram message waiting behind 1 more: two"
        phone.fault = None
        await seconds(6)
        assert phone.sent == ["⏱ from 22:14\none", "⏱ from 22:14\ntwo"]

    @on_virtual_time
    async def test_does_not_make_a_new_message_wait_for_a_retry_that_hangs(self, phone):
        phone.fault = down()
        await phone.outbox.deliver("one")
        phone.hangs = lambda text: True
        await seconds(6)
        assert phone.times() == [0, 5]
        assert await phone.outbox.deliver("two") == "waiting"
        await seconds(60)
        assert phone.times() == [0, 5], "one at a time, so nothing is tried beside it"

    @on_virtual_time
    async def test_a_message_made_as_soon_as_the_one_before_it_is_answered_is_sent(self, phone):
        # Python's own: whoever waited is woken before the sending task's own end is told, and must not find
        # the outbox still busy with nothing
        async def send(text: str) -> None:
            await asyncio.sleep(1)
            await phone.send(text)

        outbox = phone.open(send)
        for text in ["one", "two", "three"]:
            assert await outbox.deliver(text) == "sent"
        assert phone.sent == ["one", "two", "three"]


class TestAMessageSentOnce:
    @on_virtual_time
    async def test_is_never_kept_whether_it_got_through_is_the_answer_and_the_caller_s_to_act_on(self, phone):
        phone.fault = down()
        assert await phone.outbox.once("manage dec-condor") is False
        assert phone.said() == ["telegram send failed ConnectionError: fetch failed"]
        phone.fault = None
        await seconds(700)
        assert phone.times() == [0]
        assert await phone.outbox.once("manage dec-condor") is True
        assert phone.sent == ["manage dec-condor"]

    @on_virtual_time
    async def test_does_not_wait_behind_what_does_a_retry_that_hangs_included(self, phone):
        phone.fault = down()
        await phone.outbox.deliver("one")
        phone.hangs = lambda text: text.endswith("one")
        await seconds(6)
        phone.fault = None
        assert await phone.outbox.once("manage dec-condor") is True
        assert phone.sent == ["manage dec-condor"]

    @on_virtual_time
    async def test_takes_a_sender_that_answers_with_nothing_to_await(self, phone):
        # `NotifySender` may answer `Promise<void> | void`: the bot's send is async, a test's fake is not
        outbox = phone.open(phone.sent.append)
        assert await outbox.once("one") is True
        assert await outbox.deliver("two") == "sent"
        assert phone.sent == ["one", "two"]


class TestAStop:
    NOT_DELIVERED = "telegram message not delivered before the stop, meant for 2026-12-26 22:14:30+08:00: "

    @on_virtual_time
    async def test_logs_what_still_waits_and_sends_none_of_it(self, phone):
        phone.fault = down()
        for text in ["one", "two %s"]:
            await phone.outbox.deliver(text)
        phone.forget()
        phone.outbox.stop()
        assert phone.said() == [f"{self.NOT_DELIVERED}one", f"{self.NOT_DELIVERED}two %s"]
        assert timers() == 0
        phone.fault = None
        await seconds(700)
        assert phone.sent == []
        phone.outbox.stop()
        assert len(phone.said()) == 2, "said once"

    @on_virtual_time
    async def test_says_nothing_where_nothing_waits(self, phone):
        await phone.outbox.deliver("hello")
        phone.outbox.stop()
        assert phone.said() == []

    @on_virtual_time
    async def test_logs_a_first_attempt_it_cut_short_and_lets_go_of_whoever_waited_for_it(self, phone):
        phone.hangs = lambda text: True
        one = asyncio.create_task(phone.outbox.deliver("one"))
        await seconds(1)
        phone.outbox.stop()
        assert await one == "failed"
        assert phone.said() == [f"{self.NOT_DELIVERED}one"]

    @on_virtual_time
    @pytest.mark.parametrize("fails", [True, False])
    async def test_is_not_undone_by_a_send_that_ends_after_it(self, phone, fails):
        async def send(text: str) -> None:
            await asyncio.sleep(60)
            if fails:
                raise down()

        outbox = phone.open(send)
        one = asyncio.create_task(outbox.deliver("one"))
        await seconds(1)
        outbox.stop()
        phone.forget()
        assert await one == "failed"
        await seconds(700)
        assert phone.said() == []
        assert timers() == 0

    @on_virtual_time
    async def test_logs_a_message_made_after_it_and_does_not_try_it(self, phone):
        phone.outbox.stop()
        assert await phone.outbox.deliver("late to the door") == "failed"
        assert phone.tried == []
        assert phone.said() == [f"{self.NOT_DELIVERED}late to the door"]


class TestCancellation:
    """Python's own. JavaScript's `catch` takes everything and nothing can stop a promise, but a cancelled
    asyncio task raises CancelledError through whatever it was awaiting."""

    @on_virtual_time
    async def test_lets_cancellation_through(self, phone):
        # swallowing it would leave the loop unable to stop the sweep on the way out
        async def send(text: str) -> None:
            raise asyncio.CancelledError

        outbox = phone.open(send)
        with pytest.raises(asyncio.CancelledError):
            await outbox.once("hello")
        with pytest.raises(asyncio.CancelledError):
            await outbox.deliver("hello")

    @on_virtual_time
    async def test_a_caller_stopped_while_it_waits_does_not_take_the_message_with_it(self, phone):
        async def send(text: str) -> None:
            await asyncio.sleep(2)
            await phone.send(text)

        outbox = phone.open(send)
        caller = asyncio.create_task(outbox.deliver("one"))
        await seconds(1)
        caller.cancel()
        with pytest.raises(asyncio.CancelledError):
            await caller
        await seconds(2)
        assert phone.sent == ["one"]
        assert await outbox.deliver("two") == "sent"
