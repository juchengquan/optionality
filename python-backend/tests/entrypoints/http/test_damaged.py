"""One damaged holding or rule costs only itself, on all four reads of the book (#574). Port of
backend/src/entrypoints/http/damaged.test.ts.

Across routes rather than in each one's own suite, because the claim is about the four together: what
`hydrate.py` lets past, SOME read fails on, and it was never the same one. Each row here is a value only a
hand edit, a bad import or a damaged restore leaves, set the way those set it: by SQL.
"""

from datetime import datetime
from types import SimpleNamespace
from typing import Any

import pytest
from harness import Harness, json_body, priced_fetcher

EXPIRY = "2026-12-18"
SESSION = "2026-10-01T15:00:00+00:00"  # Thursday 11:00 New York
OVERNIGHT = "2026-10-02T05:26:06.299+00:00"  # Friday 01:26, where a holding is valued by another path
READS = ("/monitors", "/positions", "/positions/values", "/quotes")
LIMITED = "between -1000000 and 1000000"

type Rows = list[dict[str, Any]]


async def made(h: Harness, path: str, payload: Any) -> str:
    resp = await h.call(path, **json_body(payload))
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def book(h: Harness) -> SimpleNamespace:
    """Two spreads held, a rule on each one's short leg, and a rule of the whole condor's value over both."""

    async def holding(name: str, option_type: str, short: int, long: int) -> str:
        legs = [
            {"side": "short", "option_type": option_type, "strike": short},
            {"side": "long", "option_type": option_type, "strike": long},
        ]
        held = {"name": name, "strike_date": EXPIRY, "entry": 4, "opened_at": "2026-09-01", "legs": legs}
        return await made(h, "/positions", held)

    async def rule(option_type: str, strike: int) -> str:
        one = {"strike_date": EXPIRY, "option_type": option_type, "strike": strike}
        return await made(h, "/monitors", {**one, "field": "mid_price", "threshold": 9})

    condor = [(-1, "CALL", 8050), (1, "CALL", 8075), (-1, "PUT", 7100), (1, "PUT", 7075)]
    span = {
        "name": "span",
        "strike_date": EXPIRY,
        "threshold": 9,
        "legs": [{"sign": sign, "option_type": type_, "strike": strike} for sign, type_, strike in condor],
    }
    return SimpleNamespace(
        calls=await holding("calls", "CALL", 8050, 8075),
        puts=await holding("puts", "PUT", 7100, 7075),
        on_calls=await rule("CALL", 8050),
        on_puts=await rule("PUT", 7100),
        span=await made(h, "/monitors", span),
    )


async def reads(h: Harness) -> dict[str, Rows]:
    """The four reads, each of which must answer."""
    found = {}
    for path in READS:
        resp = await h.call(path)
        assert (path, resp.status_code) == (path, 200), resp.text
        found[path] = resp.json()
    return found


def by_id(rows: Rows, id_: str) -> dict[str, Any]:
    return next(r for r in rows if r["id"] == id_)


def has(row: dict[str, Any], **expected: Any) -> None:
    assert {k: row[k] for k in expected} == expected


def hurt(h: Harness, sql: str) -> None:
    h.db.execute(sql)
    h.db.commit()


