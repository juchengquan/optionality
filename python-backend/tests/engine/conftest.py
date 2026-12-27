"""The engine's tests run on a loop whose clock is VIRTUAL: time passes only when nothing is ready.

The TypeScript's `scheduler.test.ts` runs on real timers at a 50ms interval — "the point is the
clock, not a mock of it" — and spends about two seconds sleeping to prove what it proves. Here the
same tests, with the same intervals and deadlines, run on `VirtualTimeLoop` (`tests/virtual_time.py`
says how it works, and why it raises at close what a real loop only logs), and the scheduler measures
a sweep's age with the loop's clock too.

Every async test under `tests/engine/` runs on it, through pytest-asyncio's
`pytest_asyncio_loop_factories` hook. Little else here sleeps — the health account takes its `now`
injected, as the TypeScript's does — so for most tests it changes nothing, and an accidental real
sleep cannot hide in them.
"""

import asyncio
from collections.abc import Callable

import pytest
from virtual_time import VirtualTimeLoop


def pytest_asyncio_loop_factories(
    config: pytest.Config, item: pytest.Item
) -> dict[str, Callable[[], asyncio.AbstractEventLoop]]:
    """Every async test under `tests/engine/` runs on virtual time (the docstring above says why)."""
    return {"virtual time": VirtualTimeLoop}
