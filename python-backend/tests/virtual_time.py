"""A loop whose clock is VIRTUAL: time passes only when nothing is ready.

`VirtualTimeLoop` is a real asyncio loop, every callback and task scheduled as asyncio schedules them,
whose clock jumps to the next timer whenever the loop would otherwise sit in `select` waiting for it. So the
order of events is the real loop's and only the waiting is skipped — which is what vitest's fake timers buy,
without replacing a single function the code under test calls. It can do that because in asyncio, unlike
Node, the clock is the LOOP's: `loop.time()`, `call_later`, `asyncio.sleep` and `asyncio.timeout` all read it.

Every test under `tests/engine/` runs on it (its `conftest.py`); a test elsewhere asks for it with
`on_virtual_time`.

It also says what a plain loop only logs. An exception raised in a timer's callback, or a task that
fails or is destroyed unfinished with nobody to tell, reaches `call_exception_handler`, which a real
loop prints and carries on from. Here it is kept and RAISED when the loop closes, so the test it
happened in errors. That is the Python for a thing the TypeScript gets from Node, where an exception thrown
in a timer is fatal.
"""

import asyncio
import functools
import selectors
from collections.abc import Callable, Coroutine
from typing import Any


class _Clock:
    """The loop's time, shared with the selector that moves it."""

    def __init__(self) -> None:
        self.now = 0.0


class _Selector(selectors.DefaultSelector):
    """`select`, except that waiting for a timer advances the clock instead of the wall.

    A real select runs first with no timeout, so a real file descriptor that is ready — the loop's
    own self-pipe — is still served. Only when nothing is ready and a timer is due does the clock
    jump, by exactly the wait the loop asked for. With no timer at all (`timeout` None) it blocks as
    a real loop would, because there is no time to skip to.
    """

    def __init__(self, clock: _Clock) -> None:
        super().__init__()
        self._clock = clock

    def select(self, timeout: float | None = None) -> list[tuple[selectors.SelectorKey, int]]:
        ready = super().select(0)
        if ready or timeout == 0:
            return ready
        if timeout is None:
            return super().select(None)
        self._clock.now += timeout
        return []


class VirtualTimeLoop(asyncio.SelectorEventLoop):
    def __init__(self) -> None:
        self._clock = _Clock()
        super().__init__(_Selector(self._clock))
        #: what reached the exception handler, raised at close
        self.unhandled: list[dict[str, Any]] = []

    def time(self) -> float:
        return self._clock.now

    def call_exception_handler(self, context: dict[str, Any]) -> None:
        self.unhandled.append(context)
        super().call_exception_handler(context)

    def close(self) -> None:
        super().close()
        if self.unhandled:
            said = [str(c.get("exception") or c.get("message")) for c in self.unhandled]
            self.unhandled = []
            raise AssertionError("the loop was handed what nobody handled: " + "; ".join(said))


def on_virtual_time[**P](test: Callable[P, Coroutine[Any, Any, None]]) -> Callable[P, None]:
    """Run this one async test on a `VirtualTimeLoop`. Its fixtures must not be async ones, which would
    live on another loop."""

    @functools.wraps(test)
    def run(*args: P.args, **kwargs: P.kwargs) -> None:
        with asyncio.Runner(loop_factory=VirtualTimeLoop) as runner:
            runner.run(test(*args, **kwargs))

    return run