class TestADamagedHolding:
    @pytest.mark.parametrize(
        ("damage", "why"),
        [
            ("created_at = 'garbage'", "created_at must be a time"),
            ("legs = 'null'", "legs must be a list"),
            (
                """legs = '[{"side":"short","option_type":"CALL","strike":1e999}]'""",
                f"legs[0].strike must be {LIMITED}",
            ),
            ("exit = 9e999", "exit must be a finite number or null"),
            ("entry = 1e308", f"entry must be {LIMITED}"),
            ("contracts = 1000000000000000000", f"contracts must be {LIMITED}"),
            ("contracts = 9223372036854775807", f"contracts must be {LIMITED}"),
        ],
    )
    async def test_is_listed_by_its_reason_and_everything_else_is_served(self, start, damage, why):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, f"update positions set {damage} where name = 'calls'")
        reason = f"position calls cannot be read: {why}"
        for now in (SESSION, OVERNIGHT):
            h.now = datetime.fromisoformat(now)
            found = await reads(h)
            for path in ("/positions", "/positions/values"):
                assert len(found[path]) == 2
                has(by_id(found[path], ids.calls), name="calls", legs=[], unreadable=reason)
                has(by_id(found[path], ids.puts), entry=4, contracts=1, unreadable=None)
            # 3.00 − 1.50, and what the credit of 4.00 has made of it
            has(by_id(found["/positions/values"], ids.puts), cost_to_close=1.5, pnl=250)
            has(by_id(found["/positions/values"], ids.calls), cost_to_close=None, valued_reason=reason)
            assert {m["id"] for m in found["/monitors"]} == {ids.on_calls, ids.on_puts, ids.span}
            has(by_id(found["/quotes"], ids.on_calls), watched=5)
            has(by_id(found["/quotes"], ids.on_puts), watched=3)
            has(by_id(found["/quotes"], ids.span), combo_value=-4.5)

    async def test_serves_no_count_a_reply_could_not_hold_exactly_and_any_other_as_it_is_stored(self, start):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, "update positions set contracts = 9223372036854775807 where name = 'calls'")
        has(by_id((await reads(h))["/positions"], ids.calls), contracts=None)
        hurt(h, "update positions set contracts = 1000001 where name = 'calls'")
        has(by_id((await reads(h))["/positions"], ids.calls), contracts=1000001)

    @pytest.mark.parametrize(
        ("damage", "why"),
        [
            ("exit = 9e999", "exit must be a finite number or null"),
            ("exit = 'abc'", "exit must be a number or null"),
            ("created_at = 'garbage'", "created_at must be a time"),
        ],
    )
    async def test_closed_is_listed_by_its_reason_too(self, start, damage, why):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        assert (await h.call(f"/positions/{ids.calls}/close", **json_body({"exit": 1}))).status_code == 200
        hurt(h, f"update positions set {damage} where name = 'calls'")
        found = await reads(h)
        has(
            by_id(found["/positions"], ids.calls),
            name="calls",
            closed_on="2026-10-02",
            realized_points=None,
            unreadable=f"position calls cannot be read: {why}",
        )
        assert [(p["id"], p["cost_to_close"]) for p in found["/positions/values"]] == [(ids.puts, 1.5)]
        # the close switched off the two rules it took
        assert [q["id"] for q in found["/quotes"]] == [ids.on_puts]

    @pytest.mark.parametrize("stored", ["legs = '[]'", "qty_corrected_at = 'garbage'", "contracts = 0"])
    async def test_but_not_one_that_reads_as_it_always_did(self, start, stored):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, f"update positions set {stored} where name = 'calls'")
        found = await reads(h)
        for path in ("/positions", "/positions/values"):
            has(by_id(found[path], ids.calls), unreadable=None)
        # ...its history too, which is where a corrected time is said: one that is no time is not said
        history = await h.call(f"/positions/{ids.calls}/samples")
        assert (history.status_code, history.json()["qty_corrected_at"]) == (200, None)

    async def test_nor_one_closed_on_a_day_that_is_no_date(self, start):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, "update positions set closed_on = 'garbage', exit = 1 where name = 'calls'")
        has(by_id((await reads(h))["/positions"], ids.calls), closed_on="garbage", unreadable=None, realized_points=3)


ORPHAN = f"""insert into monitors
  (id, code, strike_date, option_type, strike, field, threshold, legs, enabled, triggered, created_at)
  values ('orphan', 'orphan', '{EXPIRY}', 'CMB', 0, 'mid_price', 2, '[{{"sign":2}}]', 1, 0,
          '2026-09-01 00:00:00.000000')"""

ONLY_DAMAGED = f"""insert into monitors
  (id, code, strike_date, option_type, strike, field, threshold, enabled, triggered, created_at)
  values ('m', 'US.SPXW261218C8050000', '{EXPIRY}', 'CALL', 8050, 'mid_price', 9e999, 1, 0,
          '2026-09-01 00:00:00.000000')"""


