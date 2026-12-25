"""A figure past what one can be is refused where it is typed (#574), at every door of the API that takes one:
422 in words, and nothing written. Port of backend/src/entrypoints/http/limits.test.ts.

One file across the routes because the promise is one bound: what any of these accepts is what `hydrate.py`
reads back, so each accepted figure is read back here.
"""

from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import pytest
from harness import Harness, json_body, priced_fetcher

EXPIRY = "2026-12-18"
MOST = 1_000_000
TOO_BIG = "✖ Too big: expected number to be <=1000000"
TOO_SMALL = "✖ Too small: expected number to be >=-1000000"
#: either side, just past: the words, and the figure
PAST = ((MOST + 0.01, TOO_BIG), (-MOST - 0.01, TOO_SMALL), (1e308, TOO_BIG))

CALLS = ("CALL", 8050, 8075)
PUTS = ("PUT", 7100, 7075)


def legs(option_type: str, short: float, long: float) -> list[dict[str, Any]]:
    return [
        {"side": "short", "option_type": option_type, "strike": short},
        {"side": "long", "option_type": option_type, "strike": long},
    ]


def signed(option_type: str, short: float, long: float) -> list[dict[str, Any]]:
    return [
        {"sign": -1, "option_type": option_type, "strike": short},
        {"sign": 1, "option_type": option_type, "strike": long},
    ]


def holding(**over: Any) -> dict[str, Any]:
    return {"name": "calls", "strike_date": EXPIRY, "entry": 4, "legs": legs(*CALLS), **over}


def single(**over: Any) -> dict[str, Any]:
    one = {"strike_date": EXPIRY, "option_type": "CALL", "strike": 8050, "field": "mid_price", "threshold": 9}
    return {**one, **over}


def combo(**over: Any) -> dict[str, Any]:
    return {"name": "span", "strike_date": EXPIRY, "threshold": 9, "legs": signed(*CALLS), **over}


def spreads(over: dict[str, Any] | None = None, rule: dict[str, Any] | None = None) -> dict[str, Any]:
    rules = [{"threshold": 9, **(rule or {})}]
    one = {"name": "added", "held": True, "entry": 4, "legs": legs(*CALLS), "monitors": rules}
    return {"strike_date": EXPIRY, "spreads": [{**one, **(over or {})}]}


async def send(h: Harness, method: str, path: str, payload: Any) -> tuple[int, Any]:
    resp = await h.call(path, **{**json_body(payload), "method": method})
    return resp.status_code, resp.json()


async def made(h: Harness, path: str, payload: Any) -> str:
    status, body = await send(h, "POST", path, payload)
    assert status == 201, body
    return body["id"]


def stored(h: Harness) -> list[Any]:
    tables = ("positions", "monitors", "monitor_positions")
    return [h.db.execute(f"select * from {t} order by rowid").fetchall() for t in tables]


def entries(h: Harness) -> list[tuple[str, float]]:
    return h.db.execute("select name, entry from positions order by name").fetchall()


async def reads_back(h: Harness) -> None:
    """Every rule and holding reads back, so nothing accepted is a row that cannot be read."""
    found = {}
    for path in ("/positions", "/positions/values", "/quotes", "/monitors"):
        resp = await h.call(path)
        assert (path, resp.status_code) == (path, 200), resp.text
        found[path] = resp.json()
    assert [p["unreadable"] for p in found["/positions"] if p["unreadable"]] == []
    assert len(found["/quotes"]) == len([r for r in found["/monitors"] if r["enabled"]])


@pytest.fixture
async def booked(start) -> SimpleNamespace:
    h = start(fetch_quotes=priced_fetcher)
    open_ = await made(h, "/positions", holding(name="held"))
    closed = await made(h, "/positions", holding(name="gone", legs=legs(*PUTS)))
    rule = await made(h, "/monitors", single(strike=8075))
    assert (await send(h, "POST", f"/positions/{closed}/close", {"exit": 1}))[0] == 200
    return SimpleNamespace(h=h, open=open_, closed=closed, rule=rule)


