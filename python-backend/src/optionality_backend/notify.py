"""Telling the owner: one outbox for the whole process, which keeps what Telegram did not take and tries it
again (#576). Port of backend/src/notify.ts.

Everything the service says of its own accord goes through one `Outbox`, made in `__main__` and handed to
the sweep and to the MCP door. ONE, because the order of the messages is part of what they say — "crossed"
before "back below" — and two queues would each keep only their own.

- **The first attempt is made at once**, and whoever sent the message waits for it. A message that works
  first time is sent as it is.
- **One that fails in a way that may pass waits in memory** (`may_pass`, `telegram.py`): tried again after 5
  seconds, then at doubling gaps of at most 30, until 10 minutes after the time it was first meant for. A
  429 waits at least the `retry_after` it names. It arrives with `⏱ from 22:14` as its first line
  (`late_notice`), and nothing that waits is merged or dropped because of what came after it: it happened.
  A duplicate is accepted, since a send that timed out may have arrived.
- **While anything waits, a new message joins the back** and is answered `waiting` at once, so a sweep never
  waits for a retry. One is sent at a time, and a failure stops the line until the next try.
- **In memory only.** A stop logs what it loses (`stop`), and a message's ten minutes are short enough that
  a restart rarely loses any.

A failed send must never stop a sweep — the sweep's job is the alarm — so nothing here raises one, on the
caller's path or on the timer's, where an error nobody caught would end the process.

A holding's own notices, its target's and its manage-by's, do not wait here: each is worked out again at every
sweep, with fresh figures, until it is delivered (`engine/positions.py`), so queued as well it would be said
twice. They ask `once`, which answers whether the one attempt got through: each is raised ONCE, so a stamp
written after an undelivered one loses it for ever.

Telegram not being configured counts as DELIVERED. There is nothing to retry, and retrying every sweep would
log the same line for ever — which is also what makes `make serve` quiet, since it blanks the token on
purpose so a local sweep cannot message the owner's phone.

**Where the Python differs, and why.**

- JavaScript's `catch` takes everything; this takes `Exception`, which is everything a failed send raises and
  not `asyncio.CancelledError`. That one means the task is being stopped, and swallowing it would keep it
  alive. The line is sent by a task of the outbox's own, so a caller stopped while it waits does not take
  the send with it, and the sender being stopped stops whoever waits for its answer.
- `NotifySender` may answer a coroutine or nothing, as the TypeScript's `Promise<void> | void` does: `await`
  takes a plain value in JavaScript, and here an awaitable is awaited and anything else is not.
- `settings` is typed by the three fields read from it, `OutboxSettings`: any object with them is accepted,
  the real Settings included.
- The timer is the loop's (`call_later`), which keeps no process alive, so there is nothing to `unref`.
- An error is logged with its stack (`exc_info`), as `console.error` prints one.
"""

import asyncio
import inspect
import logging
import traceback
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol

from optionality.alarm import late_notice
from optionality.js import js_string
from optionality.timefmt import display_time

from .env import known_zone
from .telegram import may_pass, retry_after_seconds

log = logging.getLogger(__name__)

#: The raw transport: what `telegram.telegram_sender` provides and what a test fakes.
type NotifySender = Callable[[str], Awaitable[None] | None]

#: What became of a message: sent, not sent because Telegram is not configured, failed and waiting to be
#: tried again, or refused for good.
type Delivery = Literal["sent", "unconfigured", "waiting", "failed"]

# seconds. The gap before the first retry, which doubles at each failure up to the longest.
_FIRST_GAP = 5
_LONGEST_GAP = 30
# How long after the time it was meant for a message is still worth sending: long enough for a dropped
# connection, short enough that old alarms do not arrive in a flood.
_GIVE_UP_AFTER = 10 * 60


class OutboxSettings(Protocol):
    """What this reads of Settings: Telegram's two credentials, blank when not configured, and the zone a
    late message's time is written in."""

    telegram_bot_token: str
    telegram_chat_id: str
    display_tz: str


@dataclass(frozen=True)
class OutboxDeps:
    settings: OutboxSettings
    send: NotifySender
    now: Callable[[], datetime]


@dataclass(eq=False)
class _Message:
    text: str
    meant_for: datetime
    #: whoever is waiting to hear what became of the first attempt; None once told
    answer: asyncio.Future[Delivery] | None = None

    def tell(self, what: Delivery) -> None:
        if self.answer is not None and not self.answer.done():  # done: whoever waited was stopped
            self.answer.set_result(what)
        self.answer = None


