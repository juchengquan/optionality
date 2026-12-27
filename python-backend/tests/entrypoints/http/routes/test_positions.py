"""`/positions`. Port of backend/src/entrypoints/http/routes/positions.test.ts.

Every test comes across, each creating what it needs through the routes as the TypeScript's do. What
only the Python can get wrong is at the end: the TypeScript parses every answer through its zod schema,
which REFUSES what does not fit, where pydantic left to its defaults coerces it; zod's `.optional()`
refuses a null a PATCH might send; and the legs a holding stores are written as JSON.stringify writes
them, because both backends write one file.
"""

import json
import math
from datetime import UTC, datetime

import pytest
from harness import json_body, priced_fetcher
from optionality.contract import build_spx_code, parse_spx_code
from optionality.quote import Batch

from optionality_backend.db.queries import insert_position

EXPIRY = "2026-12-18"
CONDOR_LEGS = [
    {"side": "short", "option_type": "CALL", "strike": 8050},
    {"side": "long", "option_type": "CALL", "strike": 8075},
    {"side": "short", "option_type": "PUT", "strike": 7100},
    {"side": "long", "option_type": "PUT", "strike": 7075},
]


def condor(**over):
    return {
        "name": "1016_IC",
        "strategy": "iron_condor",
        "strike_date": EXPIRY,
        "contracts": 1,
        "entry": 3.0,
        "legs": CONDOR_LEGS,
        **over,
    }


def start_with(start, fetch_quotes=priced_fetcher):
    return start(fetch_quotes=fetch_quotes)


async def post(h, payload):
    return await h.call("/positions", **json_body(payload))


async def patch(h, id_, payload):
    return await h.call(f"/positions/{id_}", **{**json_body(payload), "method": "PATCH"})


async def delete(h, id_):
    return await h.call(f"/positions/{id_}", method="DELETE")


def links(h, monitor_id):
    """The links a monitor has, and the scope it was given."""
    ids = [
        r[0]
        for r in h.db.execute(
            "select position_id from monitor_positions where monitor_id = ? order by position_id", (monitor_id,)
        )
    ]
    row = h.db.execute("select scope from monitors where id = ?", (monitor_id,)).fetchone()
    return ids, (row[0] if row else None)


def created201(resp):
    """The id of what a 201 created, failing with the body when it was not one."""
    data = resp.json()
    assert resp.status_code == 201, json.dumps(data)
    return data["id"]


async def make_monitor(h, **over):
    return created201(
        await h.call(
            "/monitors", **json_body({"field": "option_delta", "threshold": 0.2, "direction": "above", **over})
        )
    )


async def make_position(h, name, strike_date, legs):
    return created201(await post(h, {"name": name, "strike_date": strike_date, "legs": legs}))


def leg_codes():
    return [build_spx_code(EXPIRY, leg["option_type"], leg["strike"]) for leg in CONDOR_LEGS]


def flat(v):
    return {c: v for c in leg_codes()}


class TestWhatVolDidToAHoldingOverItsOwnSamples:
    """The route reads history, which no other route does: every figure elsewhere comes from one live
    batch. It is a separate request from `/quotes` on purpose — the dashboard polls that every 15
    seconds per open tab, and this changes once a market day (ADR 0011)."""

    @staticmethod
    def sample(h, id_, on, dte, iv, vega):
        # observed at that day's 16:00 New York: a regular session's price, the only kind a gap is
        # measured from (#416)
        h.db.execute(
            """insert into position_samples
                 (position_id, observed_on, dte, cost_to_close, legs_iv, legs_vega, observed_at)
               values (?, ?, ?, 3.0, ?, ?, ?)""",
            (
                id_,
                on,
                dte,
                None if iv is None else json.dumps(iv),
                None if vega is None else json.dumps(vega),
                f"{on} 20:00:00.000000",
            ),
        )

    async def test_measures_the_vol_move_from_the_day_it_was_opened(self, start):
        h = start_with(start)
        id_ = created201(await post(h, condor(opened_at="2026-10-06")))
        sc = leg_codes()[0]
        self.sample(h, id_, "2026-10-06", 45, flat(10), flat(4))
        self.sample(h, id_, "2026-10-07", 44, {**flat(10), sc: 11}, flat(4))

        resp = await h.call(f"/positions/{id_}/vol")
        assert resp.status_code == 200
        # the 8050 call is SOLD, so a point on its vol costs its vega to buy back
        # and the gap it splits, at that same close (#333): 3.00 to close against 3.00 x sqrt(44 / 73)
        # on pace, so the rest is what is left of it once vol's 4 is taken out
        gap = 3.0 - 3.0 * math.sqrt(44 / 73)
        assert resp.json() == {
            "vol": 4,
            "from": "2026-10-06",
            "to": "2026-10-07",
            "days": 1,
            "reason": None,
            "at": "2026-10-07",
            "timing": "close",
            "gap": gap,
            "gap_reason": None,
            "rest": gap - 4,
            # the legs' flat vegas cancel: no cover, and why
            "vega": 0,
            "cover": None,
            "cover_reason": "its legs' vegas cancel out, so no move in vol would cover the gap",
        }

    async def test_says_so_plainly_when_there_is_no_baseline_rather_than_guessing_one(self, start):
        # the live condor's case, and the shape every Position declared after the fact is in
        h = start_with(start)
        id_ = created201(await post(h, condor(opened_at="2026-10-06")))
        self.sample(h, id_, "2026-10-12", 39, flat(10), flat(4))
        self.sample(h, id_, "2026-10-13", 38, flat(11), flat(4))

        resp = await h.call(f"/positions/{id_}/vol")
        assert resp.status_code == 200
        got = resp.json()
        assert {k: got[k] for k in ("vol", "from", "to", "days", "rest", "at")} == {
            "vol": None,
            "from": None,
            "to": None,
            "days": None,
            "rest": None,
            "at": "2026-10-13",
        }
        # and says why, in the service's words, for the dashboard to say as they are (#333)
        assert got["reason"] == (
            "its samples begin on 20261012, not on 20261006 when it was Opened: the vol it was sold at was never recorded"
        )

    async def test_survives_a_sample_whose_stored_reading_is_not_a_number(self, start):
        # The route's own comment promises "a corrupt map costs the figure, never the request", and only
        # unparseable TEXT was covered. A map that parses but holds a string gave vol: NaN, and the
        # output schema REJECTS NaN — so the request answered 500 instead of a null figure. Found by a
        # code review; the 500 path had no test at all.
        h = start_with(start)
        id_ = created201(await post(h, condor(opened_at="2026-10-06")))
        sc = leg_codes()[0]
        self.sample(h, id_, "2026-10-06", 45, {**flat(10), sc: "not a number"}, flat(4))

        resp = await h.call(f"/positions/{id_}/vol")
        assert resp.status_code == 200, "a figure it cannot compute is not a server error"
        assert resp.json()["vol"] is None

    async def test_survives_a_sample_whose_stored_reading_is_a_json_null(self, start):
        # how a bad OpenD field actually lands: Number() of it is NaN, and JSON.stringify writes NaN as
        # null. The writer now rejects it, so this is the reader holding the line for rows already
        # stored that way.
        h = start_with(start)
        id_ = created201(await post(h, condor(opened_at="2026-10-06")))
        sc = leg_codes()[0]
        self.sample(h, id_, "2026-10-06", 45, {**flat(10), sc: None}, flat(4))

        resp = await h.call(f"/positions/{id_}/vol")
        assert resp.status_code == 200
        assert resp.json()["vol"] is None

    async def test_is_404_for_a_position_that_does_not_exist(self, start):
        h = start_with(start)
        assert (await h.call("/positions/nope/vol")).status_code == 404

    async def test_survives_a_sample_whose_stored_json_will_not_parse(self, start):
        # the maps are written by the sweeper and read here; a corrupt one should cost the figure, never
        # the request. Nothing else on the dashboard would load if this threw.
        h = start_with(start)
        id_ = created201(await post(h, condor(opened_at="2026-10-06")))
        h.db.execute(
            """insert into position_samples (position_id, observed_on, dte, cost_to_close, legs_iv, legs_vega)
               values (?, '2026-10-06', 45, 3.0, '{not json', null)""",
            (id_,),
        )

        resp = await h.call(f"/positions/{id_}/vol")
        assert resp.status_code == 200
        assert resp.json()["vol"] is None