#: a figure's door: what it is, where the refusal says it is, how it is sent, and the body around it
type Door = tuple[str, str, str, str, Callable[[float], dict[str, Any]]]

DOORS: list[Door] = [
    ("recording a holding's Entry", "entry", "POST", "/positions", lambda n: holding(entry=n)),
    ("a recorded leg's strike", "legs[1].strike", "POST", "/positions", lambda n: holding(legs=legs("CALL", 8050, n))),
    ("editing an Entry", "entry", "PATCH", "/positions/{open}", lambda n: {"entry": n}),
    (
        "an edited leg's strike",
        "legs[0].strike",
        "PATCH",
        "/positions/{open}",
        lambda n: {"legs": legs("CALL", n, 8075)},
    ),
    ("correcting an Exit", "exit", "PATCH", "/positions/{closed}", lambda n: {"exit": n}),
    ("closing at an Exit", "exit", "POST", "/positions/{open}/close", lambda n: {"exit": n}),
    ("a spread's Entry", "spreads[0].entry", "POST", "/spreads", lambda n: spreads({"entry": n})),
    (
        "a spread's leg",
        "spreads[0].legs[0].strike",
        "POST",
        "/spreads",
        lambda n: spreads({"legs": legs("CALL", n, 8075)}),
    ),
    (
        "a spread's rule",
        "spreads[0].monitors[0].threshold",
        "POST",
        "/spreads",
        lambda n: spreads(rule={"threshold": n}),
    ),
    (
        "the leg a spread's rule watches",
        "spreads[0].monitors[0].strike",
        "POST",
        "/spreads",
        lambda n: spreads(rule={"option_type": "CALL", "strike": n}),
    ),
    (
        "a new rule's threshold",
        "threshold",
        "POST",
        "/monitors",
        lambda n: single(threshold=n, compare="signed"),
    ),
    ("a new rule's strike", "strike", "POST", "/monitors", lambda n: single(strike=n)),
    (
        "a new combo rule's threshold",
        "threshold",
        "POST",
        "/monitors",
        lambda n: combo(threshold=n, compare="signed"),
    ),
    (
        "a new combo rule's leg",
        "legs[1].strike",
        "POST",
        "/monitors",
        lambda n: combo(legs=signed("CALL", 8050, n)),
    ),
    (
        "an edited rule's threshold",
        "threshold",
        "PATCH",
        "/monitors/{rule}",
        lambda n: {"threshold": n, "compare": "signed"},
    ),
    ("a total Entry", "entry", "POST", "/monitors/{rule}/total-entry", lambda n: {"entry": n}),
]

COUNTS: list[Door] = [
    ("recording a holding", "contracts", "POST", "/positions", lambda n: holding(contracts=n)),
    ("editing one", "contracts", "PATCH", "/positions/{open}", lambda n: {"contracts": n}),
    ("a spread", "spreads[0].contracts", "POST", "/spreads", lambda n: spreads({"contracts": n})),
]


class TestAFigurePastTheLimit:
    @pytest.mark.parametrize(("at", "method", "path", "payload"), [d[1:] for d in DOORS], ids=[d[0] for d in DOORS])
    async def test_is_422_in_words_with_nothing_written(self, booked, at, method, path, payload):
        before = stored(booked.h)
        for figure, words in PAST:
            answer = await send(booked.h, method, path.format(**vars(booked)), payload(figure))
            assert answer == (422, {"detail": f"{words}\n  → at {at}"})
        assert stored(booked.h) == before

    @pytest.mark.parametrize(("at", "method", "path", "payload"), [d[1:] for d in COUNTS], ids=[d[0] for d in COUNTS])
    async def test_a_count_of_contracts_too(self, booked, at, method, path, payload):
        before = stored(booked.h)
        for figure in (MOST + 1, 10**15):
            answer = await send(booked.h, method, path.format(**vars(booked)), payload(figure))
            assert answer == (422, {"detail": f"{TOO_BIG}\n  → at {at}"})
        assert stored(booked.h) == before