class TestADamagedRule:
    @pytest.mark.parametrize(
        ("which", "damage", "why", "served"),
        [
            (
                "span",
                """legs = '[{"sign":2,"option_type":"CALL","strike":8050}]'""",
                "legs[0].sign must be 1 or -1",
                {"legs": [{"sign": 2, "option_type": "CALL", "strike": 8050}]},
            ),
            ("on_calls", "threshold = 9e999", f"threshold must be {LIMITED}", {"threshold": None}),
            ("on_calls", "threshold = 1e300", f"threshold must be {LIMITED}", {"threshold": 1e300}),
            ("on_calls", "created_at = 'garbage'", "created_at must be a time", {"created_at": None}),
            ("on_calls", "strike = -9e999", f"strike must be {LIMITED}", {"strike": None}),
            (
                "span",
                """legs = '[{"sign":1,"option_type":"CALL","strike":1e999}]'""",
                f"legs[0].strike must be {LIMITED}",
                {"legs": []},
            ),
            ("span", "legs = '{not json'", "legs must be JSON", {"legs": []}),
            ("span", "legs = 1000000000000000000", "legs must be a list", {"legs": []}),
            ("on_calls", "strike_date = 'garbage'", "strike_date must be a date", {"strike_date": "garbage"}),
            ("on_calls", "last_alarm_at = 'garbage'", "last_alarm_at must be a time or null", {}),
            ("on_calls", "scope = x'01'", "scope must be text or null", {"scope": None}),
        ],
    )
    async def test_is_listed_with_what_can_be_sent_and_left_out_of_the_prices(
        self, start, caplog, which, damage, why, served
    ):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, f"update monitors set {damage} where id = '{vars(ids)[which]}'")
        found = await reads(h)
        assert len(found["/monitors"]) == 3
        has(by_id(found["/monitors"], vars(ids)[which]), enabled=True, **served)
        has(by_id(found["/monitors"], ids.on_puts), threshold=9, strike=7100)

        assert {q["id"] for q in found["/quotes"]} == {ids.on_calls, ids.on_puts, ids.span} - {vars(ids)[which]}
        has(by_id(found["/quotes"], ids.on_puts), watched=3)
        # both holdings, valued as ever
        assert sorted(p["cost_to_close"] for p in found["/positions/values"]) == [1.5, 3]

        # said in the log, with the reader's words, by the name of the rule
        code = "span" if which == "span" else "US.SPXW261218C8050000"
        said = [(r.getMessage(), str(r.exc_info[1])) for r in caplog.records if r.levelname == "WARNING"]
        assert said == [(f"cannot read monitor {code}:", f"monitor {code} cannot be read: {why}")]

    @pytest.mark.parametrize(
        ("stored", "served"),
        [("last_value = 9e999", "last_value"), ("last_checked_at = 'garbage'", "last_checked_at")],
    )
    async def test_is_none_for_a_figure_the_next_sweep_writes_over(self, start, caplog, stored, served):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, f"update monitors set {stored} where id = '{ids.on_calls}'")
        found = await reads(h)
        has(by_id(found["/monitors"], ids.on_calls), **{served: None})
        assert len(found["/quotes"]) == 3
        assert [r for r in caplog.records if r.levelname == "WARNING"] == []

    async def test_asks_the_provider_nothing_where_every_rule_is_damaged(self, start):
        asked = []

        async def counting(codes):
            asked.append(codes)
            return await priced_fetcher(codes)

        h = start(fetch_quotes=counting)
        hurt(h, ONLY_DAMAGED)
        resp = await h.call("/quotes")
        assert (resp.status_code, resp.json(), asked) == (200, [], [])

    async def test_stops_no_holding_beside_it_being_recorded_closed_or_deleted(self, start):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        # linked to nothing, so each of the three looks at it for a holding it may have been watching
        hurt(h, ORPHAN)
        leg = {"side": "long", "option_type": "CALL", "strike": 8200}
        await made(h, "/positions", {"name": "third", "strike_date": EXPIRY, "legs": [leg]})
        rule = {"strike_date": EXPIRY, "option_type": "CALL", "strike": 8200, "threshold": 0.2}
        await made(h, "/monitors", rule)
        assert (await h.call(f"/positions/{ids.calls}/close", **json_body({}))).status_code == 200
        assert (await h.call(f"/positions/{ids.puts}", method="DELETE")).status_code == 204

    async def test_is_still_switched_off_and_answered_for_by_a_patch(self, start):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, f"update monitors set threshold = 9e999 where id = '{ids.on_calls}'")

        async def patch(payload):
            return await h.call(f"/monitors/{ids.on_calls}", **{**json_body(payload), "method": "PATCH"})

        muted = await patch({"enabled": False})
        assert muted.status_code == 200
        has(muted.json(), enabled=False, threshold=None)
        # ...and mended, by typing what it should have been
        mended = await patch({"enabled": True, "threshold": 8})
        assert mended.status_code == 200
        has(mended.json(), enabled=True, threshold=8)
        assert len((await reads(h))["/quotes"]) == 3

    @pytest.mark.parametrize("stored", ["9e999", "-9e999", "'garbage'", "''", "x'0102'", "x''"])
    async def test_is_switched_off_by_hand_whatever_its_threshold_one_nobody_typed_being_nobody_s_to_refuse(
        self, start, stored
    ):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, f"update monitors set threshold = {stored} where id = '{ids.on_calls}'")
        muted = await h.call(f"/monitors/{ids.on_calls}", **{**json_body({"enabled": False}), "method": "PATCH"})
        assert muted.status_code == 200, muted.text
        has(muted.json(), enabled=False, disabled_reason="manual", threshold=None)