class Outbox:
    def __init__(self, deps: OutboxDeps) -> None:
        self._deps = deps
        self._zone = known_zone(deps.settings.display_tz)
        #: Every message not yet settled, oldest first. The first is the one being sent, or tried next.
        self._line: list[_Message] = []
        #: the line has met a failure: everything in it, and everything that joins it, is late
        self._late = False
        #: failures in a row, which is what the gap doubles on
        self._failures = 0
        self._sending = False
        #: the task that is sending, held because the loop holds a task only weakly
        self._task: asyncio.Task[None] | None = None
        self._timer: asyncio.TimerHandle | None = None
        self._stopped = False

    async def deliver(self, text: str) -> Delivery:
        """Send it, or keep it until it can be sent. Answers after the first attempt, or at once where others
        already wait."""
        if not self._configured(text):
            return "unconfigured"
        message = _Message(text, self._deps.now())
        if self._stopped:
            self._log_undelivered(message)
            return "failed"
        self._line.append(message)
        if self._late:
            self._log_behind(message)
            return "waiting"
        answer = message.answer = asyncio.get_running_loop().create_future()
        if not self._sending:
            self._start()
        return await answer

    async def once(self, text: str) -> bool:
        """One attempt and never another, whatever else waits: whether it got through is the caller's to act
        on."""
        if not self._configured(text):
            return True
        try:
            await self._send(text)
            return True
        except Exception:
            log.exception("telegram send failed")
            return False

    def stop(self) -> None:
        """The process is ending: try nothing more, and say what was lost."""
        self._stopped = True
        if self._timer is not None:
            self._timer.cancel()
        lost, self._line = self._line, []
        for message in lost:
            self._log_undelivered(message)
            message.tell("failed")

    def _configured(self, text: str) -> bool:
        if self._deps.settings.telegram_bot_token and self._deps.settings.telegram_chat_id:
            return True
        log.info("telegram not configured; alarm suppressed: %s", text)
        return False

    async def _send(self, text: str) -> None:
        sent = self._deps.send(text)
        if inspect.isawaitable(sent):
            await sent

    def _start(self) -> None:
        """Send the line, begun at once, as JavaScript begins a function it does not await."""
        task = asyncio.Task(self._run(), loop=asyncio.get_running_loop(), eager_start=True)
        if not task.done():
            self._task = task
            task.add_done_callback(self._ended)

    def _ended(self, task: asyncio.Task[None]) -> None:
        if self._task is task:
            self._task = None

    async def _run(self) -> None:
        self._sending = True
        try:
            await self._send_the_line()
        except asyncio.CancelledError:
            # the loop is ending: nobody may be left waiting for an answer that is not coming
            for message in self._line:
                if message.answer is not None:
                    message.answer.cancel()
            raise
        finally:
            self._sending = False

    async def _send_the_line(self) -> None:
        """One message at a time, until the line is empty or one fails in a way that may pass."""
        while not self._stopped:
            self._give_up_on_old()
            if not self._line:
                break
            message = self._line[0]
            try:
                await self._send(
                    late_notice(message.text, message.meant_for, self._zone) if self._late else message.text
                )
            except Exception as err:
                if self._stopped:
                    break  # the stop has said what it lost, this one included
                if may_pass(err):
                    self._hold(err)
                    break
                if self._late:
                    log.error(
                        "telegram send failed for good, meant for %s: %s",
                        self._when(message),
                        message.text,
                        exc_info=err,
                    )
                else:
                    log.error("telegram send failed", exc_info=err)
                self._leave(message, "failed")
                continue
            if self._stopped:
                break
            self._failures = 0
            if self._late:
                log.info("telegram message delivered late, meant for %s: %s", self._when(message), message.text)
            self._leave(message, "sent")

    def _hold(self, err: Exception) -> None:
        """The first in the line failed in a way that may pass: everything in it waits for the next try."""
        self._failures += 1
        gap = max(min(_FIRST_GAP * 2 ** (self._failures - 1), _LONGEST_GAP), retry_after_seconds(err))
        first, *behind = self._line
        if self._late:
            said = traceback.format_exception_only(err)[-1].strip()
            log.warning("telegram still failing, next try in %ss: %s", js_string(gap), said)
        else:
            log.error("telegram send failed, trying again for up to 10 minutes: %s", first.text, exc_info=err)
        self._late = True
        first.tell("waiting")
        # those made while the first was being tried, which were waiting for their own first attempt
        for message in behind:
            if message.answer is None:
                continue
            self._log_behind(message)
            message.tell("waiting")
        self._wait(gap)

    def _wait(self, gap: float) -> None:
        """Try again after `gap`, waking before that where the oldest message's ten minutes end first — so
        that it is given up on then, and not when a long `retry_after` is over."""
        left = _GIVE_UP_AFTER - self._age(self._line[0])
        nap = max(0, min(gap, left))
        self._timer = asyncio.get_running_loop().call_later(nap, self._woken, gap - nap)

    def _woken(self, rest: float) -> None:
        self._give_up_on_old()
        if not self._line:
            return
        if rest > 0:
            self._wait(rest)
        else:
            self._start()

    def _age(self, message: _Message) -> float:
        return (self._deps.now() - message.meant_for).total_seconds()

    def _give_up_on_old(self) -> None:
        while self._line and self._age(self._line[0]) >= _GIVE_UP_AFTER:
            message = self._line[0]
            log.error(
                "telegram message given up on after 10 minutes, meant for %s: %s", self._when(message), message.text
            )
            self._leave(message, "failed")

    def _leave(self, message: _Message, what: Delivery) -> None:
        """Settled one way or another. An empty line is a line with nothing late in it."""
        self._line.pop(0)
        message.tell(what)
        if self._line:
            return
        self._late = False
        self._failures = 0

    def _when(self, message: _Message) -> str | None:
        return display_time(message.meant_for, self._zone)

    def _log_behind(self, message: _Message) -> None:
        log.info("telegram message waiting behind %d more: %s", self._line.index(message), message.text)

    def _log_undelivered(self, message: _Message) -> None:
        log.error("telegram message not delivered before the stop, meant for %s: %s", self._when(message), message.text)