class TestAHoldingsDailySamples:
    """Stored history and nothing live (#295): the Provider throws once the holding is made, so a samples
    route that asked it anything would fail rather than pass."""

    @staticmethod
    def sample(h, id_, on, dte, cost, observed_at, iv=None, vega=None, delta=None, spx=None):
        h.db.execute(
            """insert into position_samples
                 (position_id, observed_on, dte, cost_to_close, legs_iv, legs_vega, legs_delta, observed_at, spx)
               values (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (id_, on, dte, cost, iv, vega, delta, observed_at, spx),
        )

    @staticmethod
    async def made(start, **over):
        state = {"open": True}

        async def fetch(codes):
            if not state["open"]:
                raise RuntimeError("the samples asked the Provider")
            return [{"code": c} for c in codes]

        h = start_with(start, fetch)
        id_ = created201(await post(h, condor(**over)))
        state["open"] = False
        return h, id_

    async def test_serves_each_days_figures_its_on_pace_and_whether_it_was_a_close(self, start):
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=3)
        self.sample(
            h, id_, "2026-10-06", 73, 2.9, "2026-10-06 20:00:00.000000",
            json.dumps(flat(14.5)), json.dumps(flat(4.25)), json.dumps(flat(0.2)), 6612.5,
        )  # fmt: skip
        self.sample(h, id_, "2026-10-07", 72, 2.75, "2026-10-08 00:30:00.000000")
        self.sample(h, id_, "2026-10-08", 71, 2.5, None)

        resp = await h.call(f"/positions/{id_}/samples")
        assert resp.status_code == 200
        data = resp.json()
        assert data["levels"] == {"dte_at_open": 73, "target": 1.5, "stop": 6, "target_dte": 18, "manage_by_dte": 21}
        assert data["samples"] == [
            {
                "observed_on": "2026-10-06", "observed_at": "2026-10-07 04:00:00+08:00", "timing": "close",
                "dte": 73, "cost_to_close": 2.9, "on_pace": 3, "spx": 6612.5, "before_correction": False,
                "legs_iv": flat(14.5), "legs_vega": flat(4.25), "legs_delta": flat(0.2),
            },
            {
                "observed_on": "2026-10-07", "observed_at": "2026-10-08 08:30:00+08:00", "timing": "after-close",
                # a price read outside a regular session is served as none (#416): the burndown plots closes
                "dte": 72, "cost_to_close": None, "on_pace": 3 * math.sqrt(72 / 73), "spx": None, "before_correction": False,
                "legs_iv": None, "legs_vega": None, "legs_delta": None,
            },
            {
                "observed_on": "2026-10-08", "observed_at": None, "timing": "unrecorded",
                "dte": 71, "cost_to_close": None, "on_pace": 3 * math.sqrt(71 / 73), "spx": None, "before_correction": False,
                "legs_iv": None, "legs_vega": None, "legs_delta": None,
            },
        ]  # fmt: skip

    async def test_places_no_strike_against_a_days_spx_the_strike_strip_reads_todays_from_values(self, start):
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=3)
        self.sample(
            h, id_, "2026-10-06", 73, 2.9, "2026-10-06 20:00:00.000000",
            iv=json.dumps(flat(14.5)), delta=json.dumps(flat(0.2)), spx=6612.5,
        )  # fmt: skip
        samples = (await h.call(f"/positions/{id_}/samples")).json()["samples"]
        assert samples[0]["spx"] == 6612.5
        assert "short_strikes" not in samples[0]

    async def test_serves_the_planned_decay_at_every_dte_from_the_open_to_expiry(self, start):
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=3)
        plan = (await h.call(f"/positions/{id_}/samples")).json()["plan"]
        assert len(plan) == 74
        assert plan[0] == {"dte": 73, "on_pace": 3}
        assert plan[73 - 21] == {"dte": 21, "on_pace": 3 * math.sqrt(21 / 73)}
        assert plan[73] == {"dte": 0, "on_pace": 0}

    async def test_serves_no_schedule_and_no_plan_for_a_holding_whose_opened_nobody_recorded(self, start):
        h, id_ = await self.made(start, entry=3)
        self.sample(h, id_, "2026-10-06", 73, 2.9, "2026-10-06 20:00:00.000000")
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert data["levels"] is None
        assert data["plan"] == []
        assert data["samples"][0]["on_pace"] is None
        assert data["samples"][0]["cost_to_close"] == 2.9

    async def test_serves_a_debits_schedule_with_no_target_or_stop_and_its_signed_decay(self, start):
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=-2)
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert data["levels"] == {
            "dte_at_open": 73, "target": None, "stop": None, "target_dte": None, "manage_by_dte": 21,
        }  # fmt: skip
        assert data["plan"][0] == {"dte": 73, "on_pace": -2}

    async def test_serves_nothing_after_a_backdated_close_and_deletes_nothing(self, start):
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=3)
        self.sample(h, id_, "2026-10-06", 73, 2.9, "2026-10-06 20:00:00.000000")
        self.sample(h, id_, "2026-10-07", 72, 2.8, "2026-10-07 20:00:00.000000")
        h.db.execute("update positions set closed_on = '2026-10-06', exit = 2.9 where id = ?", (id_,))
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert [s["observed_on"] for s in data["samples"]] == ["2026-10-06"]
        assert h.db.execute("select count(*) from position_samples").fetchone()[0] == 2

    async def test_costs_a_corrupt_map_its_own_figure_never_the_request(self, start):
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=3)
        sc = leg_codes()[0]
        self.sample(
            h, id_, "2026-10-06", 73, 2.9, "2026-10-06 20:00:00.000000",
            "{not json", json.dumps({**flat(4), sc: "four"}), json.dumps([0.2]),
        )  # fmt: skip
        resp = await h.call(f"/positions/{id_}/samples")
        assert resp.status_code == 200
        s = resp.json()["samples"][0]
        assert [s["legs_iv"], s["legs_vega"], s["legs_delta"]] == [None, None, None]

    async def test_costs_a_stamp_it_cannot_read_its_own_timing_never_the_request(self, start):
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=3)
        self.sample(h, id_, "2026-10-06", 73, 2.9, "2026-10-06T20:00:00Z")
        self.sample(h, id_, "2026-10-07", 72, 2.8, "garbage")
        resp = await h.call(f"/positions/{id_}/samples")
        assert resp.status_code == 200
        assert [[s["timing"], s["observed_at"]] for s in resp.json()["samples"]] == [
            ["unrecorded", None],
            ["unrecorded", None],
        ]

    async def test_costs_a_reading_too_large_for_a_double_its_map_never_the_request(self, start):
        # JSON.parse reads 1e400 as Infinity; Python reads an integer that long exactly, and math.isfinite
        # of it overflows
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=3)
        sc = leg_codes()[0]
        self.sample(h, id_, "2026-10-06", 73, 2.9, "2026-10-06 20:00:00.000000", f'{{"{sc}": 1{"0" * 400}}}')
        resp = await h.call(f"/positions/{id_}/samples")
        assert resp.status_code == 200
        assert resp.json()["samples"][0]["legs_iv"] is None

    async def test_answers_an_empty_history_for_a_holding_never_sampled(self, start):
        h, id_ = await self.made(start, opened_at="2026-10-06", entry=3)
        assert (await h.call(f"/positions/{id_}/samples")).json()["samples"] == []

    async def test_is_404_for_a_holding_that_does_not_exist(self, start):
        h = start_with(start)
        assert (await h.call("/positions/nope/samples")).status_code == 404


class TestTheDaysItsContractsWereWatchedBeforeItWasEntered:
    """#402: the watch history of exactly the holding's contracts, before Opened, as its Cost to close."""

    @staticmethod
    def watched(h, codes, on, dte, mids, at, iv=None, spx=None):
        h.db.execute(
            """insert into watch_samples (contracts, observed_on, dte, legs_mid, legs_iv, observed_at, spx)
               values (?, ?, ?, ?, ?, ?, ?)""",
            (
                ",".join(sorted(codes)),
                on,
                dte,
                None if mids is None else json.dumps(dict(zip(codes, mids, strict=True))),
                None if iv is None else json.dumps(dict.fromkeys(codes, iv)),
                at,
                spx,
            ),
        )

    @staticmethod
    def codes():
        return [build_spx_code(EXPIRY, leg["option_type"], leg["strike"]) for leg in CONDOR_LEGS]

    async def test_serves_the_watch_days_before_opened_valued_as_the_holdings_cost_to_close_by_side(self, start):
        h, id_ = await TestAHoldingsDailySamples.made(start, opened_at="2026-10-06", entry=3)
        codes = self.codes()
        # short 8050C and 7100P, long 8075C and 7075P: 2.0 - 1.0 + 1.5 - 0.5 = 2.00 to close
        self.watched(h, codes, "2026-10-02", 77, [2, 1, 1.5, 0.5], "2026-10-02 20:14:00.000000", iv=14, spx=6600)
        self.watched(h, codes, "2026-10-03", 76, None, "2026-10-03 14:00:00.000000")
        # the day it was entered is the holding's own, and after it too
        self.watched(h, codes, "2026-10-06", 73, [9, 1, 1, 1], "2026-10-06 20:00:00.000000")
        self.watched(h, codes, "2026-10-07", 72, [9, 1, 1, 1], "2026-10-07 20:00:00.000000")
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert data["samples"] == []
        assert data["before_entry"] == [
            {
                "observed_on": "2026-10-02", "observed_at": "2026-10-03 04:14:00+08:00", "timing": "close",
                "dte": 77, "cost_to_close": 2, "on_pace": None, "legs_iv": dict.fromkeys(codes, 14),
                "legs_vega": None, "legs_delta": None, "spx": 6600, "before_correction": False,
            },
            {
                "observed_on": "2026-10-03", "observed_at": "2026-10-03 22:00:00+08:00", "timing": "close",
                "dte": 76, "cost_to_close": None, "on_pace": None, "legs_iv": None, "legs_vega": None,
                "legs_delta": None, "spx": None, "before_correction": False,
            },
        ]  # fmt: skip

    async def test_reads_them_by_contracts_alone_another_structures_history_is_not_this_holdings(self, start):
        h, id_ = await TestAHoldingsDailySamples.made(start, opened_at="2026-10-06", entry=3)
        self.watched(h, self.codes()[:2], "2026-10-02", 77, [2, 1], "2026-10-02 20:14:00.000000")
        assert (await h.call(f"/positions/{id_}/samples")).json()["before_entry"] == []

    async def test_ends_them_at_the_day_it_was_recorded_where_nobody_said_when_it_was_opened(self, start):
        # the harness's clock: recorded 2026-10-02 in New York
        h, id_ = await TestAHoldingsDailySamples.made(start, entry=3)
        self.watched(h, self.codes(), "2026-10-01", 78, [2, 1, 1.5, 0.5], "2026-10-01 20:14:00.000000")
        self.watched(h, self.codes(), "2026-10-02", 77, [2, 1, 1.5, 0.5], "2026-10-02 20:14:00.000000")
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert [s["observed_on"] for s in data["before_entry"]] == ["2026-10-01"]

    async def test_ends_them_at_new_yorks_day_it_was_recorded_not_utcs(self, start):
        h, id_ = await TestAHoldingsDailySamples.made(start, entry=3)
        # 02:00 UTC on the 3rd is 22:00 New York on the 2nd: the 2nd is its first day, the 1st is before
        h.db.execute("update positions set created_at = '2026-10-03 02:00:00.000000' where id = ?", (id_,))
        self.watched(h, self.codes(), "2026-10-01", 78, [2, 1, 1.5, 0.5], "2026-10-01 20:14:00.000000")
        self.watched(h, self.codes(), "2026-10-02", 77, [2, 1, 1.5, 0.5], "2026-10-02 20:14:00.000000")
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert [s["observed_on"] for s in data["before_entry"]] == ["2026-10-01"]

    async def test_serves_the_entry_days_watched_close_where_its_own_row_that_day_has_no_cost(self, start):
        h, id_ = await TestAHoldingsDailySamples.made(start, opened_at="2026-10-06", entry=3)
        h.db.execute(
            """insert into position_samples (position_id, observed_on, dte, cost_to_close, observed_at)
               values (?, '2026-10-06', 73, null, '2026-10-07 01:00:00.000000')""",
            (id_,),
        )
        self.watched(h, self.codes(), "2026-10-06", 73, [2, 1, 1.5, 0.5], "2026-10-06 20:14:00.000000", spx=6600)
        data = (await h.call(f"/positions/{id_}/samples")).json()
        entry = data["entry_close"]
        assert {k: entry[k] for k in ("observed_on", "timing", "dte", "cost_to_close", "on_pace", "spx")} == {
            "observed_on": "2026-10-06", "timing": "close", "dte": 73, "cost_to_close": 2, "on_pace": None, "spx": 6600,
        }  # fmt: skip
        assert [(s["observed_on"], s["cost_to_close"]) for s in data["samples"]] == [("2026-10-06", None)]
        assert data["before_entry"] == []

    async def test_serves_no_entry_day_close_where_its_own_row_has_a_cost_or_the_watch_day_none(self, start):
        h, id_ = await TestAHoldingsDailySamples.made(start, opened_at="2026-10-06", entry=3)
        self.watched(h, self.codes(), "2026-10-06", 73, [2, 1, 1.5, 0.5], "2026-10-06 20:14:00.000000")
        TestAHoldingsDailySamples.sample(h, id_, "2026-10-06", 73, 2.9, "2026-10-06 20:00:00.000000")
        assert (await h.call(f"/positions/{id_}/samples")).json()["entry_close"] is None
        h.db.execute("update position_samples set cost_to_close = null where position_id = ?", (id_,))
        h.db.execute("update watch_samples set legs_mid = null")
        assert (await h.call(f"/positions/{id_}/samples")).json()["entry_close"] is None

    async def test_leaves_the_holdings_own_samples_and_the_pace_read_from_them_as_they_were(self, start):
        h, id_ = await TestAHoldingsDailySamples.made(start, opened_at="2026-10-06", entry=3)
        self.watched(h, self.codes(), "2026-10-02", 77, [2, 1, 1.5, 0.5], "2026-10-02 20:14:00.000000")
        TestAHoldingsDailySamples.sample(h, id_, "2026-10-06", 73, 2.9, "2026-10-06 20:00:00.000000")
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert [s["observed_on"] for s in data["samples"]] == ["2026-10-06"]


PUT_SPREAD = [
    {"side": "short", "option_type": "PUT", "strike": 7100},
    {"side": "long", "option_type": "PUT", "strike": 7075},
]
FAR_PUT_SPREAD = [
    {"side": "short", "option_type": "PUT", "strike": 6000},
    {"side": "long", "option_type": "PUT", "strike": 5950},
]


class TestThePayoffAtExpiry:
    """At expiry only, so it needs the legs, the Entry and the count and nothing else (ADR 0023): neither
    form may ask the Provider anything. The Provider here prices what a creation probe asks, and is then
    told to refuse, so a payoff that reached it would fail rather than pass (#291)."""

    @staticmethod
    def watching():
        state = {"open": True, "asked": []}

        async def fetch(codes):
            if not state["open"]:
                state["asked"].append(codes)
                raise RuntimeError("the payoff asked the Provider")
            return [{"code": c} for c in codes]

        return state, fetch

    async def test_draws_a_holdings_from_its_legs_its_entry_and_its_count_asking_the_provider_nothing(self, start):
        state, fetch = self.watching()
        h = start_with(start, fetch)
        id_ = created201(await post(h, condor(entry=3, contracts=2)))
        state["open"] = False
        resp = await h.call(f"/positions/{id_}/payoff")
        assert resp.status_code == 200
        assert resp.json() == {
            "at_strikes": [
                {"spx": 7075, "pnl": -44},
                {"spx": 7100, "pnl": 6},
                {"spx": 8050, "pnl": 6},
                {"spx": 8075, "pnl": -44},
            ],
            "slope_below": 0,
            "slope_above": 0,
            "breakevens": [7097, 8053],
            "max_profit": 6,
            "max_loss": -44,
        }
        assert state["asked"] == []

    async def test_draws_a_closed_holdings_too(self, start):
        state, fetch = self.watching()
        h = start_with(start, fetch)
        id_ = created201(await post(h, condor()))
        assert (await h.call(f"/positions/{id_}/close", **json_body({"exit": 1}))).status_code == 200
        state["open"] = False
        assert (await h.call(f"/positions/{id_}/payoff")).status_code == 200

    async def test_is_404_for_a_holding_that_does_not_exist(self, start):
        h = start_with(start)
        assert (await h.call("/positions/nope/payoff")).status_code == 404

    async def test_refuses_a_holding_with_no_entry(self, start):
        state, fetch = self.watching()
        h = start_with(start, fetch)
        id_ = created201(await post(h, condor(entry=None)))
        state["open"] = False
        resp = await h.call(f"/positions/{id_}/payoff")
        assert resp.status_code == 422
        assert resp.json()["detail"] == "position '1016_IC' has no entry: record what was taken in to draw its payoff"

    async def test_draws_draft_legs_for_an_entry_writing_nothing_and_asking_the_provider_nothing(self, start):
        state, fetch = self.watching()
        h = start_with(start, fetch)
        state["open"] = False
        before = h.db.execute("select count(*) from positions").fetchone()[0]
        resp = await h.call("/positions/payoff", **json_body({"legs": PUT_SPREAD, "entry": 1.5}))
        assert resp.status_code == 200
        # one contract when the count is not given, as a holding is
        assert resp.json() == {
            "at_strikes": [{"spx": 7075, "pnl": -23.5}, {"spx": 7100, "pnl": 1.5}],
            "slope_below": 0,
            "slope_above": 0,
            "breakevens": [7098.5],
            "max_profit": 1.5,
            "max_loss": -23.5,
        }
        assert h.db.execute("select count(*) from positions").fetchone()[0] == before
        assert state["asked"] == []

    async def test_counts_draft_legs_across_the_contracts_given(self, start):
        h = start_with(start)
        resp = await h.call("/positions/payoff", **json_body({"legs": PUT_SPREAD, "entry": 1.5, "contracts": 3}))
        assert resp.json()["max_profit"] == 4.5

    @pytest.mark.parametrize("strike", [0, -7100])
    async def test_refuses_a_draft_leg_whose_strike_is_not_above_zero_in_zods_words(self, start, strike):
        h = start_with(start)
        legs = [{"side": "short", "option_type": "PUT", "strike": strike}]
        resp = await h.call("/positions/payoff", **json_body({"legs": legs, "entry": 1}))
        assert resp.status_code == 422
        assert resp.json()["detail"] == "✖ Too small: expected number to be >0\n  → at legs[0].strike"

    async def test_refuses_draft_legs_with_no_entry_or_none_at_all(self, start):
        h = start_with(start)
        assert (await h.call("/positions/payoff", **json_body({"legs": PUT_SPREAD}))).status_code == 422
        assert (await h.call("/positions/payoff", **json_body({"legs": [], "entry": 1}))).status_code == 422
        sold = [{"side": "sold", "option_type": "PUT", "strike": 7100}]
        assert (await h.call("/positions/payoff", **json_body({"legs": sold, "entry": 1}))).status_code == 422


class TestDeletingAHoldingFreesTheRulesItsContractsWereBlocking:
    """Reported from the live dashboard: adding an entry answered `409 position '1120_BS_7100' already
    exists`, on a rule whose row showed no positions at all beside a holding that had an entry and an
    opened date.

    The chain, as the live database recorded it. A condor held the two strikes, so the rule was linked
    to the condor with scope "leg". A put spread at those same strikes was added later and changed
    nothing, because only ORPHANS are considered. The condor was then deleted, and deleting a holding
    clears its links — so the rule lost the only one it had. Nothing recomputes a link outside a
    create, so it stayed orphaned, invisible to the holding that was now the unambiguous owner of its
    contracts. The dashboard then offered to create a holding whose name was already taken, and the 409
    was the server catching it.

    Re-adopting after a delete is safe by adopt_orphan_monitors's own design: it looks only at monitors
    with no link and only ever adds. "What you already have cannot be taken away by something you
    subsequently hold" — nor by something you subsequently drop.
    """

    @staticmethod
    async def holding_of(h, name, legs, entry):
        return await post(h, condor(name=name, legs=legs, entry=entry))

    @staticmethod
    async def spread_rule(h):
        resp = await h.call(
            "/monitors",
            **json_body(
                {
                    "name": "spread_rule",
                    "strike_date": EXPIRY,
                    "field": "mid_price",
                    "threshold": 1,
                    "direction": "above",
                    "legs": [
                        {"sign": -1, "option_type": "PUT", "strike": 7100},
                        {"sign": 1, "option_type": "PUT", "strike": 7075},
                    ],
                }
            ),
        )
        return resp.json()["id"]

    @staticmethod
    async def leg_rule(h):
        resp = await h.call(
            "/monitors",
            **json_body(
                {
                    "field": "option_delta",
                    "threshold": 0.2,
                    "strike_date": EXPIRY,
                    "option_type": "CALL",
                    "strike": 8050,
                    "direction": "above",
                }
            ),
        )
        return resp.json()["id"]

    @staticmethod
    async def whole_rule(h):
        resp = await h.call(
            "/monitors",
            **json_body(
                {
                    "name": "whole_rule",
                    "strike_date": EXPIRY,
                    "field": "mid_price",
                    "threshold": 1,
                    "direction": "above",
                    "legs": [
                        {
                            "sign": -1 if leg["side"] == "short" else 1,
                            "option_type": leg["option_type"],
                            "strike": leg["strike"],
                        }
                        for leg in CONDOR_LEGS
                    ],
                }
            ),
        )
        return resp.json()["id"]

    async def test_adopts_the_holding_left_behind_which_the_delete_had_orphaned_it_from(self, start):
        h = start_with(start)
        wide = created201(await self.holding_of(h, "wide", CONDOR_LEGS, 3.0))
        rid = await self.spread_rule(h)
        # the condor holds these strikes among others, so the rule watches part of it
        assert links(h, rid) == ([wide], "leg"), "linked to the wider holding"

        # the narrower holding arrives later and changes nothing: only orphans are considered
        narrow = created201(await self.holding_of(h, "narrow", PUT_SPREAD, 1.2))
        assert links(h, rid) == ([wide], "leg"), "still the wider one"

        # deleting the wider holding clears that link. Without re-adoption the rule is orphaned for
        # ever, beside a holding that now covers its contracts exactly.
        assert (await delete(h, wide)).status_code == 204
        assert links(h, rid) == ([narrow], "all")

    async def test_reports_the_holding_s_entry_afterwards_which_is_what_the_owner_could_not_see(self, start):
        h = start_with(start)
        wide = created201(await self.holding_of(h, "wide", CONDOR_LEGS, 3.0))
        rid = await self.spread_rule(h)
        created201(await self.holding_of(h, "narrow", PUT_SPREAD, 1.2))
        await delete(h, wide)

        rows = (await h.call("/quotes")).json()
        assert next(r for r in rows if r["id"] == rid)["entry"] == 1.2, "the entry the rule could not see"

    async def test_clears_the_scope_of_a_rule_left_holding_nothing_so_it_stops_claiming_one(self, start):
        # A rule's scope says HOW it covers its holding — "all" the whole thing, "leg" part of it.
        # Deleting the holding cleared the link and left the scope behind, so the live
        # US.SPXW261120C8200000 read scope "leg" while holding nothing at all. No figure derives from it
        # (every one guards on positions being non-empty), so this is truthfulness rather than a wrong
        # number — but a rule that says it watches part of something, beside an empty list of what, is
        # a thing a reader has to explain away.
        h = start_with(start)
        only = created201(await self.holding_of(h, "only", CONDOR_LEGS, 3.0))
        rid = await self.leg_rule(h)
        # one leg of the condor, so it covers part of it
        assert links(h, rid) == ([only], "leg")

        assert (await delete(h, only)).status_code == 204
        assert links(h, rid) == ([], None), "no holding, and no claim to one"

    async def test_leaves_the_scope_of_a_rule_that_still_has_a_holding(self, start):
        # only the link-less are cleared: a rule whose holding survives must keep saying how it covers
        # it, or the next sweep reads a whole-position rule as a leg rule
        h = start_with(start)
        keep = created201(await self.holding_of(h, "keep", CONDOR_LEGS, 3.0))
        rid = await self.leg_rule(h)
        other = created201(await self.holding_of(h, "other", FAR_PUT_SPREAD, 0.5))

        assert (await delete(h, other)).status_code == 204
        assert links(h, rid) == ([keep], "leg"), "untouched"

    async def test_keeps_the_scope_adoption_worked_out_rather_than_clearing_it_straight_after(self, start):
        # The clearing sits beside adoption in the same transaction, and this is what says the two do
        # not fight. Order-independent, which the first version of the comment beside the code denied:
        # clearing skips anything with a link and adoption always sets a scope on what it places, so
        # each only touches rows the other leaves alone. A mutation sweep swapped them and nothing
        # failed, which is how that was found.
        h = start_with(start)
        wide = created201(await self.holding_of(h, "wide", CONDOR_LEGS, 3.0))
        rid = await self.spread_rule(h)
        narrow = created201(await self.holding_of(h, "narrow", PUT_SPREAD, 1.2))

        await delete(h, wide)
        assert links(h, rid) == ([narrow], "all"), "adopted, and its new scope kept"

    async def test_leaves_a_rule_that_already_has_a_link_alone(self, start):
        # only orphans are considered, so a rule that has worked for weeks cannot lose its holding
        # because of something that happened to another one
        h = start_with(start)
        keep = created201(await self.holding_of(h, "keep", CONDOR_LEGS, 3.0))
        rid = await self.whole_rule(h)
        assert links(h, rid) == ([keep], "all")

        other = created201(await self.holding_of(h, "other", FAR_PUT_SPREAD, 0.5))
        assert (await delete(h, other)).status_code == 204
        assert links(h, rid) == ([keep], "all"), "untouched by an unrelated delete"

    async def test_adopts_nothing_when_the_delete_leaves_nothing_to_adopt(self, start):
        h = start_with(start)
        only = created201(await self.holding_of(h, "only", CONDOR_LEGS, 3.0))
        rid = await self.whole_rule(h)
        await delete(h, only)
        # and no scope either: it covered a holding that is gone
        assert links(h, rid) == ([], None), "nothing holds these contracts now"


class TestTheRoundTrip:
    async def test_creates_lists_and_deletes(self, start):
        h = start_with(start)
        created = await post(h, condor())
        assert created.status_code == 201
        data = created.json()
        assert len(data["id"]) == 32
        assert data["name"] == "1016_IC"
        assert data["strategy"] == "iron_condor"
        assert len(data["legs"]) == 4

        assert (await post(h, condor())).status_code == 409  # name taken

        assert [p["name"] for p in (await h.call("/positions")).json()] == ["1016_IC"]

        assert (await delete(h, data["id"])).status_code == 204
        assert (await h.call("/positions")).json() == []

    async def test_accepts_a_single_held_option_as_a_position(self, start):
        h = start_with(start)
        assert (await post(h, condor(name="one", legs=[CONDOR_LEGS[0]]))).status_code == 201

    async def test_refuses_a_position_with_no_legs_at_all(self, start):
        h = start_with(start)
        assert (await post(h, condor(name="none", legs=[]))).status_code == 422

    async def test_refuses_a_side_that_is_neither_long_nor_short_including_the_old_sold_bought(self, start):
        # ADR 0013 renamed Side. A caller still sending the old word gets a 422 naming the field, not a
        # holding whose legs every figure then reads as bought
        h = start_with(start)
        for side in ["sold", "bought", "buy"]:
            resp = await post(h, condor(legs=[{"side": side, "option_type": "CALL", "strike": 8050}]))
            assert resp.status_code == 422, side

    async def test_normalises_a_compact_date_and_refuses_an_impossible_one(self, start):
        h = start_with(start)
        created = await post(h, condor(name="compact", strike_date="20261218"))
        assert created.json()["strike_date"] == EXPIRY
        assert (await post(h, condor(name="bad", strike_date="2026-02-30"))).status_code == 422

    async def test_is_a_404_for_a_position_that_was_never_there(self, start):
        h = start_with(start)
        assert (await patch(h, "nope", {"entry": 1.0})).status_code == 404
        assert (await delete(h, "nope")).status_code == 404

    async def test_defaults_contracts_to_one_and_refuses_zero(self, start):
        h = start_with(start)
        created = (await post(h, {"name": "d", "strike_date": EXPIRY, "legs": [CONDOR_LEGS[0]]})).json()
        assert created["contracts"] == 1
        assert created["entry"] is None
        assert (await post(h, condor(name="z", contracts=0))).status_code == 422


class TestTheCreationGate:
    async def test_refuses_while_any_leg_does_not_exist_and_persists_nothing(self, start):
        # the same strict gate as monitors: nothing enters the table unverified
        async def fetch(codes):
            unknown = [c for c in codes if c.endswith("C8050000")]
            records = (await priced_fetcher([c for c in codes if c not in unknown])).records
            return Batch(records=records, unknown=unknown)

        h = start_with(start, fetch)
        resp = await post(h, condor())
        assert resp.status_code == 422
        assert "does not exist" in resp.json()["detail"]
        assert (await h.call("/positions")).json() == []

    async def test_refuses_when_the_probe_threw(self, start):
        async def fetch(codes):
            raise RuntimeError("Client connection failed!")

        h = start_with(start, fetch)
        resp = await post(h, condor())
        assert resp.status_code == 422
        # the Provider's own sentence, which is what says whether it could not be reached or answered
        # and declined the security (ADR 0018)
        assert (
            resp.json()["detail"]
            == "cannot verify contract: the Provider did not confirm it — Client connection failed!"
        )


class TestPositionsValues:
    async def test_reports_cost_to_close_p_l_the_contract_size_and_the_greeks(self, start):
        h = start_with(start)
        await post(h, condor(entry=3.0, contracts=2))
        values = (await h.call("/positions/values")).json()
        assert len(values) == 1
        v = values[0]
        assert v["cost_to_close"] == 4.5  # (5.0 + 3.0) sold back − (2.0 + 1.5) returned
        assert v["pnl"] == (3.0 - 4.5) * 2 * 100  # sold at 3.00, costs 4.50 to close
        assert v["contract_size"] == 100.0
        # exposure-signed, not cost-signed: two short legs against two long at 0.2 each
        assert v["greeks"]["option_delta"] == 0
        assert v["fetched_at"].endswith("+08:00")

    async def test_takes_the_contract_size_from_the_quotes_rather_than_assuming_100(self, start):
        # every other test prices at 100, so a route answering a constant 100 passed them all; only a
        # size no constant would guess tells the quotes' figure from an assumption
        async def fetch(codes):
            return [{**r, "option_contract_size": 10} for r in (await priced_fetcher(codes)).records]

        h = start_with(start, fetch)
        await post(h, condor(entry=3.0, contracts=2))
        v = (await h.call("/positions/values")).json()[0]
        assert v["contract_size"] == 10
        assert v["pnl"] == (3.0 - 4.5) * 2 * 10

    async def test_reports_no_contract_size_and_so_no_p_l_when_no_quote_carries_one(self, start):
        # the cost to close is points and needs no size; P&L is money and is never priced at a guess
        async def fetch(codes):
            records = (await priced_fetcher(codes)).records
            return [{k: x for k, x in r.items() if k != "option_contract_size"} for r in records]

        h = start_with(start, fetch)
        await post(h, condor(entry=3.0, contracts=2))
        v = (await h.call("/positions/values")).json()[0]
        assert v["cost_to_close"] == 4.5
        assert v["contract_size"] is None
        assert v["pnl"] is None

    async def test_reports_each_leg_s_own_delta_which_the_position_s_greeks_sum_away(self, start):
        # the short leg's delta is the risk this book is managed by; `greeks` is a signed sum over the
        # legs and is not it. Per leg, keyed by contract, from the same batch as the cost to close (#318)
        short: object = -0.31

        async def fetch(codes):
            records = (await priced_fetcher(codes)).records
            return [{**r, "option_delta": short} if r["code"].endswith("P7100000") else r for r in records]

        h = start_with(start, fetch)
        await post(h, condor())
        legs = (await h.call("/positions/values")).json()[0]["legs_delta"]
        assert sorted(legs) == sorted(build_spx_code(EXPIRY, l["option_type"], l["strike"]) for l in CONDOR_LEGS)
        assert legs[build_spx_code(EXPIRY, "PUT", 7100)] == -0.31
        assert legs[build_spx_code(EXPIRY, "CALL", 8050)] == 0.2
        # all or nothing, as the sample's map is: a map over three legs of four is not served
        short = None
        assert (await h.call("/positions/values")).json()[0]["legs_delta"] is None

    async def test_reports_spx_s_price_from_its_own_batch_and_why_not_where_there_are_none(self, start):
        # every leg's premium is set so that it inverts to 7000, whatever its side: the figure is the
        # index the holdings were valued against (ADR 0024), on each holding as the contract size is
        premiums = True

        def premium(code: str) -> float:
            c = parse_spx_code(code)
            assert c is not None
            if c.option_type == "CALL":
                return ((c.strike + 10) / 7000 - 1) * 100
            return (1 - (c.strike - 10) / 7000) * 100

        async def fetch(codes):
            records = (await priced_fetcher(codes)).records
            if not premiums:
                return records
            return [{**r, "last_price": 10, "option_premium": premium(r["code"])} for r in records]

        h = start_with(start, fetch)
        await post(h, condor())
        # the suite's clock is GTH: valued live, and SPX said stale beside its price (#416)
        overnight = (await h.call("/positions/values")).json()[0]
        assert overnight["spx"] == 7000
        assert overnight["spx_reason"] == "index not computed overnight — the last close's level"
        h.now = datetime(2026, 10, 1, 15, 0, tzinfo=UTC)  # Thursday 11:00 New York, the session
        v = (await h.call("/positions/values")).json()[0]
        assert v["spx"] == 7000
        assert v["spx_reason"] is None
        premiums = False
        bare = (await h.call("/positions/values")).json()[0]
        assert bare["spx"] is None
        assert bare["spx_reason"] == "the Provider gives no option premium to derive it from"

    async def test_places_each_short_strike_against_that_spx_and_only_the_strikes_without_it(self, start):
        # #297: the strike strip's figures, on each holding, from the same batch
        premiums = True

        def premium(code: str) -> float:
            c = parse_spx_code(code)
            assert c is not None
            if c.option_type == "CALL":
                return ((c.strike + 10) / 7000 - 1) * 100
            return (1 - (c.strike - 10) / 7000) * 100

        async def fetch(codes):
            records = (await priced_fetcher(codes)).records
            figures = [
                {
                    **r,
                    "option_delta": 0.2 if r["code"][-8] == "C" else -0.25,
                    "option_implied_volatility": 20,
                }
                for r in records
            ]
            if not premiums:
                return figures
            return [{**r, "last_price": 10, "option_premium": premium(r["code"])} for r in figures]

        h = start_with(start, fetch)
        await post(h, condor())
        v = (await h.call("/positions/values")).json()[0]

        def sigma(points: float) -> float:
            return round(points / (7000 * 0.2 * math.sqrt(v["dte"] / 365)), 2)

        # one sigma of SPX to expiry from each short leg's own IV, the price map's band (#298)
        width = round(7000 * 0.2 * math.sqrt(v["dte"] / 365), 2)

        # the SHORT legs only, in the holding's own order: the call at 8050 and the put at 7100
        assert v["short_strikes"] == [
            {
                "code": build_spx_code(EXPIRY, "CALL", 8050),
                "option_type": "CALL",
                "strike": 8050,
                "delta": 0.2,
                "points": 1050,
                "sigma": sigma(1050),
                "one_sigma": width,
            },
            {
                "code": build_spx_code(EXPIRY, "PUT", 7100),
                "option_type": "PUT",
                "strike": 7100,
                "delta": -0.25,
                "points": -100,
                "sigma": sigma(-100),
                "one_sigma": width,
            },
        ]
        premiums = False
        bare = (await h.call("/positions/values")).json()[0]
        assert [[s["delta"], s["points"], s["sigma"], s["one_sigma"]] for s in bare["short_strikes"]] == [
            [0.2, None, None, None],
            [-0.25, None, None, None],
        ]

    async def test_reports_the_share_of_a_credit_captured_so_far_and_none_for_a_debit(self, start):
        # what the redesigned page shows beside the P&L (ADR 0023), decided here rather than divided out
        # in the browser (ADR 0005) — and named in the response model, which drops what it does not
        h = start_with(start)
        await post(h, condor(entry=9.0))
        await post(
            h,
            {
                "name": "1016_C8050",
                "strike_date": EXPIRY,
                "entry": -6.0,
                "legs": [{"side": "long", "option_type": "CALL", "strike": 8050}],
            },
        )
        values = (await h.call("/positions/values")).json()
        share = {v["name"]: v["captured"] for v in values}
        # sold for 9.00 and 4.50 to close: half of it kept
        assert share["1016_IC"] == 0.5
        # bought for 6.00: a debit has no credit to keep a share of, as it has no Target
        assert share["1016_C8050"] is None

    async def test_reports_nothing_rather_than_something_wrong_when_a_leg_goes_unpriced(self, start):
        # full quotes while creating, since the gate demands every leg exists; one dropped afterwards
        complete = True

        async def fetch(codes):
            records = (await priced_fetcher(codes)).records
            return records if complete else records[:-1]

        h = start_with(start, fetch)
        assert (await post(h, condor())).status_code == 201
        complete = False
        v = (await h.call("/positions/values")).json()[0]
        assert v["cost_to_close"] is None
        assert v["pnl"] is None
        assert v["captured"] is None

    async def test_is_an_empty_list_with_nothing_held_and_makes_no_call(self, start):
        calls = 0

        async def fetch(codes):
            nonlocal calls
            calls += 1
            return await priced_fetcher(codes)

        h = start_with(start, fetch)
        assert (await h.call("/positions/values")).json() == []
        assert calls == 0

    async def test_answers_502_rather_than_500_when_the_provider_call_fails_and_names_it(self, start):
        # one sentence for both market-data routes, from the Provider's own name: this read "OpenD call
        # failed" in two places whatever was actually answering (`errors.provider_failed`)
        first = True

        async def fetch(codes):
            nonlocal first
            if first:
                first = False
                return await priced_fetcher(codes)
            raise RuntimeError("quota exceeded")

        h = start_with(start, fetch)
        await post(h, condor())
        # in the session, where the batch is the price (#387: out of it, see below)
        h.now = datetime(2026, 10, 1, 15, 0, tzinfo=UTC)  # Thursday 11:00 New York
        resp = await h.call("/positions/values")
        assert resp.status_code == 502
        detail = resp.json()["detail"]
        assert detail == "moomoo call failed: quota exceeded"
        assert "OpenD" not in detail

    @pytest.mark.parametrize(
        "now",
        [
            pytest.param(datetime(2026, 10, 2, 5, 26, 6, 299000, tzinfo=UTC), id="out of the session"),
            pytest.param(datetime(2026, 10, 1, 15, 0, tzinfo=UTC), id="in it"),
        ],
    )
    async def test_answers_500_for_a_fault_past_the_call_never_saying_it_is_the_providers(self, start, caplog, now):
        # #387 review, #572: the Provider answers; reading its answer then fails here, in the service
        # (`display_records` copying a record), which is no Provider outage to serve the closes around
        first = True

        async def fetch(codes):
            nonlocal first
            if first:
                first = False
                return await priced_fetcher(codes)
            return [None for _ in codes]

        h = start_with(start, fetch)
        await post(h, condor())
        h.now = now
        resp = await h.call("/positions/values")
        assert (resp.status_code, resp.json()) == (500, {"detail": "internal error"})
        assert "unhandled error:" in caplog.messages

    @pytest.mark.parametrize(
        ("column", "value", "why"),
        [
            pytest.param("opened_at", "garbage", "opened_at must be a date or null", id="an opened that is no date"),
            pytest.param("entry", math.inf, "entry must be a finite number or null", id="an infinite entry"),
            pytest.param(
                "legs",
                '[{"side":"short","option_type":"CALL","strike":8100,"qty":1e300}]',
                "legs[0].qty must be at most 9007199254740991",
                id="a quantity past counting",
            ),
        ],
    )
    async def test_lists_a_damaged_holding_by_its_reason_and_values_and_prices_the_rest(
        self, start, column, value, why
    ):
        # #572
        h = start_with(start)
        good = created201(await post(h, condor()))
        rule = await make_monitor(h, strike_date=EXPIRY, option_type="CALL", strike=8050)
        bad = await make_position(h, "damaged", EXPIRY, [{"side": "short", "option_type": "CALL", "strike": 8100}])
        await make_monitor(h, strike_date=EXPIRY, option_type="CALL", strike=8100)
        h.db.execute(f"update positions set {column} = ? where id = ?", (value, bad))
        reason = f"position damaged cannot be read: {why}"

        # in the session and out of it, where a holding is valued by another path
        for now in (datetime(2026, 10, 1, 15, 0, tzinfo=UTC), datetime(2026, 10, 2, 5, 26, 6, 299000, tzinfo=UTC)):
            h.now = now
            values = await h.call("/positions/values")
            assert values.status_code == 200
            valued = {v["id"]: v for v in values.json()}
            assert valued.keys() == {good, bad}
            # 5.00 − 2.00 + 3.00 − 1.50
            assert (valued[good]["cost_to_close"], valued[good]["unreadable"]) == (4.5, None)
            damaged = valued[bad]
            assert [damaged[k] for k in ("name", "cost_to_close", "legs", "unreadable", "valued_reason")] == [
                "damaged",
                None,
                [],
                reason,
                reason,
            ]

        listed = await h.call("/positions")
        assert listed.status_code == 200
        assert {p["name"]: p["unreadable"] for p in listed.json()} == {"1016_IC": None, "damaged": reason}

        quotes = await h.call("/quotes")
        assert quotes.status_code == 200
        priced = {q["id"]: q["quote"]["mid_price"] for q in quotes.json()}
        assert (len(priced), priced[rule]) == (2, 5)

    async def test_out_of_the_session_dashes_a_holding_the_failed_call_would_have_priced(self, start):
        # #387: with the 502's words
        first = True

        async def fetch(codes):
            nonlocal first
            if first:
                first = False
                return await priced_fetcher(codes)
            raise RuntimeError("quota exceeded")

        h = start_with(start, fetch)
        await post(h, condor())
        # 01:26 New York on a Friday: out of the session, and the holding has no close to be valued from
        resp = await h.call("/positions/values")
        assert resp.status_code == 200
        [v] = resp.json()
        assert {k: v[k] for k in ("cost_to_close", "pnl", "fetched_at", "valued_from", "valued_reason")} == {
            "cost_to_close": None,
            "pnl": None,
            "fetched_at": None,
            "valued_from": "live",
            "valued_reason": "moomoo call failed: quota exceeded",
        }


class TestPositionsValuesInTheCurbAndOvernight:
    """/positions/values in the Curb and overnight (GTH, #416)."""

    @staticmethod
    def close(h, id_):
        # Thursday's close, at 16:14 New York
        h.db.execute(
            """insert into position_samples (position_id, observed_on, dte, cost_to_close, observed_at, contract_size)
               values (?, '2026-10-01', 15, 2.5, '2026-10-01 20:14:00.000000', 100)""",
            (id_,),
        )

    async def test_values_a_holding_live_where_every_leg_is_quoted_and_from_its_close_where_one_is_not(self, start):
        # the suite's clock is 01:26 New York on a Friday: GTH, when SPX options trade live and thin
        thin = False

        async def fetch(codes):
            records = (await priced_fetcher(codes)).records
            if not thin:
                return records
            return [{**r, "mid_price": None} if str(r["code"]).endswith("P7075000") else r for r in records]

        h = start_with(start, fetch)
        id_ = (await post(h, condor())).json()["id"]
        self.close(h, id_)
        h.db.execute("update position_samples set spx = 6900.5 where position_id = ?", (id_,))

        [live] = (await h.call("/positions/values")).json()
        # 5.00 - 2.00 + 3.00 - 1.50: the quotes, never Thursday's 2.50
        assert (live["cost_to_close"], live["valued_from"], live["valued_reason"]) == (4.5, "live", None)
        assert live["fetched_at"] is not None

        thin = True  # a leg with no two-sided quote: the close, as when nothing trades
        [close] = (await h.call("/positions/values")).json()
        assert (close["cost_to_close"], close["valued_from"], close["valued_timing"]) == (2.5, "close", "close")
        assert close["valued_reason"] is None
        # its SPX is the close's stored level, and says so (#416 review)
        assert close["spx_reason"] == "the level at the close it is valued from"

    async def test_overnight_with_the_provider_down_says_so_on_a_holding_valued_from_its_close(self, start):
        # #416 review
        first = True

        async def fetch(codes):
            nonlocal first
            if first:
                first = False
                return (await priced_fetcher(codes)).records
            raise RuntimeError("connect ECONNREFUSED")

        h = start_with(start, fetch)
        id_ = (await post(h, condor())).json()["id"]
        self.close(h, id_)
        [v] = (await h.call("/positions/values")).json()
        assert (v["cost_to_close"], v["valued_from"], v["valued_reason"]) == (
            2.5,
            "close",
            "moomoo call failed: connect ECONNREFUSED",
        )
        # ...and while nothing trades a close is not asked for, so it carries nothing
        h.now = datetime(2026, 10, 1, 22, 30, tzinfo=UTC)
        [closed] = (await h.call("/positions/values")).json()
        assert (closed["cost_to_close"], closed["valued_from"], closed["valued_reason"]) == (2.5, "close", None)

    async def test_values_from_the_close_while_nothing_trades_though_a_provider_quotes_every_leg(self, start):
        h = start_with(start)
        id_ = (await post(h, condor())).json()["id"]
        self.close(h, id_)
        h.now = datetime(2026, 10, 1, 22, 30, tzinfo=UTC)  # Thursday 18:30 New York: between the Curb and GTH
        [v] = (await h.call("/positions/values")).json()
        assert (v["cost_to_close"], v["valued_from"]) == (2.5, "close")


class TestRecordingACreditAfterTheFact:
    async def test_fills_in_an_entry_that_was_unknown_at_creation(self, start):
        h = start_with(start)
        id_ = (await post(h, condor(entry=None))).json()["id"]
        assert (await h.call("/positions/values")).json()[0]["pnl"] is None

        patched = await patch(h, id_, {"entry": 3.0})
        assert patched.status_code == 200
        assert patched.json()["entry"] == 3.0
        # cost to close is 4.5, so sold at 3.00 is down 1.50 a contract
        assert (await h.call("/positions/values")).json()[0]["pnl"] == -150.0

    async def test_refuses_an_empty_patch_rather_than_reporting_a_change_it_did_not_make(self, start):
        h = start_with(start)
        id_ = (await post(h, condor())).json()["id"]
        resp = await patch(h, id_, {})
        assert resp.status_code == 422
        assert resp.json()["detail"] == "nothing to update"

    async def test_never_edits_the_legs_into_another_structure_a_different_structure_is_a_different_holding(
        self, start
    ):
        h = start_with(start)
        id_ = (await post(h, condor())).json()["id"]
        refused = await patch(h, id_, {"legs": [CONDOR_LEGS[0]], "contracts": 3})
        assert refused.status_code == 422
        assert refused.json()["detail"].endswith("a different structure is a different holding")
        [listed] = (await h.call("/positions")).json()
        assert (len(listed["legs"]), listed["contracts"]) == (4, 1), "and nothing was written"


CALL_SPREAD = [
    {"side": "short", "option_type": "CALL", "strike": 8050},
    {"side": "long", "option_type": "CALL", "strike": 8075},
]
ROLLED_CALL_SPREAD = [
    {"side": "short", "option_type": "CALL", "strike": 8050},
    {"side": "long", "option_type": "CALL", "strike": 8100},
]
ELSEWHERE = [{"side": "short", "option_type": "CALL", "strike": 9000}]


def leg_rule_8050(h):
    return make_monitor(h, strike_date="2026-10-16", option_type="CALL", strike=8050)


class TestAMonitorFindingThePositionThatHoldsIt:
    async def test_links_a_leg_rule_to_the_position_holding_that_contract(self, start):
        # creating a monitor linked it to nothing, so everything the Position work built — entry, P&L,
        # the derived total — silently applied only to monitors predating the backfill migration
        h = start_with(start)
        pid = await make_position(h, "1016_bs_8050", "2026-10-16", CALL_SPREAD)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([pid], "leg")

    async def test_calls_it_the_whole_position_when_the_rule_covers_it_exactly(self, start):
        h = start_with(start)
        pid = await make_position(h, "1016_bs_8050", "2026-10-16", CALL_SPREAD)
        mid = await make_monitor(
            h,
            name="1016_bs",
            strike_date="2026-10-16",
            field="mid_price",
            threshold=9,
            legs=[
                {"sign": 1, "option_type": "CALL", "strike": 8050},
                {"sign": -1, "option_type": "CALL", "strike": 8075},
            ],
        )
        assert links(h, mid) == ([pid], "all")

    async def test_spans_both_spreads_of_a_condor_which_is_not_ambiguity(self, start):
        # a combined stop over two credit spreads belongs to neither alone (ADR 0004)
        h = start_with(start)
        calls = await make_position(h, "calls", "2026-10-16", CALL_SPREAD)
        puts = await make_position(h, "puts", "2026-10-16", PUT_SPREAD)
        mid = await make_monitor(
            h,
            name="condor_stop",
            strike_date="2026-10-16",
            field="mid_price",
            threshold=9,
            legs=[
                {"sign": 1, "option_type": "CALL", "strike": 8050},
                {"sign": -1, "option_type": "CALL", "strike": 8075},
                {"sign": 1, "option_type": "PUT", "strike": 7100},
                {"sign": -1, "option_type": "PUT", "strike": 7075},
            ],
        )
        ids, scope = links(h, mid)
        assert sorted(ids) == sorted([calls, puts])
        assert scope == "all"

    async def test_links_nothing_for_a_strike_nothing_holds(self, start):
        # watching a strike you have no position in is legitimate; it has no entry and no P&L
        h = start_with(start)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([], None)

    async def test_links_nothing_for_a_contract_two_positions_hold(self, start):
        h = start_with(start)
        await make_position(h, "old_roll", "2026-10-16", CALL_SPREAD)
        await make_position(h, "new_roll", "2026-10-16", ROLLED_CALL_SPREAD)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([], None)


class TestAPositionAdoptingTheMonitorsAlreadyWatchingIt:
    async def test_works_in_the_order_monitor_then_position_not_only_position_then_monitor(self, start):
        # the link used to be worked out only when a monitor was created, so setting the alarm before
        # recording the holding left it orphaned for ever, with no entry and no P&L
        h = start_with(start)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([], None)

        pid = await make_position(h, "1016_bs_8050", "2026-10-16", CALL_SPREAD)
        assert links(h, mid) == ([pid], "leg")

    async def test_never_takes_a_link_away(self, start):
        # why this is not "recompute the links every sweep". Rolling a spread leaves the old and the new
        # sharing a strike for a day; a recomputing job would call that contract ambiguous and silently
        # unlink a monitor that had worked for weeks — the entry and P&L vanishing mid-session with
        # nothing to explain it.
        h = start_with(start)
        first = await make_position(h, "old_roll", "2026-10-16", CALL_SPREAD)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([first], "leg")

        await make_position(h, "new_roll", "2026-10-16", ROLLED_CALL_SPREAD)
        assert links(h, mid) == ([first], "leg")

    async def test_does_not_resolve_an_ambiguity_it_cannot_resolve(self, start):
        # an orphan created while two positions already share its strike stays an orphan, and a later
        # position does not talk adoption into guessing
        h = start_with(start)
        await make_position(h, "old_roll", "2026-10-16", CALL_SPREAD)
        await make_position(h, "new_roll", "2026-10-16", ROLLED_CALL_SPREAD)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([], None)

        await make_position(h, "elsewhere", "2026-11-20", ELSEWHERE)
        assert links(h, mid) == ([], None)


class TestDeletingAHolding:
    async def test_takes_its_links_with_it_and_leaves_the_rules_alone(self, start):
        # the same foreign-key fault #70 fixed on the monitor side. Every Position in the live database
        # is linked, so deleting one was broken for all of them (#71).
        h = start_with(start)
        pid = await make_position(h, "1016_bs_8050", "2026-10-16", CALL_SPREAD)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([pid], "leg")

        assert (await delete(h, pid)).status_code == 204
        # the rule survives: nothing here deletes one as a side effect. It simply stops knowing what it
        # was watching — links AND scope, since a scope says how it covers a holding it no longer has —
        # and would be adopted again if the holding came back.
        assert h.db.execute("select id from monitors where id = ?", (mid,)).fetchone()
        assert links(h, mid) == ([], None), "no links, and no scope claiming one"

    async def test_re_adopts_the_rule_if_the_holding_comes_back(self, start):
        h = start_with(start)
        pid = await make_position(h, "1016_bs_8050", "2026-10-16", CALL_SPREAD)
        mid = await leg_rule_8050(h)
        await delete(h, pid)
        assert links(h, mid)[0] == []

        again = await make_position(h, "1016_bs_8050", "2026-10-16", CALL_SPREAD)
        assert links(h, mid) == ([again], "leg")


class TestGapsTheSinglePositionTestsCannotShow:
    async def test_lists_by_expiry_then_by_name(self, start):
        h = start_with(start)
        await make_position(h, "zulu", "2026-10-16", [CONDOR_LEGS[0]])
        await make_position(h, "alpha", "2026-11-20", [CONDOR_LEGS[1]])
        await make_position(h, "mike", "2026-10-16", [CONDOR_LEGS[2]])
        assert [p["name"] for p in (await h.call("/positions")).json()] == ["mike", "zulu", "alpha"]

    async def test_asks_for_a_shared_contract_once_not_once_per_position_holding_it(self, start):
        # two positions can hold the same strike — a vertical and a condor wing, or a roll in progress.
        # Without deduping, the batch sends it twice and the whole point of one call per sweep is lost.
        asked = []

        async def fetch(codes):
            asked.append(codes)
            return await priced_fetcher(codes)

        h = start_with(start, fetch)
        await make_position(h, "a", EXPIRY, CALL_SPREAD)
        await make_position(h, "b", EXPIRY, ROLLED_CALL_SPREAD)
        asked.clear()
        await h.call("/positions/values")
        assert len(asked) == 1
        assert asked[0] == list(dict.fromkeys(asked[0]))
        assert len(asked[0]) == 3  # 8050 once, plus 8075 and 8100

    async def test_leaves_an_already_linked_monitor_alone_when_an_unrelated_holding_arrives(self, start):
        # adoption looks ONLY at monitors with no link. Were it to reconsider every monitor, this
        # position would make it re-derive a link it already has — and writing the same link twice is a
        # primary-key violation, so the unrelated creation would fail outright.
        h = start_with(start)
        pid = await make_position(h, "held", "2026-10-16", CALL_SPREAD)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([pid], "leg")

        other = await post(h, {"name": "elsewhere", "strike_date": "2026-11-20", "legs": ELSEWHERE})
        assert other.status_code == 201
        assert links(h, mid) == ([pid], "leg")

    async def test_adoption_never_clears_a_scope_the_delete_does_and_nothing_else(self, start):
        # This asserted the opposite until 2026-10-15, and the reason it gave was narrower than the
        # behaviour it pinned: "adoption that cleared it would be taking something away, which is the
        # one thing it must never do". That constraint is on ADOPTION, and it still holds — the
        # clearing lives in clear_scope_of_orphans, called from the delete route after adoption has had
        # its turn. Keeping the scope after the holding went was what fell out, not what was chosen, and
        # it left the live US.SPXW261120C8200000 reading scope "leg" while holding nothing.
        #
        # Both halves are here: the delete clears, and a LATER unrelated holding appearing does not
        # touch the monitor at all, which is the original concern made explicit.
        h = start_with(start)
        pid = await make_position(h, "held", "2026-10-16", CALL_SPREAD)
        mid = await leg_rule_8050(h)
        await delete(h, pid)
        assert links(h, mid) == ([], None), "the delete clears it"

        await make_position(h, "elsewhere", "2026-11-20", ELSEWHERE)
        assert links(h, mid) == ([], None), "and adoption leaves it exactly as it was"

    async def test_adoption_leaves_a_scope_it_cannot_place_alone_rather_than_clearing_it(self, start):
        # the original concern, as its own test: a monitor whose holding is still there keeps its scope
        # when an unrelated holding is created, and POST /positions must never reach for it. Set up by
        # hand, because the only route that clears a scope is the delete.
        h = start_with(start)
        pid = await make_position(h, "held", "2026-10-16", CALL_SPREAD)
        mid = await leg_rule_8050(h)
        assert links(h, mid) == ([pid], "leg")

        await make_position(h, "elsewhere", "2026-11-20", ELSEWHERE)
        assert links(h, mid) == ([pid], "leg"), "untouched by someone else's holding"


#: Its own expiry, not the suite's: the harness clock is 2026-10-02, and a 45-DTE-at-open scenario
#: against the suite's December expiry would put the Opened in the FUTURE — which the guard correctly
#: reports as unknown, and which is how the first version of these passed every assertion except the
#: one that looked at the pace.
SCHED_EXPIRY = "2026-10-30"  # 28 DTE at the harness clock
OPENED = "2026-09-15"  # 45 DTE at open


class TestTheExitSchedule:
    """ADR 0011. The schedule is a REFERENCE: no alarm is raised from it, and `opened_at` is the opt-in
    because nothing is inferred from `created_at`, which is the day a Position was RECORDED rather than
    put on."""

    @staticmethod
    def spread(**over):
        return {
            "name": "1030_IC",
            "strategy": "iron_condor",
            "strike_date": SCHED_EXPIRY,
            "contracts": 1,
            "entry": 6.86,
            "legs": CONDOR_LEGS,
            **over,
        }

    @staticmethod
    async def values(h):
        return (await h.call("/positions/values")).json()

    async def test_is_null_for_a_position_whose_opened_nobody_declared(self, start):
        h = start_with(start)
        created201(await post(h, self.spread()))
        [p] = await self.values(h)
        assert p["opened_at"] is None
        assert p["schedule"] is None, "nothing is inferred from created_at"
        assert p["dte"] == 28, "the DTE is still reported, schedule or not"

    async def test_is_computed_once_an_opened_is_declared_on_creation(self, start):
        h = start_with(start)
        created201(await post(h, self.spread(opened_at=OPENED)))
        [p] = await self.values(h)
        s = p["schedule"]

        assert p["opened_at"] == OPENED
        assert s["dte_at_open"] == 45
        assert s["target"] == pytest.approx(3.43, abs=0.005)
        assert s["stop"] == pytest.approx(13.72, abs=0.005)
        # a 50% Target is not reached by decay ALONE until ~11 DTE, which is the headline finding:
        # hitting it at 21 came from an IV drop or a move, not from waiting
        assert s["target_dte"] == 11
        assert s["manage_by_dte"] == 21
        # 6.86 × √(28/45)
        assert s["on_pace"] == pytest.approx(6.86 * (28 / 45) ** 0.5, abs=5e-7)

    async def test_carries_whether_a_level_is_reached_which_the_schema_would_otherwise_strip(self, start):
        # The hazard is not the arithmetic — the library's cases have that — it is the reply's schema,
        # which DROPS keys it does not name, silently, so a field computed in the domain and never
        # listed there reaches the dashboard as undefined.
        h = start_with(start)
        created201(await post(h, self.spread(opened_at=OPENED)))
        [p] = await self.values(h)
        s = p["schedule"]

        # 28 DTE against a 21-DTE deadline, and no cost to close in this fixture
        assert s["reached"] is None, "nothing to compare, so nothing reached"
        assert s["manage_by_due"] is False, "28 DTE is a week outside the deadline"
        assert "reached" in s, "the key survives the schema"
        assert "manage_by_due" in s

    async def test_can_be_declared_after_the_fact_which_is_the_only_way_the_existing_five_get_one(self, start):
        h = start_with(start)
        id_ = created201(await post(h, self.spread()))
        assert (await self.values(h))[0]["schedule"] is None

        resp = await patch(h, id_, {"opened_at": OPENED})
        assert resp.status_code == 200
        assert (await self.values(h))[0]["schedule"]["dte_at_open"] == 45

    async def test_accepts_either_spelling_of_the_date_as_every_other_date_here_does(self, start):
        h = start_with(start)
        created201(await post(h, self.spread(opened_at="20260915")))
        assert (await self.values(h))[0]["opened_at"] == OPENED

    async def test_reports_the_gap_to_pace_against_the_live_cost_to_close(self, start):
        h = start_with(start)
        created201(await post(h, self.spread(opened_at=OPENED)))
        [p] = await self.values(h)
        s = p["schedule"]
        assert s["on_pace"] is not None
        # behind is positive: costing MORE than it should is the direction that hurts
        assert s["pace_gap"] == pytest.approx(p["cost_to_close"] - s["on_pace"], abs=5e-7)

    async def test_says_unknown_rather_than_a_number_when_the_opened_is_in_the_future(self, start):
        # a DTE further out than the Opened one means the Opened is wrong, and a wrong Opened must read
        # as unknown rather than as a pace above Entry
        h = start_with(start)
        created201(await post(h, self.spread(opened_at="2026-10-20")))
        s = (await self.values(h))[0]["schedule"]
        assert s["dte_at_open"] == 10
        assert s["on_pace"] is None, "28 DTE today against 10 at open is not arithmetic, it is bad data"
        assert s["pace_gap"] is None

    async def test_refuses_an_opened_that_is_not_a_date(self, start):
        h = start_with(start)
        resp = await post(h, self.spread(opened_at="last tuesday"))
        assert resp.status_code == 422


class TestDeletingAPositionThatHasBeenSampled:
    """The third time this foreign key has bitten. monitor_positions did it in #71, the sweep's expiry
    path did it in #81, and `position_samples` did it the moment ADR 0011 added a child table without
    touching the delete path — which made DELETE refuse for EVERY Position, since the first sweep after
    that deploy gave all five a sample.

    The samples go with the holding, unlike the Monitors: a Monitor survives and simply stops knowing
    what it watched, while a series of what-this-was-worth means nothing without it.
    """

    @staticmethod
    def sample(h, position_id, on):
        h.db.execute(
            """insert into position_samples (position_id, observed_on, dte, cost_to_close)
               values (?, ?, 30, 4.0)""",
            (position_id, on),
        )

    @staticmethod
    def count(h, table):
        return h.db.execute(f"select count(*) from {table}").fetchone()[0]

    async def test_deletes_it_and_its_samples_with_it(self, start):
        h = start_with(start)
        id_ = created201(await post(h, condor()))
        self.sample(h, id_, "2026-10-11")
        self.sample(h, id_, "2026-10-12")
        assert self.count(h, "position_samples") == 2

        resp = await delete(h, id_)
        assert resp.status_code == 204, resp.text
        assert self.count(h, "positions") == 0
        assert self.count(h, "position_samples") == 0

    async def test_leaves_another_position_s_samples_alone(self, start):
        h = start_with(start)
        keep = created201(await post(h, condor(name="keep")))
        drop = created201(await post(h, condor(name="drop")))
        self.sample(h, keep, "2026-10-12")
        self.sample(h, drop, "2026-10-12")

        assert (await delete(h, drop)).status_code == 204
        assert [r[0] for r in h.db.execute("select position_id from position_samples")] == [keep]

    async def test_still_deletes_one_that_has_no_samples_at_all(self, start):
        h = start_with(start)
        id_ = created201(await post(h, condor()))
        assert (await delete(h, id_)).status_code == 204


class TestClosingAHoldingKeepsIt:
    """ADR 0022. The harness's clock is 2026-10-02T05:26Z, which is still 2026-10-02 in New York."""

    @staticmethod
    async def close(h, id_, payload=None):
        return await h.call(f"/positions/{id_}/close", **json_body({} if payload is None else payload))

    @staticmethod
    def monitor_row(h, id_):
        row = h.db.execute("select enabled, disabled_reason from monitors where id = ?", (id_,)).fetchone()
        return None if row is None else {"enabled": row[0], "disabled_reason": row[1]}

    @staticmethod
    def add_sample(h, position_id, observed_on):
        h.db.execute(
            "insert into position_samples (position_id, observed_on, dte, cost_to_close) values (?, ?, 30, 2.5)",
            (position_id, observed_on),
        )

    @staticmethod
    def sample_count(h, position_id):
        return h.db.execute("select count(*) from position_samples where position_id = ?", (position_id,)).fetchone()[0]

    async def test_records_the_day_and_the_exit_and_keeps_the_legs_the_entry_and_the_samples(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor(contracts=2)))
        self.add_sample(h, pid, "2026-10-01")

        resp = await self.close(h, pid, {"exit": 0.4})
        data = resp.json()
        assert resp.status_code == 200, json.dumps(data)
        assert {k: data[k] for k in ("id", "closed_on", "exit", "entry", "legs", "realized_points")} == {
            "id": pid,
            "closed_on": "2026-10-02",
            "exit": 0.4,
            "entry": 3.0,
            "legs": CONDOR_LEGS,
            # Entry less Exit across the contracts held, in points: P&L is money and needs a quote
            "realized_points": 5.2,
        }
        assert data["disabled_monitors"] == []
        assert self.sample_count(h, pid) == 1, "the history survives the close"

    async def test_closes_without_an_exit_and_then_says_nothing_about_what_it_made(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        data = (await self.close(h, pid)).json()
        assert (data["closed_on"], data["exit"], data["realized_points"]) == ("2026-10-02", None, None)

    async def test_takes_the_day_it_was_closed_when_it_is_given_the_way_opened_is(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor(opened_at="2026-09-01")))
        data = (await self.close(h, pid, {"exit": 0.4, "closed_on": "20260930"})).json()
        assert data["closed_on"] == "2026-09-30"

    async def test_defaults_to_the_expiry_for_a_holding_closed_after_it_since_nothing_is_held_past_one(self, start):
        # an iron condor that expired worthless on 09-25 and was only told to the app today
        h = start_with(start)
        pid = created201(await post(h, condor(strike_date="2026-09-25")))
        data = (await self.close(h, pid, {"exit": 0})).json()
        assert (data["closed_on"], data["exit"], data["realized_points"]) == ("2026-09-25", 0, 3)

    async def test_refuses_a_day_before_it_was_opened_and_a_day_after_its_expiry(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor(opened_at="2026-09-01")))
        early = await self.close(h, pid, {"closed_on": "2026-08-31"})
        assert early.status_code == 422
        assert "before it was opened" in early.json()["detail"]
        late = await self.close(h, pid, {"closed_on": "2026-12-19"})
        assert late.status_code == 422
        assert "after its expiry" in late.json()["detail"]
        assert (await h.call("/positions")).json()[0]["closed_on"] is None, "and nothing was written"

    async def test_refuses_an_impossible_date_and_an_exit_that_is_not_a_number(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        assert (await self.close(h, pid, {"closed_on": "2026-13-01"})).status_code == 422
        assert (await self.close(h, pid, {"exit": "0.40"})).status_code == 422

    async def test_is_409_for_a_holding_already_closed_and_keeps_what_the_first_close_said(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        await self.close(h, pid, {"exit": 0.4})
        again = await self.close(h, pid, {"exit": 9})
        assert again.status_code == 409
        assert again.json()["detail"] == "position '1016_IC' is already closed"
        assert (await h.call("/positions")).json()[0]["exit"] == 0.4

    async def test_is_a_404_for_a_holding_that_was_never_there(self, start):
        h = start_with(start)
        assert (await self.close(h, "nope", {"exit": 0.4})).status_code == 404

    async def test_disables_the_rules_watching_it_says_which_and_keeps_them(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        leg = await make_monitor(h, strike_date=EXPIRY, option_type="CALL", strike=8050)
        data = (await self.close(h, pid, {"exit": 0.4})).json()
        assert data["disabled_monitors"] == [{"id": leg, "code": build_spx_code(EXPIRY, "CALL", 8050)}]
        assert self.monitor_row(h, leg) == {"enabled": 0, "disabled_reason": "holding-closed"}
        # ...and it stops claiming the holding, so nothing alive is ever valued against a closed one
        assert links(h, leg) == ([], None)

    async def test_leaves_a_rule_already_off_as_the_owner_left_it_and_does_not_claim_to_have_disabled_it(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        leg = await make_monitor(h, strike_date=EXPIRY, option_type="CALL", strike=8050)
        await h.call(f"/monitors/{leg}", **{**json_body({"enabled": False}), "method": "PATCH"})
        data = (await self.close(h, pid, {"exit": 0.4})).json()
        assert data["disabled_monitors"] == []
        assert self.monitor_row(h, leg) == {"enabled": 0, "disabled_reason": "manual"}

    async def test_disables_a_rule_spanning_two_holdings_when_either_closes_since_it_would_value_legs_no_longer_held(
        self, start
    ):
        h = start_with(start)
        calls = await make_position(h, "1016_bs_8050", EXPIRY, CONDOR_LEGS[:2])
        puts = await make_position(h, "1016_bp_7100", EXPIRY, CONDOR_LEGS[2:])
        both = created201(
            await h.call(
                "/monitors",
                **json_body(
                    {
                        "name": "1016_IC",
                        "strike_date": EXPIRY,
                        "field": "option_delta",
                        "threshold": 0.2,
                        "direction": "above",
                        "legs": [
                            {"sign": -1, "option_type": "CALL", "strike": 8050},
                            {"sign": -1, "option_type": "PUT", "strike": 7100},
                        ],
                    }
                ),
            )
        )
        assert links(h, both)[0] == sorted([calls, puts])

        await self.close(h, puts, {"exit": 0.1})
        assert self.monitor_row(h, both) == {"enabled": 0, "disabled_reason": "holding-closed"}
        # the link to the holding still held is kept, as deleting the other spread would keep it
        assert links(h, both)[0] == [calls]

    async def test_is_listed_with_what_it_made_and_left_out_of_everything_live(self, start):
        calls = 0

        async def fetch(codes):
            nonlocal calls
            calls += 1
            return await priced_fetcher(codes)

        h = start_with(start, fetch)
        pid = created201(await post(h, condor()))
        await self.close(h, pid, {"exit": 0.4})

        [listed] = (await h.call("/positions")).json()
        assert (listed["id"], listed["closed_on"], listed["exit"], listed["realized_points"]) == (
            pid,
            "2026-10-02",
            0.4,
            2.6,
        )
        calls = 0
        assert (await h.call("/positions/values")).json() == [], "nothing open is valued"
        assert calls == 0, "and the Provider is asked nothing"

    async def test_never_adopts_a_new_rule_onto_a_closed_holding(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        await self.close(h, pid, {"exit": 0.4})
        leg = await make_monitor(h, strike_date=EXPIRY, option_type="CALL", strike=8050)
        assert links(h, leg) == ([], None)

    async def test_lets_the_same_contracts_be_held_again_and_the_new_holding_adopts_the_rules(self, start):
        h = start_with(start)
        first = created201(await post(h, condor()))
        await self.close(h, first, {"exit": 0.4})
        leg = await make_monitor(h, strike_date=EXPIRY, option_type="CALL", strike=8050)
        again = created201(await post(h, condor(name="1016_IC_again")))
        assert links(h, leg) == ([again], "leg")

    async def test_can_still_be_deleted_for_a_holding_recorded_by_mistake_and_its_samples_go_with_it(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        self.add_sample(h, pid, "2026-10-01")
        await self.close(h, pid, {"exit": 0.4})
        assert (await delete(h, pid)).status_code == 204
        assert self.sample_count(h, pid) == 0

    async def test_hands_a_rule_to_the_holding_that_still_holds_its_contract_and_leaves_it_on_a_roll(self, start):
        # Found in review: the close disabled the rule, unlinked it, and adoption then linked it to the
        # rolled holding — leaving the new trade's alarm OFF, as "holding-closed", with no notice. A rule
        # is switched off only when something it names is no longer held by anything open.
        h = start_with(start)
        old = created201(await post(h, condor()))
        leg = await make_monitor(h, strike_date=EXPIRY, option_type="CALL", strike=8050)
        # the roll: a new call spread sharing the short strike, recorded before the old one is closed
        rolled = await make_position(
            h,
            "1016_bs_8050_rolled",
            EXPIRY,
            [
                {"side": "short", "option_type": "CALL", "strike": 8050},
                {"side": "long", "option_type": "CALL", "strike": 8100},
            ],
        )
        assert links(h, leg)[0] == [old], "linked to the old holding until it closes"

        data = (await self.close(h, old, {"exit": 0.4})).json()
        assert data["disabled_monitors"] == []
        assert self.monitor_row(h, leg) == {"enabled": 1, "disabled_reason": None}
        assert links(h, leg) == ([rolled], "leg")

    async def test_closes_on_the_new_york_market_day_not_the_utc_one(self, start):
        # 02:00 UTC on the 10th is 21:00 on the 9th in New York: every clock the suite used fell on the
        # same date in both, which is how a UTC date passed for a market one
        h = start_with(start)
        h.now = datetime(2026, 11, 10, 2, 0, tzinfo=UTC)
        pid = created201(await post(h, condor()))
        assert (await self.close(h, pid, {"exit": 0.4})).json()["closed_on"] == "2026-11-09"

    async def test_refuses_a_day_that_has_not_come_yet_in_new_york(self, start):
        h = start_with(start)
        h.now = datetime(2026, 11, 10, 2, 0, tzinfo=UTC)
        pid = created201(await post(h, condor()))
        early = await self.close(h, pid, {"closed_on": "2026-11-10"})
        assert early.status_code == 422
        assert "after today" in early.json()["detail"]

    async def test_reads_no_sample_after_the_day_it_closed_and_deletes_none_when_the_close_is_backdated(self, start):
        # the sweep sampled it on the 2nd and 3rd, then the owner recorded that it closed on the 2nd: what
        # it was worth after it was sold is not its history, but nothing is thrown away either
        h = start_with(start)
        pid = created201(await post(h, condor(opened_at="2026-09-01")))
        ivs = lambda v: json.dumps({c: v for c in leg_codes()})
        for on, dte, iv in (("2026-09-01", 45, 10), ("2026-09-02", 44, 11), ("2026-09-03", 43, 15)):
            h.db.execute(
                """insert into position_samples (position_id, observed_on, dte, cost_to_close, legs_iv, legs_vega)
                   values (?, ?, ?, 3.0, ?, ?)""",
                (pid, on, dte, ivs(iv), ivs(4)),
            )
        await self.close(h, pid, {"exit": 0.4, "closed_on": "2026-09-02"})
        vol = (await h.call(f"/positions/{pid}/vol")).json()
        assert vol["to"] == "2026-09-02", "measured to the close, not past it"
        assert self.sample_count(h, pid) == 3, "and every sample is still stored"

    async def test_corrects_the_exit_and_the_day_after_the_close_which_a_mistyped_close_needs(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor(opened_at="2026-09-01")))
        self.add_sample(h, pid, "2026-09-02")
        await self.close(h, pid, {"exit": 0.4})
        resp = await patch(h, pid, {"exit": 0.45, "closed_on": "2026-09-30"})
        assert resp.status_code == 200
        data = resp.json()
        assert (data["exit"], data["closed_on"], data["realized_points"]) == (0.45, "2026-09-30", 2.55)
        assert self.sample_count(h, pid) == 1, "without losing the history a delete would"

    async def test_clears_an_exit_back_to_blank_as_a_close_may_leave_it_and_says_nothing_about_what_it_made(
        self, start
    ):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        await self.close(h, pid, {"exit": 0.4})
        resp = await patch(h, pid, {"exit": None})
        assert resp.status_code == 200
        data = resp.json()
        assert (data["exit"], data["realized_points"], data["closed_on"]) == (None, None, "2026-10-02")

    async def test_refuses_an_exit_or_a_close_day_on_a_holding_still_held(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor()))
        resp = await patch(h, pid, {"exit": 0.4})
        assert resp.status_code == 422
        assert resp.json()["detail"] == "position '1016_IC' is not closed: close it first"
        assert (await patch(h, pid, {"closed_on": "2026-10-01"})).status_code == 422

    async def test_holds_a_corrected_day_to_the_same_three_bounds_as_the_close(self, start):
        h = start_with(start)
        pid = created201(await post(h, condor(opened_at="2026-09-01")))
        await self.close(h, pid, {"exit": 0.4})
        assert "before it was opened" in (await patch(h, pid, {"closed_on": "2026-08-31"})).json()["detail"]
        assert "after today" in (await patch(h, pid, {"closed_on": "2026-10-03"})).json()["detail"]
        assert (await h.call("/positions")).json()[0]["closed_on"] == "2026-10-02", "and nothing was written"


def insert_holding(h, name, strike_date, legs, **over):
    """A holding stored as POST /positions stores one, with what the route would refuse to write."""
    row = {
        "id": name.ljust(32, "0"),
        "name": name,
        "strategy": None,
        "strike_date": strike_date,
        "contracts": 1,
        "entry": None,
        "legs": json.dumps(legs, separators=(",", ":")),
        "created_at": "2026-10-02 05:26:06.299000",
        "opened_at": None,
        "manage_notified_at": None,
        "closed_on": None,
        "exit": None,
        "qty_corrected_at": None,
        "target_notified_at": None,
        **over,
    }
    insert_position(h.db, row)
    return row["id"]


class TestWhatOnlyThePythonCanGetWrong:
    async def test_answers_the_stored_holding_in_the_shape_the_dashboard_reads(self, start):
        # created_at converts to DISPLAY_TZ; opened_at is a calendar day and does not; the manage-by
        # stamp is the sweep's bookkeeping and is not served
        h = start()
        insert_holding(
            h, "dec-condor", "2026-12-18", CONDOR_LEGS, strategy="iron condor", entry=6.4, opened_at="2026-10-12"
        )
        assert (await h.call("/positions")).json() == [
            {
                "id": "dec-condor".ljust(32, "0"),
                "name": "dec-condor",
                "strategy": "iron condor",
                "strike_date": "2026-12-18",
                "contracts": 1,
                "entry": 6.4,
                "legs": CONDOR_LEGS,
                "created_at": "2026-10-02 13:26:06+08:00",
                "opened_at": "2026-10-12",
                # still held: no close, no exit, and nothing realized yet (ADR 0022)
                "closed_on": None,
                "exit": None,
                "realized_points": None,
                "unreadable": None,
            }
        ]

    async def test_is_an_empty_list_with_nothing_held(self, start):
        assert (await start().call("/positions")).json() == []

    @pytest.mark.parametrize(
        ("why", "legs"),
        [
            # the side the TypeScript's schema is written to refuse: a stored leg that still said "sold"
            # would otherwise be served, and read by the dashboard as long (ADR 0013)
            ("an old side", [{"side": "sold", "option_type": "CALL", "strike": 8050}]),
            # pydantic's default would serve 8050.0; zod's z.number() refuses a string
            ("a strike as text", [{"side": "short", "option_type": "CALL", "strike": "8050"}]),
            # pydantic's default reads true as 1.0; zod refuses it
            ("a strike as a boolean", [{"side": "short", "option_type": "CALL", "strike": True}]),
            ("a leg with a field missing", [{"side": "short", "strike": 8050}]),
            ("legs that are not a list", {"side": "short"}),
        ],
    )
    async def test_lists_a_stored_holding_its_reader_refuses_as_unreadable(self, start, why, legs):
        # once a 500 in the dashboard's shape, as zod's parse failing inside `reply` was in the
        # TypeScript: since #422 the reader refuses it first, and it is listed with no legs and why
        h = start()
        insert_holding(h, "bad", "2026-12-18", legs)
        resp = await h.call("/positions")
        assert resp.status_code == 200, why
        [row] = resp.json()
        assert (row["legs"], row["unreadable"] is not None) == ([], True), why

    async def test_lists_a_holding_whose_exit_is_not_finite_and_never_writes_infinity(self, start):
        # SQLite's REAL holds an infinity, which zod refuses and json.dumps would write as `Infinity`. A 500
        # for the whole list until the reader checked the Exit too (#574), as it had the Entry since #572
        h = start()
        insert_holding(h, "inf", "2026-12-18", CONDOR_LEGS)
        h.db.execute("update positions set closed_on = '2026-10-01', exit = ?", (math.inf,))
        resp = await h.call("/positions")
        [row] = resp.json()
        assert (resp.status_code, row["exit"], row["unreadable"]) == (
            200,
            None,
            "position inf cannot be read: exit must be a finite number or null",
        )

    async def test_drops_a_key_a_stored_leg_carries_that_the_schema_does_not_name(self, start):
        # zod's object strips unknown keys, and so does the model
        h = start()
        insert_holding(h, "extra", "2026-12-18", [{**CONDOR_LEGS[0], "note": "rolled"}])
        assert (await h.call("/positions")).json()[0]["legs"] == [CONDOR_LEGS[0]]

    async def test_reads_stored_legs_as_json_parse_does_refusing_nan(self, start):
        # Python's json reads the bare token NaN, which is not JSON; JSON.parse refuses the whole row.
        # In a key the schema strips, so the model cannot be what refuses it — and since #422 the row
        # is listed as unreadable rather than failing the list
        h = start()
        insert_holding(h, "nan", "2026-12-18", [])
        legs = '[{"side":"short","option_type":"CALL","strike":8050,"note":NaN}]'
        h.db.execute("update positions set legs = ? where name = 'nan'", (legs,))
        resp = await h.call("/positions")
        assert resp.status_code == 200
        [row] = resp.json()
        assert (row["legs"], row["unreadable"] is not None) == ([], True)

    async def test_stores_the_legs_as_json_stringify_writes_them(self, start):
        # both backends write one file, and a strike Python wrote as 8050.0 would be a second spelling
        # of the same leg (db/values.py)
        h = start_with(start)
        id_ = created201(await post(h, condor(legs=[{**CONDOR_LEGS[0], "note": "rolled"}, CONDOR_LEGS[1]])))
        stored = h.db.execute("select legs from positions where id = ?", (id_,)).fetchone()[0]
        assert stored == (
            '[{"side":"short","option_type":"CALL","strike":8050},{"side":"long","option_type":"CALL","strike":8075}]'
        )

    @pytest.mark.parametrize("field", ["entry", "contracts", "strategy", "opened_at"])
    async def test_a_patch_refuses_a_null_rather_than_reading_it_as_not_sent(self, start, field):
        # zod's `.optional()` refuses an explicit null, so None in the route can only mean "not sent";
        # a null that slipped through would answer "nothing to update", or change nothing and say 200
        h = start_with(start)
        id_ = created201(await post(h, condor()))
        resp = await patch(h, id_, {field: None})
        assert resp.status_code == 422
        assert resp.json()["detail"] != "nothing to update"

    async def test_a_sample_map_that_is_not_an_object_costs_the_figure_never_the_request(self, start):
        # the shape check is the route's own: the library's sample takes a map or None, and an array
        # handed to it would be refused there — a 500 — where the TypeScript's route answers null
        h = start_with(start)
        id_ = created201(await post(h, condor(opened_at="2026-10-06")))
        TestWhatVolDidToAHoldingOverItsOwnSamples.sample(h, id_, "2026-10-06", 45, [1, 2], flat(4))
        resp = await h.call(f"/positions/{id_}/vol")
        assert (resp.status_code, resp.json()["vol"]) == (200, None)

    async def test_serves_the_vol_figure_under_from_which_python_cannot_name_a_field(self, start):
        h = start_with(start)
        id_ = created201(await post(h, condor(opened_at="2026-10-06")))
        resp = await h.call(f"/positions/{id_}/vol")
        assert list(resp.json()) == [
            "vol",
            "from",
            "to",
            "days",
            "reason",
            "at",
            "timing",
            "gap",
            "gap_reason",
            "rest",
            "vega",
            "cover",
            "cover_reason",
        ]

    async def test_answers_a_method_no_route_serves_on_these_paths_as_hono_does(self, start):
        # `/{id}` is routed for PATCH and DELETE only, and `/values` for GET only: Starlette would
        # answer the rest with a 405, where Hono answers its plain-text 404
        h = start_with(start)
        for method, path in (("GET", "/positions/x"), ("POST", "/positions/values"), ("PUT", "/positions/x")):
            resp = await h.call(path, method=method)
            assert (resp.status_code, resp.text) == (404, "404 Not Found"), (method, path)


#: a 1×2 put ratio: one leg per contract, the short one held twice over (#351)
RATIO = [
    {"side": "long", "option_type": "PUT", "strike": 7100},
    {"side": "short", "option_type": "PUT", "strike": 7075, "qty": 2},
]


class TestAQuantityPerLeg:
    """#351: one leg per contract, with a quantity, recorded as given and drawn with it."""

    async def test_records_a_legs_quantity_and_a_quantity_of_one_as_none(self, start):
        h = start_with(start)
        created201(await post(h, condor(name="ratio", legs=RATIO)))
        created201(await post(h, condor(name="ones", legs=[{**leg, "qty": 1} for leg in RATIO])))

        def stored(name):
            return json.loads(h.db.execute("select legs from positions where name = ?", (name,)).fetchone()[0])

        assert stored("ratio") == RATIO
        assert stored("ones") == [{k: v for k, v in leg.items() if k != "qty"} for leg in RATIO]

    async def test_draws_a_holdings_payoff_with_its_quantities(self, start):
        h = start_with(start)
        id_ = created201(await post(h, condor(name="ratio", legs=RATIO, entry=0.5, contracts=1)))
        payoff = (await h.call(f"/positions/{id_}/payoff")).json()
        # below the short strike two puts are owed against one held
        assert payoff["slope_below"] == 1
        assert payoff["at_strikes"] == [{"spx": 7075, "pnl": 25.5}, {"spx": 7100, "pnl": 0.5}]


#: a 1×3 typed where a 1×2 was meant: one P7100 bought, the P7075 sold three times over (#359)
TYPED = [
    {"side": "long", "option_type": "PUT", "strike": 7100},
    {"side": "short", "option_type": "PUT", "strike": 7075, "qty": 3},
]
MEANT = [
    {"side": "long", "option_type": "PUT", "strike": 7100},
    {"side": "short", "option_type": "PUT", "strike": 7075, "qty": 2},
]
SHORT = build_spx_code(EXPIRY, "PUT", 7075)
TAIL = ": only a leg's quantity can be corrected — a different structure is a different holding"


class TestCorrectingAHeldLegsQuantity:
    """#359: a quantity typed wrong is corrected in place, keeping the holding and its samples."""

    @staticmethod
    async def held(h, legs=TYPED):
        """The holding recorded through the add form's route, with its value rule and its short leg's Δ."""
        resp = await h.call(
            "/spreads",
            **json_body(
                {
                    "strike_date": EXPIRY,
                    "spreads": [
                        {
                            "name": "ratio",
                            "legs": legs,
                            "held": True,
                            "entry": 0.5,
                            "opened_at": "2026-10-01",
                            "monitors": [
                                {"threshold": 1.0},
                                {"option_type": "PUT", "strike": 7075, "threshold": 0.3},
                            ],
                        }
                    ],
                }
            ),
        )
        assert resp.status_code == 201, resp.text
        return h.db.execute("select id from positions where name = 'ratio'").fetchone()[0]

    @staticmethod
    def rule(h, code):
        row = h.db.execute(
            "select id, legs, scope, triggered, last_alarm_at from monitors where code = ?", (code,)
        ).fetchone()
        return dict(zip(("id", "legs", "scope", "triggered", "last_alarm_at"), row, strict=True))

    @staticmethod
    def stored(h, id_):
        row = h.db.execute("select legs, qty_corrected_at, entry from positions where id = ?", (id_,)).fetchone()
        return {"legs": json.loads(row[0]), "qty_corrected_at": row[1], "entry": row[2]}

    @staticmethod
    def ringing(h, code):
        h.db.execute(
            "update monitors set triggered = 1, last_alarm_at = '2026-10-01 15:00:00.000000' where code = ?", (code,)
        )

    @staticmethod
    def sample_on(h, id_, on, dte, at, cost=1.5):
        h.db.execute(
            """insert into position_samples (position_id, observed_on, dte, cost_to_close, observed_at)
               values (?, ?, ?, ?, ?)""",
            (id_, on, dte, cost, at),
        )

    @staticmethod
    async def refused(h, id_, payload):
        resp = await patch(h, id_, payload)
        data = resp.json()
        assert resp.status_code == 422, json.dumps(data)
        return data["detail"]

    async def test_corrects_a_1x3_to_a_1x2_keeping_every_sample_and_stamping_when(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        self.sample_on(h, id_, "2026-10-01", 78, "2026-10-01 19:59:00.000000", 1.4)
        resp = await patch(h, id_, {"legs": MEANT})
        assert resp.status_code == 200, resp.text
        assert resp.json()["legs"] == MEANT
        assert self.stored(h, id_)["legs"] == MEANT
        assert self.stored(h, id_)["qty_corrected_at"] == "2026-10-02 05:26:06.299000"
        # kept as it was: summed under the 1×3, and nothing stored can re-sum it
        assert h.db.execute(
            "select observed_on, cost_to_close from position_samples where position_id = ?", (id_,)
        ).fetchall() == [("2026-10-01", 1.4)]

    async def test_takes_the_legs_in_any_order_and_keeps_them_in_the_order_they_were_recorded(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        assert (await patch(h, id_, {"legs": MEANT[::-1]})).status_code == 200
        assert self.stored(h, id_)["legs"] == MEANT

    async def test_stores_a_corrected_quantity_of_one_as_none(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        assert (await patch(h, id_, {"legs": [TYPED[0], {**TYPED[1], "qty": 1}]})).status_code == 200
        assert self.stored(h, id_)["legs"] == [
            {"side": "long", "option_type": "PUT", "strike": 7100},
            {"side": "short", "option_type": "PUT", "strike": 7075},
        ]

    async def test_takes_a_watch_rule_kept_beside_it_under_its_name_with_it_so_the_name_keeps_one_structure(
        self, start
    ):
        # #501: the watch rule on the 1×3, then the 1×3 held beside it, under the same name
        h = start_with(start)
        watched = (
            await h.call(
                "/spreads",
                **json_body(
                    {
                        "strike_date": EXPIRY,
                        "spreads": [{"name": "ratio", "legs": TYPED, "held": False, "monitors": [{"threshold": 0.8}]}],
                    }
                ),
            )
        ).json()
        kept = watched["monitors"][0]["id"]
        id_ = await self.held(h)
        # both ringing: a rule whose legs change is a new rule, unrung
        self.ringing(h, "ratio")
        answer = (await patch(h, id_, {"legs": MEANT})).json()
        legs, triggered, alarm, scope = h.db.execute(
            "select legs, triggered, last_alarm_at, scope from monitors where id = ?", (kept,)
        ).fetchone()
        assert json.loads(legs) == [
            {"sign": 1, "option_type": "PUT", "strike": 7100},
            {"sign": -1, "option_type": "PUT", "strike": 7075, "qty": 2},
        ]
        assert (triggered, alarm, scope) == (0, None, None)
        assert kept in [m["id"] for m in answer["followed_monitors"]]
        assert h.db.execute("select count(*) from monitor_positions where monitor_id = ?", (kept,)).fetchone()[0] == 0
        # a later combo under the name on the corrected legs is the same structure
        more = await h.call(
            "/spreads",
            **json_body(
                {
                    "strike_date": EXPIRY,
                    "spreads": [{"name": "ratio", "legs": MEANT, "held": False, "monitors": [{"threshold": 3}]}],
                }
            ),
        )
        assert more.status_code == 201, more.json()

    async def test_leaves_a_watch_rule_under_its_name_that_never_valued_its_old_structure_alone(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        # a row from before a name meant one structure: the 1×1 under the holding's name
        h.db.execute(
            """insert into monitors (id, code, strike_date, option_type, strike, field, threshold, direction,
            compare, legs, enabled, triggered, created_at) values ('w11', 'ratio', ?, 'CMB', 0, 'mid_price', 0.8,
            'above', 'abs', '[{"sign":1,"option_type":"PUT","strike":7100},{"sign":-1,"option_type":"PUT","strike":7075}]',
            1, 0, '2026-10-01 00:00:00.000000')""",
            (EXPIRY,),
        )
        await patch(h, id_, {"legs": MEANT})
        assert json.loads(h.db.execute("select legs from monitors where id = 'w11'").fetchone()[0]) == [
            {"sign": 1, "option_type": "PUT", "strike": 7100},
            {"sign": -1, "option_type": "PUT", "strike": 7075},
        ]

    async def test_takes_its_value_rule_with_it_as_a_new_rule_same_name_the_new_quantities_unrung(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        self.ringing(h, "ratio")
        self.ringing(h, SHORT)
        answer = (await patch(h, id_, {"legs": MEANT})).json()
        value = self.rule(h, "ratio")
        # what happened, said by the service: the page words its account from this (#359's review)
        assert (answer["followed_monitors"], answer["rescoped_monitors"]) == (
            [{"id": value["id"], "code": "ratio"}],
            [],
        )
        assert json.loads(value["legs"]) == [
            {"sign": 1, "option_type": "PUT", "strike": 7100},
            {"sign": -1, "option_type": "PUT", "strike": 7075, "qty": 2},
        ]
        assert (value["scope"], value["triggered"], value["last_alarm_at"]) == ("all", 0, None)
        # the short leg's Δ is one contract's whatever the quantity: nothing about it changed
        delta = self.rule(h, SHORT)
        assert (delta["legs"], delta["scope"], delta["triggered"], delta["last_alarm_at"]) == (
            None,
            "leg",
            1,
            "2026-10-01 15:00:00.000000",
        )
        assert links(h, value["id"]) == ([id_], "all")

    async def test_gives_a_rule_that_watched_other_quantities_the_scope_it_now_has(self, start):
        # a 1×1 watch rule on the same two contracts was `leg` of the 1×3; corrected to a 1×1, the holding
        # IS what it values. It is not re-quantified: it never valued the holding's structure
        h = start_with(start)
        id_ = await self.held(h)
        watch = await make_monitor(
            h,
            name="w11",
            strike_date=EXPIRY,
            field="mid_price",
            threshold=9,
            legs=[
                {"sign": 1, "option_type": "PUT", "strike": 7100},
                {"sign": -1, "option_type": "PUT", "strike": 7075},
            ],
        )
        assert links(h, watch) == ([id_], "leg")
        self.ringing(h, "w11")
        answer = (await patch(h, id_, {"legs": [TYPED[0], {**TYPED[1], "qty": 1}]})).json()
        assert answer["rescoped_monitors"] == [{"id": watch, "code": "w11", "scope": "all"}]
        assert [m["code"] for m in answer["followed_monitors"]] == ["ratio"]
        assert links(h, watch) == ([id_], "all")
        assert json.loads(self.rule(h, "w11")["legs"]) == [
            {"sign": 1, "option_type": "PUT", "strike": 7100},
            {"sign": -1, "option_type": "PUT", "strike": 7075},
        ]
        assert self.rule(h, "w11")["triggered"] == 1, "its figure means what it meant"
        # and the holding's own rule, which followed, is still all of it
        assert links(h, self.rule(h, "ratio")["id"]) == ([id_], "all")

    async def test_takes_a_rule_spanning_two_holdings_with_it_in_the_wing_that_was_corrected(self, start):
        h = start_with(start)
        calls = await make_position(h, "calls", EXPIRY, CONDOR_LEGS[:2])
        puts = await make_position(h, "puts", EXPIRY, CONDOR_LEGS[2:])
        condor_rule = await make_monitor(
            h,
            name="ic",
            strike_date=EXPIRY,
            field="mid_price",
            threshold=9,
            legs=[
                {
                    "sign": -1 if leg["side"] == "short" else 1,
                    "option_type": leg["option_type"],
                    "strike": leg["strike"],
                }
                for leg in CONDOR_LEGS
            ],
        )
        assert links(h, condor_rule) == (sorted([calls, puts]), "all")
        resp = await patch(h, puts, {"legs": [{**CONDOR_LEGS[2], "qty": 2}, CONDOR_LEGS[3]]})
        assert resp.status_code == 200, resp.text
        assert [leg.get("qty", 1) for leg in json.loads(self.rule(h, "ic")["legs"])] == [1, 1, 2, 1]
        assert links(h, condor_rule) == (sorted([calls, puts]), "all")

    async def test_refuses_a_correction_under_a_rule_that_also_covers_a_holding_that_cannot_be_read(self, start):
        # #572: writing nothing
        h = start_with(start)
        await make_position(h, "calls", EXPIRY, CONDOR_LEGS[:2])
        puts = await make_position(h, "puts", EXPIRY, CONDOR_LEGS[2:])

        def signed(legs):
            return [
                {
                    "sign": -1 if leg["side"] == "short" else 1,
                    "option_type": leg["option_type"],
                    "strike": leg["strike"],
                }
                for leg in legs
            ]

        # the holding's own value rule, which alone would follow the correction, beside the one over both
        rule = {"strike_date": EXPIRY, "field": "mid_price", "threshold": 9}
        await make_monitor(h, name="own", legs=signed(CONDOR_LEGS[2:]), **rule)
        await make_monitor(h, name="ic", legs=signed(CONDOR_LEGS), **rule)
        h.db.execute("update positions set legs = 'not json' where name = 'calls'")

        def everything():
            return [
                h.db.execute(f"select * from {table}").fetchall()
                for table in ("positions", "monitors", "monitor_positions")
            ]

        before = everything()
        correction = {"legs": [{**CONDOR_LEGS[2], "qty": 2}, CONDOR_LEGS[3]]}
        assert (
            await self.refused(h, puts, {**correction, "entry": 9.9})
            == "cannot correct a quantity: rule 'ic' also covers 'calls', whose record cannot be read"
        )
        assert everything() == before

        # the damaged one gone, the same correction is made
        h.db.execute(
            "delete from monitor_positions where position_id = (select id from positions where name = 'calls')"
        )
        assert (await patch(h, puts, correction)).status_code == 200

    async def test_leaves_the_legs_of_a_rule_that_names_a_contract_twice_and_gives_it_the_scope_it_now_has(self, start):
        # a 1×3 written before #351 as three legs on one contract: no one leg can carry the quantity
        h = start_with(start)
        id_ = await self.held(h)
        legs = [{"sign": 1, "option_type": "PUT", "strike": 7100}] + [
            {"sign": -1, "option_type": "PUT", "strike": 7075}
        ] * 3
        h.db.execute(
            """insert into monitors (id, code, strike_date, option_type, strike, field, threshold, direction,
                 compare, legs, scope, enabled, triggered, created_at)
               values ('old', 'old13', ?, 'CMB', 0, 'mid_price', 9, 'above', 'abs', ?, 'all', 1, 1,
                 '2026-10-01 00:00:00.000000')""",
            (EXPIRY, json.dumps(legs)),
        )
        h.db.execute("insert into monitor_positions (monitor_id, position_id) values ('old', ?)", (id_,))
        answer = (await patch(h, id_, {"legs": MEANT})).json()
        assert ([m["code"] for m in answer["followed_monitors"]], answer["rescoped_monitors"]) == (
            ["ratio"],
            [{"id": "old", "code": "old13", "scope": "leg"}],
        )
        assert json.loads(self.rule(h, "old13")["legs"]) == legs
        assert (self.rule(h, "old13")["scope"], self.rule(h, "old13")["triggered"]) == ("leg", 1)

    async def test_writes_the_legs_and_the_rest_of_the_patch_together(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        assert (await patch(h, id_, {"legs": MEANT, "entry": 0.75})).status_code == 200
        assert (self.stored(h, id_)["legs"], self.stored(h, id_)["entry"]) == (MEANT, 0.75)

    async def test_stamps_nothing_and_resets_nothing_when_no_quantity_changed(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        self.ringing(h, "ratio")
        answer = (await patch(h, id_, {"legs": TYPED})).json()
        assert (answer["followed_monitors"], answer["rescoped_monitors"]) == ([], [])
        assert self.stored(h, id_)["qty_corrected_at"] is None
        assert self.rule(h, "ratio")["triggered"] == 1

    async def test_refuses_anything_but_a_quantity_a_different_structure_is_a_different_holding(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        long, short = TYPED
        assert await self.refused(h, id_, {"legs": [long]}) == f"'ratio' has 2 legs, not 1{TAIL}"
        assert await self.refused(h, id_, {"legs": [long, {**short, "strike": 7050}]}) == (
            f"'ratio' has no PUT 7050 leg{TAIL}"
        )
        assert await self.refused(h, id_, {"legs": [long, {**short, "option_type": "CALL"}]}) == (
            f"'ratio' has no CALL 7075 leg{TAIL}"
        )
        assert await self.refused(h, id_, {"legs": [long, {**short, "side": "long"}]}) == (
            f"'ratio' is short PUT 7075, not long{TAIL}"
        )
        assert await self.refused(h, id_, {"legs": [long, long]}) == f"'ratio' is given PUT 7100 twice{TAIL}"
        assert self.stored(h, id_)["legs"] == TYPED, "and nothing was written"
        assert self.stored(h, id_)["qty_corrected_at"] is None

    async def test_refuses_a_quantity_of_none_of_more_than_ten_or_of_a_part(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        for qty in (0, 11, 1.5):
            assert "legs[1].qty" in await self.refused(h, id_, {"legs": [TYPED[0], {**TYPED[1], "qty": qty}]})
        assert self.stored(h, id_)["legs"] == TYPED

    async def test_refuses_a_closed_holding_its_quantities_are_part_of_the_record_it_closed_with(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        assert (await h.call(f"/positions/{id_}/close", **json_body({"exit": 0.2}))).status_code == 200
        assert await self.refused(h, id_, {"legs": MEANT}) == (
            "position 'ratio' is closed: a leg's quantity is corrected only while it is held"
        )
        assert self.stored(h, id_)["legs"] == TYPED

    async def test_marks_the_samples_observed_before_the_correction_and_says_when_it_was(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        self.sample_on(h, id_, "2026-09-30", 79, None)
        self.sample_on(h, id_, "2026-10-01", 78, "2026-10-01 19:59:00.000000")
        assert (await patch(h, id_, {"legs": MEANT})).status_code == 200
        # the day's row, written by a sweep after the correction, is summed under the 1×2
        self.sample_on(h, id_, "2026-10-02", 77, "2026-10-02 05:30:00.000000")
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert data["qty_corrected_at"] == "2026-10-02 13:26:06+08:00"
        assert [(s["observed_on"], s["before_correction"]) for s in data["samples"]] == [
            ("2026-09-30", True),
            ("2026-10-01", True),
            ("2026-10-02", False),
        ]

    async def test_marks_no_sample_of_a_holding_never_corrected(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        self.sample_on(h, id_, "2026-10-01", 78, None)
        data = (await h.call(f"/positions/{id_}/samples")).json()
        assert data["qty_corrected_at"] is None
        assert data["samples"][0]["before_correction"] is False

    async def test_measures_no_gap_from_a_cost_to_close_summed_before_the_correction(self, start):
        h = start_with(start)
        id_ = await self.held(h)
        self.sample_on(h, id_, "2026-10-01", 78, "2026-10-01 19:59:00.000000")
        assert (await h.call(f"/positions/{id_}/vol")).json()["gap"] is not None
        assert (await patch(h, id_, {"legs": MEANT})).status_code == 200
        after = (await h.call(f"/positions/{id_}/vol")).json()
        why = "the Cost to close of 20261001 was summed before a leg's quantity was corrected"
        assert [after[k] for k in ("gap", "gap_reason", "rest", "cover", "cover_reason")] == [
            None,
            why,
            None,
            None,
            why,
        ]