class TestTextThatIsNotUtf8:
    async def test_is_served_with_the_replacement_character_and_nothing_else_is_written_over(self, start):
        # `sqlite3` raised while fetching it, so one such value failed all four reads and the sweep
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        hurt(h, f"update monitors set scope = cast(x'61ff62' as text) where id = '{ids.on_calls}'")
        hurt(h, f"update positions set strategy = cast(x'63e28264' as text) where id = '{ids.calls}'")
        found = await reads(h)
        has(by_id(found["/monitors"], ids.on_calls), scope="a\ufffdb")
        has(by_id(found["/positions"], ids.calls), strategy="c\ufffdd", unreadable=None)

        # a change to another column leaves what is stored in this one exactly as it is
        rule = await h.call(f"/monitors/{ids.on_calls}", **{**json_body({"threshold": 8}), "method": "PATCH"})
        held = await h.call(f"/positions/{ids.calls}", **{**json_body({"entry": 5}), "method": "PATCH"})
        assert (rule.status_code, held.status_code) == (200, 200)
        kept = [
            h.db.execute(f"select hex({c}) from {t} where id = ?", (i,)).fetchone()[0]
            for t, c, i in (("monitors", "scope", ids.on_calls), ("positions", "strategy", ids.calls))
        ]
        assert kept == ["61FF62", "63E28264"]


class TestAnEntryTooSmallForAShare:
    async def test_leaves_the_book_answering_with_no_share_captured(self, start):
        # 5e-324 is the smallest number there is, and no limit refuses one: the share of it is infinite
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        leg = {"side": "short", "option_type": "CALL", "strike": 8050}
        tiny = await made(h, "/positions", {"name": "tiny", "strike_date": EXPIRY, "entry": 5e-324, "legs": [leg]})
        found = await reads(h)
        has(by_id(found["/positions/values"], tiny), entry=5e-324, cost_to_close=5, captured=None)
        has(by_id(found["/positions/values"], ids.puts), captured=0.625)


class TestAnyColumnOfEitherTable:
    @pytest.mark.parametrize("table", ["monitors", "positions"])
    async def test_may_hold_bytes_text_of_any_kind_or_an_infinity_and_the_four_still_answer(self, start, table):
        h = start(fetch_quotes=priced_fetcher)
        ids = await book(h)
        columns = [column[1] for column in h.db.execute(f"pragma table_info({table})").fetchall()]
        id_, healthy = (ids.on_calls, ids.on_puts) if table == "monitors" else (ids.calls, ids.puts)
        listed = ("/monitors", "/quotes") if table == "monitors" else ("/positions", "/positions/values")
        # the id names the row; nothing else is left out, so a column added later is asked about too
        for column in (c for c in columns if c != "id"):
            for damage in ("x'0102'", "'garbage'", "9e999", "cast(x'ff' as text)"):
                h.db.execute("savepoint one")
                h.db.execute(f"update {table} set {column} = {damage} where id = ?", (id_,))
                found = await reads(h)
                for path in listed:
                    assert by_id(found[path], healthy), f"{column} = {damage} on {path}"
                assert (len(found["/monitors"]), len(found["/positions"])) == (3, 2)
                h.db.execute("rollback to one")
                h.db.execute("release one")