class TestAFigureAtTheLimit:
    async def test_is_taken_at_every_door_either_side_and_reads_back(self, start):
        h = start(fetch_quotes=priced_fetcher)
        for i, most in enumerate((MOST, -MOST)):
            # a strike either side, so no two of these are one structure
            held = holding(name=f"held {i}", entry=most, contracts=MOST, legs=legs("CALL", most, 8075 + i))
            id_ = await made(h, "/positions", held)
            assert (await send(h, "PATCH", f"/positions/{id_}", {"entry": most, "contracts": MOST}))[0] == 200
            await made(h, "/monitors", single(strike=8000 + i, threshold=most, compare="signed"))
            rule = await made(h, "/monitors", single(strike=8010 + i, compare="signed"))
            assert (await send(h, "PATCH", f"/monitors/{rule}", {"threshold": most}))[0] == 200
            span = signed("CALL", most, 8020 + i)
            await made(h, "/monitors", combo(name=f"span {i}", threshold=most, compare="signed", legs=span))
            over = {"name": f"added {i}", "entry": most, "contracts": MOST, "legs": legs("CALL", 8030 + i, 8075)}
            added = await send(h, "POST", "/spreads", spreads(over, {"threshold": most, "compare": "signed"}))
            assert added[0] == 201, added
            await reads_back(h)
            assert (await send(h, "POST", f"/positions/{id_}/close", {"exit": most}))[0] == 200
            assert (await send(h, "PATCH", f"/positions/{id_}", {"exit": most}))[0] == 200
            await reads_back(h)


class TestATotalEntry:
    async def wings(self, h: Harness, credit: float) -> str:
        """Two wings under one rule, of which only the calls have a rule of their own."""
        await made(h, "/positions", holding(name="calls", entry=credit))
        await made(h, "/positions", holding(name="puts", entry=1.5, legs=legs(*PUTS)))
        await made(h, "/monitors", combo(name="the calls"))
        return await made(h, "/monitors", combo(legs=[*signed(*CALLS), *signed(*PUTS)]))

    @pytest.mark.parametrize(("credit", "total"), [(-MOST, 1), (MOST, -1)])
    async def test_whose_worked_out_entry_is_past_the_limit_is_refused_writing_nothing(self, start, credit, total):
        h = start(fetch_quotes=priced_fetcher)
        span = await self.wings(h, credit)
        assert await send(h, "POST", f"/monitors/{span}/total-entry", {"entry": total}) == (
            422,
            {"detail": "cannot split a total: 'puts' would be left with an Entry past 1000000 either way"},
        )
        assert entries(h) == [("calls", credit), ("puts", 1.5)]

    async def test_whose_worked_out_entry_is_exactly_the_limit_is_written_and_reads_back(self, start):
        h = start(fetch_quotes=priced_fetcher)
        span = await self.wings(h, -MOST + 1)
        assert (await send(h, "POST", f"/monitors/{span}/total-entry", {"entry": 1}))[0] == 200
        assert entries(h) == [("calls", -MOST + 1), ("puts", MOST)]
        await reads_back(h)

    async def test_over_a_wing_whose_stored_credit_is_past_the_limit_names_that_wing(self, start):
        h = start(fetch_quotes=priced_fetcher)
        span = await self.wings(h, 4)
        h.db.execute("update positions set entry = 1e305 where name = 'calls'")
        h.db.commit()
        assert await send(h, "POST", f"/monitors/{span}/total-entry", {"entry": 5}) == (
            422,
            {"detail": "cannot split a total: 'calls' is under this rule too, and its record cannot be read"},
        )
        assert entries(h) == [("calls", 1e305), ("puts", 1.5)]
