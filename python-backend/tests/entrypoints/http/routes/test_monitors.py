"""`/monitors` and `/quotes`. Port of backend/src/entrypoints/http/routes/monitors.test.ts.

Every test comes across. "the links to positions" seeds its Positions directly, as the TypeScript's
does. What only the Python can get wrong is at the end.
"""

import json
import math
import re
from datetime import UTC, datetime

import pytest
from harness import days_from_now, json_body, link_before_the_transaction, poisonable, quoting
from optionality.contract import build_spx_code

# relative to the HARNESS's clock, not the real one — see NOW in tests/harness.py
days_ahead = days_from_now


def future() -> str:
    return days_ahead(30)


def single(**over):
    return {"strike_date": future(), "option_type": "CALL", "strike": 6500, "threshold": 0.6, **over}


COMBO = {
    "name": "sep-condor",
    "legs": [
        {"sign": 1, "option_type": "CALL", "strike": 8100},
        {"sign": -1, "option_type": "CALL", "strike": 8150},
    ],
    "threshold": 10,
    "direction": "below",
}


def combo(**over):
    return {**COMBO, "strike_date": future(), **over}


async def post(h, payload):
    return await h.call("/monitors", **json_body(payload))


async def patch(h, id_, payload):
    return await h.call(f"/monitors/{id_}", **{**json_body(payload), "method": "PATCH"})


async def remove(h, id_, query=""):
    return await h.call(f"/monitors/{id_}{query}", method="DELETE")


class TestTheRoundTrip:
    async def test_creates_lists_patches_and_deletes(self, start):
        h = start()
        created = await post(h, single())
        assert created.status_code == 201
        data = created.json()
        # uuid4 hex, like run ids — not a guessable sequence
        assert len(data["id"]) == 32
        assert re.fullmatch(r"US\.SPXW\d{6}C6500000", data["code"])
        assert data["field"] == "option_delta"
        assert data["enabled"] is True

        # an exact copy is refused, naming the rule (#501); a second rule on the field is not
        copy = await post(h, single())
        assert copy.status_code == 409
        assert copy.json()["detail"] == f"monitor for ({data['code']}, option_delta) already exists: |Δ| ≥ 0.60"
        second = await post(h, single(threshold=0.3))
        assert second.status_code == 201
        await h.call(f"/monitors/{second.json()['id']}", method="DELETE")

        listed = (await h.call("/monitors")).json()
        assert len(listed) == 1
        assert listed[0]["last_value"] is None
        assert listed[0]["triggered"] is False

        assert (await patch(h, data["id"], {"threshold": 0.5})).status_code == 200
        assert (await h.call("/monitors")).json()[0]["threshold"] == 0.5

        assert (await h.call(f"/monitors/{data['id']}", method="DELETE")).status_code == 204
        assert (await h.call("/monitors")).json() == []

    async def test_allows_the_same_contract_on_a_different_field(self, start):
        h = start()
        assert (await post(h, single())).status_code == 201
        assert (await post(h, single(field="mid_price", threshold=30))).status_code == 201

    async def test_is_a_404_for_a_monitor_that_was_never_there_and_says_which_noun_is_missing(self, start):
        # The status alone was asserted here, and on both doors: a mutation changing the PATCH handler's
        # not_found("monitor") to not_found("position") survived, which is a 404 reading "position not
        # found" about a monitor. Only /monitors/:id/total-entry stated the noun, so the two doors the
        # dashboard actually uses were the two that did not.
        h = start()
        for resp in [await patch(h, "nope", {"threshold": 1}), await h.call("/monitors/nope", method="DELETE")]:
            assert resp.status_code == 404
            assert resp.json() == {"detail": "monitor not found"}


class TestDatesAndShapes:
    async def test_normalises_a_compact_date_to_the_dashed_form(self, start):
        h = start()
        created = await post(h, single(strike_date=future().replace("-", "")))
        assert created.status_code == 201
        assert created.json()["strike_date"] == future()  # stored dashed regardless of input

    async def test_rejects_a_date_that_is_not_one_of_the_two_forms_and_an_impossible_one(self, start):
        h = start()
        for bad in ["18-12-2026", "2026-13-45", "2026-02-30", "nope"]:
            assert (await post(h, single(strike_date=bad))).status_code == 422, bad

    async def test_says_what_is_wrong_with_a_body_whichever_of_the_two_shapes_it_is(self, start):
        # The two shapes are one union, and a union that every member refuses answers "Invalid input"
        # and nothing else — so a date it cannot read, a missing threshold and a combo leg signed 2 all
        # read the same on the dashboard, which prints `detail` verbatim. The shape picks the member,
        # and the member says what it refused.
        h = start()

        async def detail(payload):
            resp = await post(h, payload)
            assert resp.status_code == 422
            return resp.json()["detail"]

        date = "✖ invalid strike_date '18 Dec': use YYYY-MM-DD or YYYYMMDD\n  → at strike_date"
        assert await detail(single(strike_date="18 Dec")) == date
        assert await detail(combo(strike_date="18 Dec")) == date, "and a combo's"
        no_threshold = {k: v for k, v in single().items() if k != "threshold"}
        assert await detail(no_threshold) == "✖ Invalid input: expected number, received undefined\n  → at threshold"
        assert (
            await detail(combo(legs=[{**COMBO["legs"][0], "sign": 2}, COMBO["legs"][1]]))
            == "✖ Invalid option: expected one of 1|-1\n  → at legs[0].sign"
        )

    async def test_reads_a_body_that_carries_legs_as_a_combo_and_refuses_it_as_one(self, start):
        # The union took this as a single-leg rule and dropped the legs without a word: the combo member
        # refused it for want of a name, and the single-leg member accepted it.
        h = start()
        resp = await post(h, single(legs=COMBO["legs"]))
        assert resp.status_code == 422
        assert resp.json()["detail"] == "✖ Invalid input: expected string, received undefined\n  → at name"

    async def test_rejects_an_option_type_that_is_not_call_or_put_and_a_direction_that_is_neither(self, start):
        h = start()
        assert (await post(h, single(option_type="FOO"))).status_code == 422
        assert (await post(h, single(direction="sideways"))).status_code == 422

    async def test_stores_a_below_direction_monitor_as_asked(self, start):
        h = start()
        created = await post(h, single(field="mid_price", threshold=30, direction="below"))
        assert created.json()["direction"] == "below"

    async def test_renders_timestamps_in_the_display_zone(self, start):
        h = start()
        assert (await post(h, single())).json()["created_at"].endswith("+08:00")


class TestThresholds:
    async def test_refuses_a_non_positive_threshold_in_abs_mode_everywhere_it_can_be_set(self, start):
        # abs comparison makes these never-firing (below) or always-firing (above)
        h = start()
        assert (await post(h, single(threshold=-4.05))).status_code == 422
        assert (await post(h, single(threshold=0))).status_code == 422
        assert (await post(h, combo(threshold=-1))).status_code == 422

        id_ = (await post(h, single())).json()["id"]
        assert (await patch(h, id_, {"threshold": -1})).status_code == 422

    async def test_says_which_rule_the_threshold_broke_not_merely_that_it_broke_one(self, start):
        # Only the 422 was asserted, so the two sentences were interchangeable: a mutation swapping them
        # broke nothing, and a signed zero could be refused with "must be positive when compare='abs'" —
        # an error naming a mode you did not use.
        h = start()
        abs_ = (await post(h, single(threshold=0, compare="abs"))).json()
        assert "must be positive when compare='abs'" in abs_["detail"], "the abs rule"

        signed = (await post(h, single(threshold=0, compare="signed"))).json()
        assert "signed threshold cannot be 0" in signed["detail"], "the signed rule"

        # and PATCH keeps its own shorter wording for the same two faults
        id_ = (await post(h, single())).json()["id"]
        patched_abs = (await patch(h, id_, {"threshold": 0, "compare": "abs"})).json()
        assert "must be positive when compare='abs'" in patched_abs["detail"]
        patched_signed = (await patch(h, id_, {"threshold": 0, "compare": "signed"})).json()
        assert "signed threshold cannot be 0" in patched_signed["detail"]

    async def test_allows_a_negative_threshold_in_signed_mode_and_refuses_exactly_zero(self, start):
        h = start()
        created = await post(
            h, single(strike=8100, field="mid_price", threshold=-4.05, direction="below", compare="signed")
        )
        assert created.status_code == 201
        data = created.json()
        assert data["compare"] == "signed"

        assert (await patch(h, data["id"], {"threshold": -5})).status_code == 200
        # a signed threshold of zero is a band of zero width that a value can sit exactly on
        assert (await patch(h, data["id"], {"threshold": 0})).status_code == 422
        assert (await post(h, single(strike=8150, field="mid_price", threshold=0, compare="signed"))).status_code == 422

    async def test_judges_a_patched_threshold_against_the_compare_mode_in_the_same_patch(self, start):
        h = start()
        id_ = (await post(h, single(option_type="PUT", strike=7800))).json()["id"]
        assert (await patch(h, id_, {"threshold": -1})).status_code == 422
        # the two together are legal; the threshold alone is not
        assert (await patch(h, id_, {"compare": "signed", "threshold": -1})).status_code == 200


class TestCombos:
    async def test_creates_one_under_the_name_the_trader_chose_with_the_combo_default_field(self, start):
        h = start()
        created = await post(h, combo())
        assert created.status_code == 201
        data = created.json()
        assert data["code"] == "sep-condor"
        assert data["field"] == "mid_price"  # combo default, not option_delta
        assert data["option_type"] == "CMB"
        assert len(data["legs"]) == 2

        assert (await post(h, combo())).status_code == 409  # an exact copy

    async def test_means_one_structure_by_a_name_other_legs_refused_the_same_legs_a_second_rule(self, start):
        h = start()
        await post(h, combo())
        puts = [{"sign": 1, "option_type": "PUT", "strike": 6000}, {"sign": -1, "option_type": "PUT", "strike": 6050}]
        other = await post(h, combo(legs=puts))
        assert other.status_code == 409
        assert other.json()["detail"] == "'sep-condor' already names a combo with other legs"
        # another expiry is another structure too
        assert (await post(h, combo(strike_date=days_ahead(45)))).status_code == 409
        stop = await post(h, combo(threshold=4, direction="above"))
        assert stop.status_code == 201
        assert len((await h.call("/monitors")).json()) == 2

    async def test_refuses_a_legs_quantity_in_words_rather_than_dropping_it(self, start):
        h = start()
        legs = [COMBO["legs"][0], {**COMBO["legs"][1], "qty": 2}]
        resp = await post(h, combo(name="ratio", legs=legs))
        assert resp.status_code == 422
        assert (
            resp.json()["detail"]
            == "✖ a combo here takes no quantity: record a ratio or a butterfly through POST /spreads\n  → at legs[1].qty"
        )
        assert (await h.call("/monitors")).json() == []

    async def test_needs_at_least_two_legs_to_be_a_combo_at_all(self, start):
        h = start()
        assert (await post(h, combo(name="x", legs=COMBO["legs"][:1]))).status_code == 422

    async def test_keeps_its_legs_through_an_edit_that_tries_to_carry_new_ones(self, start):
        # The legs define it; changing them would change what the alarm means. PUT refused that in prose
        # — "combo monitors cannot be edited in place; delete and recreate" — and went with the route in
        # #199. The protection is now structural: `MonitorPatch` has no `legs`, so the key is dropped
        # and the stored legs cannot be reached from any door.
        #
        # Stated as what the API DOES rather than as a refusal, because that is the truth and the
        # difference matters to anyone reading this file: the key is dropped silently, not rejected, so
        # the rest of the patch still applies. Worth pinning either way — a schema that gained a
        # passthrough, or a handler that started spreading `given` into `changes`, would edit the legs
        # of a live combo with nothing to show for it.
        h = start()
        created = (await post(h, combo())).json()
        assert len(created["legs"]) == 2
        resp = await patch(
            h, created["id"], {"threshold": 12, "legs": [{"sign": 1, "option_type": "CALL", "strike": 1}]}
        )
        assert resp.status_code == 200
        after = (await h.call("/monitors")).json()[0]
        assert after["threshold"] == 12  # the legal half went through
        assert after["legs"] == created["legs"]  # and the legs are exactly as created

    async def test_names_the_field_before_the_threshold_when_both_are_wrong(self, start):
        # Precedence, pinned on both doors. The route checked the combo field first and the bot checked
        # the threshold first, so one input had two answers depending on where you typed it;
        # create_monitor.py fixes one order and this is half of what holds it there (the other half is
        # the same test in the bot's suite). The field wins because it says the rule can never work,
        # while a threshold is a number you can correct.
        h = start()
        resp = await post(
            h,
            combo(
                name="both-wrong",
                field="option_implied_volatility",
                threshold=-1,
                legs=[
                    {"sign": 1, "option_type": "CALL", "strike": 8100},
                    {"sign": 1, "option_type": "CALL", "strike": 8150},
                ],
            ),
        )
        assert resp.status_code == 422
        assert "not additive" in resp.json()["detail"]

    async def test_cannot_watch_implied_volatility(self, start):
        # IV is intensive: two 20% legs are not a 40% combo. Summing it is meaningless, so the field is
        # refused at the gate rather than producing a nonsense alarm.
        h = start()
        resp = await post(
            h,
            combo(
                name="iv-combo",
                field="option_implied_volatility",
                legs=[
                    {"sign": 1, "option_type": "CALL", "strike": 8100},
                    {"sign": 1, "option_type": "CALL", "strike": 8150},
                ],
            ),
        )
        assert resp.status_code == 422
        assert resp.json()["detail"] == "combos cannot watch option_implied_volatility: it is not additive across legs"

    async def test_is_patchable_for_the_safe_fields_leaving_the_legs_alone(self, start):
        h = start()
        created = (await post(h, combo())).json()
        patched = await patch(h, created["id"], {"threshold": 25})
        assert patched.status_code == 200
        data = patched.json()
        assert data["threshold"] == 25
        assert data["legs"] == created["legs"]


class TestRenaming:
    async def test_keeps_the_monitor_s_history_which_recreating_it_would_lose(self, start):
        h = start()
        created = (await post(h, combo())).json()
        # a live, triggered monitor with history
        h.db.execute("update monitors set triggered = 1, last_value = 7.15 where id = ?", (created["id"],))

        renamed = await patch(h, created["id"], {"name": "sep-condor-v2"})
        assert renamed.status_code == 200
        data = renamed.json()
        assert data["code"] == "sep-condor-v2"
        assert data["triggered"] is True
        assert data["last_value"] == 7.15
        assert data["legs"] == created["legs"]
        assert data["created_at"] == created["created_at"]

    async def test_refuses_a_single_leg_monitor_whose_code_is_derived_from_its_contract(self, start):
        h = start()
        id_ = (await post(h, single())).json()["id"]
        resp = await patch(h, id_, {"name": "nope"})
        assert resp.status_code == 422
        assert re.search(r"only combo monitors can be renamed", resp.json()["detail"])

    async def test_refuses_a_name_of_other_legs_and_an_exact_copy_and_renames_this_rule_alone(self, start):
        h = start()
        a = (await post(h, combo())).json()
        b = (await post(h, combo(name="other"))).json()
        legs = [{"sign": 1, "option_type": "PUT", "strike": 6000}, {"sign": -1, "option_type": "PUT", "strike": 6050}]
        c = (await post(h, combo(name="puts", legs=legs))).json()
        taken = await patch(h, c["id"], {"name": a["code"]})
        assert taken.status_code == 409
        assert taken.json()["detail"] == "'sep-condor' already names a combo with other legs"
        copy = await patch(h, b["id"], {"name": a["code"]})
        assert copy.status_code == 409
        assert copy.json()["detail"] == "monitor for (sep-condor, mid_price) already exists: |value| ≤ 10.00"
        # the same legs at another threshold: a second rule on one spread, and only this one moves
        moved = await patch(h, b["id"], {"name": a["code"], "threshold": 12})
        assert moved.status_code == 200
        listed = (await h.call("/monitors")).json()
        assert sorted(m["code"] for m in listed) == ["puts", "sep-condor", "sep-condor"]


class TestPatching:
    async def test_changes_only_what_it_was_given(self, start):
        h = start()
        id_ = (await post(h, single())).json()["id"]
        patched = await patch(h, id_, {"threshold": 0.5, "direction": "below"})
        assert patched.status_code == 200
        data = patched.json()
        assert data["threshold"] == 0.5
        assert data["direction"] == "below"
        assert data["field"] == "option_delta"  # untouched

    async def test_refuses_an_empty_patch_rather_than_reporting_a_change_it_did_not_make(self, start):
        h = start()
        id_ = (await post(h, single())).json()["id"]
        resp = await patch(h, id_, {})
        assert resp.status_code == 422
        assert resp.json()["detail"] == "nothing to update"

    async def test_changes_every_field_a_rule_has_in_one_patch_what_it_watches_its_direction_its_compare(self, start):
        # the dashboard's editor sends whichever of the four changed (#292), and each must land
        h = start()
        id_ = (await post(h, single())).json()["id"]
        data = (
            await patch(h, id_, {"field": "mid_price", "direction": "below", "compare": "signed", "threshold": -1.5})
        ).json()
        assert [data["field"], data["direction"], data["compare"], data["threshold"]] == [
            "mid_price",
            "below",
            "signed",
            -1.5,
        ]
        assert (await h.call("/monitors")).json()[0]["field"] == "mid_price"

    async def test_refuses_a_combo_moved_onto_a_figure_that_does_not_add_up_across_its_legs(self, start):
        # POST refuses a combo on IV; a PATCH reaching the same row by the back door must too, or the
        # engine sums nothing and the rule goes silent until it is quarantined (CLAUDE.md: Combos)
        h = start()
        id_ = (await post(h, combo())).json()["id"]
        resp = await patch(h, id_, {"field": "option_implied_volatility"})
        assert resp.status_code == 422
        assert resp.json()["detail"] == "combos cannot watch option_implied_volatility: it is not additive across legs"
        assert (await h.call("/monitors")).json()[0]["field"] == "mid_price"

    async def test_lets_a_single_leg_watch_its_iv_which_is_its_own_and_needs_no_sum(self, start):
        h = start()
        id_ = (await post(h, single())).json()["id"]
        assert (await patch(h, id_, {"field": "option_implied_volatility", "threshold": 25})).status_code == 200

    async def test_forgets_the_alarm_state_when_what_a_rule_watches_its_direction_or_its_compare_changes(self, start):
        # the sweep reads `triggered` as the OLD rule's verdict; kept across an edit, a ringing rule
        # edited onto a breach never says it crossed, and one edited off says "back" about nothing
        h = start()
        for change in [{"field": "mid_price", "threshold": 30}, {"direction": "below"}, {"compare": "signed"}]:
            id_ = (await post(h, single())).json()["id"]
            h.db.execute(
                "update monitors set triggered = 1, last_alarm_at = '2026-10-01 05:00:00' where id = ?", (id_,)
            )
            assert (await patch(h, id_, change)).json()["triggered"] is False
            stored = h.db.execute("select triggered, last_alarm_at from monitors where id = ?", (id_,)).fetchone()
            assert (change, tuple(stored)) == (change, (0, None))
            await h.call(f"/monitors/{id_}", method="DELETE")

    async def test_keeps_the_alarm_state_through_a_threshold_alone_or_a_field_sent_unchanged(self, start):
        h = start()
        id_ = (await post(h, single())).json()["id"]
        h.db.execute("update monitors set triggered = 1, last_alarm_at = '2026-10-01 05:00:00' where id = ?", (id_,))
        await patch(h, id_, {"threshold": 0.65})
        await patch(h, id_, {"field": "option_delta", "direction": "above", "compare": "abs"})
        stored = h.db.execute("select triggered, last_alarm_at from monitors where id = ?", (id_,)).fetchone()
        assert tuple(stored) == (1, "2026-10-01 05:00:00")

    async def test_forgets_the_alarm_state_when_a_rule_that_was_off_is_switched_back_on(self, start):
        # a rule muted while ringing, or switched off with its holding, comes back as a new rule
        h = start()
        id_ = (await post(h, single())).json()["id"]
        h.db.execute(
            "update monitors set enabled = 0, disabled_reason = 'holding-closed', triggered = 1, "
            "last_alarm_at = '2026-10-01 05:00:00' where id = ?",
            (id_,),
        )
        assert (await patch(h, id_, {"enabled": True})).json()["triggered"] is False
        # and switching OFF a rule keeps what it was, for whoever switches it on to see
        h.db.execute("update monitors set triggered = 1 where id = ?", (id_,))
        assert (await patch(h, id_, {"enabled": False})).json()["triggered"] is True

    async def test_moves_a_rule_onto_a_field_another_rule_watches_refusing_only_an_exact_copy(self, start):
        h = start()
        first = (await post(h, single())).json()
        other = (await post(h, single(field="mid_price", threshold=30))).json()
        assert (await patch(h, other["id"], {"field": "option_delta"})).status_code == 200
        copy = await patch(h, other["id"], {"threshold": 0.6})
        assert copy.status_code == 409
        assert copy.json()["detail"] == f"monitor for ({first['code']}, option_delta) already exists: |Δ| ≥ 0.60"
        # ...a copy by its direction or compare as much as by its threshold
        await patch(h, other["id"], {"threshold": 0.6, "direction": "below"})
        assert (await patch(h, first["id"], {"direction": "below"})).status_code == 409

    async def test_records_that_a_monitor_was_disabled_by_hand_and_clears_that_on_re_enable(self, start):
        # the sweeper's own quarantine and expiry notices must not be overwritten by a manual toggle
        h = start()
        id_ = (await post(h, single())).json()["id"]
        assert (await patch(h, id_, {"enabled": False})).json()["disabled_reason"] == "manual"
        assert (await patch(h, id_, {"enabled": True})).json()["disabled_reason"] is None


class TestTheOrdering:
    async def test_lists_the_oldest_first_among_several_rules_on_one_contract_whatever_their_ids(self, start):
        h = start()
        ids = [(await post(h, single(threshold=t))).json()["id"] for t in (0.6, 0.3, 0.45)]
        # made a second apart, the last first: the order is theirs, not the ids'
        at = ["2026-10-02 10:00:02.000000", "2026-10-02 10:00:01.000000", "2026-10-02 10:00:00.000000"]
        for id_, when in zip(ids, at, strict=True):
            h.db.execute("update monitors set created_at = ? where id = ?", (when, id_))
        listed = (await h.call("/monitors")).json()
        assert [m["id"] for m in listed] == list(reversed(ids))

    async def test_groups_by_expiry_combos_first_then_calls_before_puts(self, start):
        h = start()
        near = future()
        far = days_ahead(45)
        for payload in [
            single(strike_date=far, strike=8100),
            single(strike_date=near, option_type="PUT", strike=6425, threshold=0.5),
            single(strike_date=near, strike=6500),
            combo(
                name="near-condor",
                strike_date=near,
                threshold=10,
                legs=[
                    {"sign": 1, "option_type": "CALL", "strike": 6500},
                    {"sign": -1, "option_type": "CALL", "strike": 6600},
                ],
            ),
        ]:
            await post(h, payload)

        listed = (await h.call("/monitors")).json()
        assert [m["strike_date"] for m in listed] == [near, near, near, far]
        # the combo leads its own expiry, not the CALL/PUT gap
        assert listed[0]["code"] == "near-condor"
        assert [m["option_type"] for m in listed[1:3]] == ["CALL", "PUT"]


class TestTheCreationGate:
    async def test_refuses_a_contract_moomoo_does_not_have_and_persists_nothing(self, start):
        h = start(fetch_quotes=poisonable("99999"))
        resp = await post(h, single(strike=99999, strike_date="2026-10-16", threshold=0.5))
        assert resp.status_code == 422
        assert "does not exist" in resp.json()["detail"]
        assert (await h.call("/monitors")).json() == []

    async def test_refuses_a_combo_when_any_one_leg_does_not_exist(self, start):
        h = start(fetch_quotes=poisonable("99999"))
        resp = await post(
            h,
            combo(
                name="bad-combo",
                strike_date="2026-10-16",
                legs=[
                    {"sign": 1, "option_type": "CALL", "strike": 8100},
                    {"sign": -1, "option_type": "CALL", "strike": 99999},
                ],
            ),
        )
        assert resp.status_code == 422
        assert (await h.call("/monitors")).json() == []

    async def test_refuses_when_the_probe_threw_rather_than_accepting_a_contract_it_cannot_check(self, start):
        # strict by design: a monitor on a contract that does not exist would quarantine itself on the
        # first sweep, which is a worse way to find out.
        #
        # The wording carries the Provider's own sentence and no longer claims an outage: a Provider
        # that ANSWERED and declined the security throws here too (ADR 0018).
        async def failing(codes):
            raise RuntimeError("Client connection failed!")

        h = start(fetch_quotes=failing)
        resp = await post(h, single(strike=8100, threshold=0.5))
        assert resp.status_code == 422
        assert (
            resp.json()["detail"]
            == "cannot verify contract: the Provider did not confirm it — Client connection failed!"
        )


def seed_position(h, id_, name, strike_date, strike):
    h.db.execute(
        """insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
         values (?, ?, 'credit_spread', ?, 1, 2.0, ?, '2026-09-24 02:58:57.456253')""",
        (id_, name, strike_date, f'[{{"side":"short","option_type":"CALL","strike":{strike}}}]'),
    )


def link(h, monitor_id, position_id):
    h.db.execute("insert into monitor_positions (monitor_id, position_id) values (?, ?)", (monitor_id, position_id))


def stored(h):
    """Every rule and every link, as stored: what a refused delete must leave as it was."""
    return {
        "rules": h.db.execute("select * from monitors order by id").fetchall(),
        "links": h.db.execute("select * from monitor_positions order by monitor_id, position_id").fetchall(),
    }


def link_count(h, monitor_id):
    return h.db.execute("select count(*) n from monitor_positions where monitor_id = ?", (monitor_id,)).fetchone()[0]


class TestTheLinksToPositions:
    async def test_attaches_a_new_monitor_to_whatever_position_already_holds_its_contract(self, start):
        # without this, everything the Position work built — entry, P&L, the derived total — applies
        # only to monitors that predate the migration which backfilled these rows
        h = start()
        seed_position(h, "p" * 32, "del-target", "2026-12-18", 6500)
        created = (await post(h, single(strike_date="2026-12-18", strike=6500, threshold=0.2))).json()
        assert link_count(h, created["id"]) == 1
        assert created["scope"] == "all"
        # The create response carries the links it has just made. It answered `positions: []` until
        # #172 — the old Python's did too, and the port kept it — which is a false statement about a row
        # the same transaction linked: `scope: "all"` beside an empty list says "this covers a whole
        # holding" and "no holding", and a client has no way to tell which half to believe. The list
        # route is NOT the answer to that: it is a second call, so a client acting on the reply it just
        # received acts on the lie.
        assert created["positions"] == [{"id": "p" * 32, "name": "del-target"}]
        listed = (await h.call("/monitors")).json()
        assert listed[0]["positions"] == created["positions"]

    @pytest.mark.parametrize(
        ("damage", "linked"),
        [
            pytest.param(
                "update positions set name = ?", [{"id": "p" * 32, "name": "b'\\x01\\x02'"}], id="the name is bytes"
            ),
            pytest.param(
                "update positions set id = ?", [{"id": "b'\\x01\\x02'", "name": "del-target"}], id="the id is bytes"
            ),
        ],
    )
    async def test_serves_a_linked_holding_as_text_in_the_list_and_after_a_write(self, start, damage, linked):
        # #572: whatever is stored, as `/quotes` serves it
        h = start()
        seed_position(h, "p" * 32, "del-target", "2026-12-18", 6500)
        created = (await post(h, single(strike_date="2026-12-18", strike=6500, threshold=0.2))).json()
        h.db.execute("pragma foreign_keys = off")
        h.db.execute(damage, (bytes([1, 2]),))
        h.db.execute("update monitor_positions set position_id = (select id from positions)")
        listed = await h.call("/monitors")
        assert listed.status_code == 200
        assert listed.json()[0]["positions"] == linked
        patched = await patch(h, created["id"], {"threshold": 0.3})
        assert patched.status_code == 200
        assert patched.json()["positions"] == linked

    async def test_carries_the_links_on_a_combo_it_has_just_linked_by_its_legs(self, start):
        # a combo links by its LEGS and never by its own name, so its reply is the one place the linkage
        # is least guessable from the request
        h = start()
        seed_position(h, "p" * 32, "wing", "2026-12-18", 8100)
        created = (await post(h, combo(strike_date="2026-12-18"))).json()
        assert created["positions"] == [{"id": "p" * 32, "name": "wing"}]

    async def test_carries_the_links_when_a_monitor_is_patched(self, start):
        # an edit does not change the links, which is exactly why the reply must still state them: a
        # client that re-renders a row from the PATCH response would otherwise lose the holding's name
        # and its leg badge until the next poll
        h = start()
        seed_position(h, "p" * 32, "del-target", "2026-12-18", 6500)
        created = (await post(h, single(strike_date="2026-12-18", strike=6500, threshold=0.2))).json()
        # spelled out rather than compared to `created["positions"]`: two empty lists are equal, so that
        # comparison passes while every reply is wrong — the shape of a vacuous assertion
        linked = [{"id": "p" * 32, "name": "del-target"}]
        assert (await patch(h, created["id"], {"threshold": 0.3})).json()["positions"] == linked

    async def test_takes_the_links_with_it_when_a_holdings_rule_is_deleted_as_one_and_leaves_the_position(self, start):
        # deleting the monitor first raised FOREIGN KEY constraint failed for every row in the live
        # database, because every one of them is linked (#70). A Position is a holding: it exists whether
        # or not anything watches it (ADR 0001).
        h = start()
        seed_position(h, "p" * 32, "del-target", "2026-12-18", 6500)
        created = (await post(h, single(strike_date="2026-12-18", strike=6500, threshold=0.2))).json()
        assert link_count(h, created["id"]) == 1

        assert (await remove(h, created["id"], f"?held={'p' * 32}")).status_code == 204
        assert link_count(h, created["id"]) == 0
        assert h.db.execute("select name from positions").fetchone() == ("del-target",)

    async def test_refuses_to_delete_a_rule_an_open_holding_is_using_on_or_off_and_changes_nothing(self, start):
        # #553
        h = start()
        seed_position(h, "p" * 32, "dec-condor", "2026-12-18", 6500)
        created = (await post(h, single(strike_date="2026-12-18", strike=6500, threshold=0.2))).json()

        async def refused():
            before = stored(h)
            resp = await remove(h, created["id"])
            assert resp.status_code == 409
            assert resp.json() == {"detail": "this rule watches the holding 'dec-condor': it was not deleted"}
            assert stored(h) == before
            assert len(before["links"]) == 1

        await refused()
        # muted it is the holding's all the same
        assert (await patch(h, created["id"], {"enabled": False})).status_code == 200
        await refused()
        # and switched off by the service: quarantined, for any fault, or expired
        for reason in ["unknown-contract", "no-figure", "unreadable", "expired"]:
            h.db.execute("update monitors set enabled = 0, disabled_reason = ? where id = ?", (reason, created["id"]))
            await refused()

    async def test_names_every_open_holding_using_the_rule_in_name_order_and_no_closed_one(self, start):
        # #553
        h = start()
        id_ = (await post(h, single())).json()["id"]
        seed_position(h, "1" * 32, "wing-puts", "2026-12-18", 6400)
        seed_position(h, "2" * 32, "wing-calls", "2026-12-18", 6500)
        seed_position(h, "3" * 32, "a-closed-one", "2026-12-18", 6600)
        for p in "123":
            link(h, id_, p * 32)
        h.db.execute("update positions set closed_on = '2026-09-30' where name = 'a-closed-one'")

        before = stored(h)
        resp = await remove(h, id_)
        assert resp.status_code == 409
        assert resp.json()["detail"] == "this rule watches the holdings 'wing-calls', 'wing-puts': it was not deleted"
        assert stored(h) == before

        # a link to a closed holding alone — which the close leaves none of — holds nothing back
        h.db.execute("update positions set closed_on = '2026-09-30'")
        assert (await remove(h, id_)).status_code == 204
        assert link_count(h, id_) == 0

    async def test_asks_who_is_using_the_rule_inside_the_deletes_own_transaction(self, start, monkeypatch):
        # #553: the rule becomes a holding's after the handler has found it and before its transaction
        # begins. A check made ahead of the transaction would read "nobody" and take the holding's stop.
        h = start()
        id_ = (await post(h, single())).json()["id"]
        seed_position(h, "p" * 32, "dec-condor", "2026-12-18", 6500)
        taken = link_before_the_transaction(monkeypatch, lambda: link(h, id_, "p" * 32))
        # another holding was named, so naming one is no way round the check either (#565)
        resp = await remove(h, id_, f"?held={'q' * 32}")

        assert taken == [1]
        assert resp.status_code == 409
        assert "'dec-condor'" in resp.json()["detail"]
        assert h.db.execute("select id from monitors where id = ?", (id_,)).fetchone() is not None
        assert link_count(h, id_) == 1

    async def test_deletes_a_rule_only_where_every_open_holding_it_watches_now_was_named(self, start):
        # #565
        h = start()
        id_ = (await post(h, single())).json()["id"]
        a, b, closed = "a" * 32, "b" * 32, "c" * 32
        seed_position(h, a, "wing-puts", "2026-12-18", 6400)
        seed_position(h, b, "wing-calls", "2026-12-18", 6500)
        seed_position(h, closed, "a-closed-one", "2026-12-18", 6600)
        h.db.execute("update positions set closed_on = '2026-09-30' where id = ?", (closed,))
        link(h, id_, b)

        async def refused(query, words):
            before = stored(h)
            resp = await remove(h, id_, query)
            assert (resp.status_code, resp.json()) == (409, {"detail": words}), query
            assert stored(h) == before, query

        # the question named wing-puts, and the rule has passed to wing-calls since
        await refused(f"?held={a}", "this rule watches the holding 'wing-calls': it was not deleted")
        # `true`, from a page loaded before the ids were sent, names no holding: whose rule it is was not said
        await refused("?held=true", "this rule watches the holding 'wing-calls': it was not deleted")
        # one of two named is not both, and the refusal says every holding the rule watches now
        link(h, id_, a)
        both = "this rule watches the holdings 'wing-calls', 'wing-puts': it was not deleted"
        await refused(f"?held={a}", both)
        await refused(f"?held={closed},{b}", both)

        # both named, in any order, and one that has closed since beside them, which refuses nothing
        assert (await remove(h, id_, f"?held={b},{closed},{a}")).status_code == 204
        assert link_count(h, id_) == 0
        assert h.db.execute("select count(*) from positions").fetchone() == (3,)

    async def test_deletes_a_rule_whose_named_holding_has_closed_since_with_nothing_open_on_it(self, start):
        # #565
        h = start()
        p = "p" * 32
        seed_position(h, p, "dec-condor", "2026-12-18", 6500)
        id_ = (await post(h, single(strike_date="2026-12-18", strike=6500, threshold=0.2))).json()["id"]
        assert (await h.call(f"/positions/{p}/close", **json_body({"exit": 0.5}))).status_code == 200
        assert link_count(h, id_) == 0
        assert (await remove(h, id_, f"?held={p}")).status_code == 204
        assert stored(h)["rules"] == []

    async def test_refuses_a_held_that_is_empty_or_given_twice_and_an_unknown_rule_is_unknown_with_it_too(self, start):
        # #565
        h = start()
        id_ = (await post(h, single())).json()["id"]
        for query, words in [
            ("?held=", "✖ Too small: expected string to have >=1 characters\n  → at held"),
            ("?held=a&held=b", "✖ Invalid input: expected string, received array\n  → at held"),
        ]:
            resp = await remove(h, id_, query)
            assert (resp.status_code, resp.json()) == (422, {"detail": words}), query
        assert len(stored(h)["rules"]) == 1
        assert (await remove(h, "nope", "?held=a")).status_code == 404

    async def test_leaves_the_monitor_and_its_links_alone_when_the_delete_cannot_finish(self, start):
        # DELETE's two writes are wrapped in `atomic` by `delete_rule` (`monitors.py`). `db/test_open.py`
        # proves `atomic` rolls back; this proves this route's delete uses it, which is a different claim
        # and the one that can rot.
        #
        # The links must go before the row or the foreign key refuses (#70). A half-applied delete in the
        # other order is the worse half: a monitors row gone with its links behind it, or the links
        # cleared while the rule stays — a rule that would then report no holding, no entry and no P&L
        # for a position the trader still owns.
        #
        # The failure is injected in SQLite rather than by mocking, so what is proved is the delete's own
        # transaction and not a stand-in for it.
        h = start()
        seed_position(h, "p" * 32, "keep-me", "2026-12-18", 6500)
        created = (await post(h, single(strike_date="2026-12-18", strike=6500, threshold=0.2))).json()
        assert link_count(h, created["id"]) == 1

        h.db.execute(
            """create trigger no_delete before delete on monitors
               begin select raise(abort, 'delete refused'); end"""
        )
        assert (await remove(h, created["id"], f"?held={'p' * 32}")).status_code == 500

        # the row is still there AND still linked: the clear that ran first was rolled back with it
        assert h.db.execute("select id from monitors where id = ?", (created["id"],)).fetchone() is not None
        assert link_count(h, created["id"]) == 1

        # and with the trigger gone the same delete goes through, which says the 500 was the trigger's
        # doing and not a monitor left in a state that refuses every further write
        h.db.execute("drop trigger no_delete")
        assert (await remove(h, created["id"], f"?held={'p' * 32}")).status_code == 204
        assert link_count(h, created["id"]) == 0

    async def test_links_nothing_when_no_position_holds_the_contract(self, start):
        # watching a strike you have no position in is legitimate; it simply has no entry and no P&L
        h = start()
        created = (await post(h, single())).json()
        assert link_count(h, created["id"]) == 0
        assert created["scope"] is None
        assert created["positions"] == []

    async def test_links_nothing_when_two_positions_hold_the_same_contract(self, start):
        # rolling a spread can leave the old and the new sharing a strike for a day, and the entry is then
        # genuinely ambiguous. A wrong P&L is worse than an absent one.
        h = start()
        seed_position(h, "a" * 32, "old", "2026-12-18", 6500)
        seed_position(h, "b" * 32, "new", "2026-12-18", 6500)
        created = (await post(h, single(strike_date="2026-12-18", strike=6500, threshold=0.2))).json()
        assert link_count(h, created["id"]) == 0
        assert created["scope"] is None


def echo_then_fail():
    """Lets the creation probe through, then fails the watchlist call."""
    first = [True]

    async def fetch(codes):
        if first[0]:
            first[0] = False
            return [{"code": c} for c in codes]
        raise RuntimeError("quota exceeded")

    return fetch


class TestQuotes:
    async def test_is_empty_with_nothing_enabled_and_does_not_call_opend_at_all(self, start):
        calls = [0]

        async def counting(codes):
            calls[0] += 1
            return [{"code": c} for c in codes]

        h = start(fetch_quotes=counting)
        assert (await h.call("/quotes")).json() == []
        assert calls[0] == 0

    async def test_carries_each_monitor_s_own_quote_and_threshold(self, start):
        h = start()
        await post(h, single())
        code = (await h.call("/monitors")).json()[0]["code"]
        h.close()

        h = start(fetch_quotes=quoting({code: {"name": "X", "option_delta": 0.33}}))
        await post(h, single())
        quotes = (await h.call("/quotes")).json()
        assert len(quotes) == 1
        assert quotes[0]["quote"]["option_delta"] == 0.33
        assert quotes[0]["threshold"] == 0.6
        assert quotes[0]["dte"] == 30

    async def test_carries_the_figures_a_rule_s_sentence_reads_which_the_reply_schema_would_strip(self, start):
        # the response model drops whatever EntryOut does not list, so a figure computed in the service
        # and left out of the model vanishes on the way out with nothing failing (ADR 0023's sentence:
        # "value ≥ 6.01 — now 2.00, 4.01 away", and the spread a leg's rule sits under)
        async def figures(codes):
            return [{"code": c, "option_delta": 0.45, "mid_price": 2} for c in codes]

        h = start(fetch_quotes=figures)
        leg = (await post(h, single(strike=8100, threshold=0.6))).json()["id"]
        spread = (await post(h, combo(field="mid_price"))).json()["id"]
        quotes = (await h.call("/quotes")).json()

        row = next(q for q in quotes if q["id"] == leg)
        assert row["watched"] == 0.45
        assert row["distance"] == pytest.approx(0.15, abs=1e-12)
        assert row["in_combos"] == [spread]
        # 2.00 less 2.00 is nothing, below a threshold of 10: breached, and 10 past it
        total = next(q for q in quotes if q["id"] == spread)
        assert [total["watched"], total["distance"], total["triggered"], total["in_combos"]] == [0, -10, True, []]

    async def test_says_whether_a_rule_watches_anything_held_even_where_no_link_names_the_holding(self, start):
        # a roll day: two holdings share the short call, so the link declines to name either — and the
        # response model would drop `held` as it drops any field it does not list
        h = start()
        for id_, name in [("a" * 32, "old"), ("b" * 32, "new")]:
            seed_position(h, id_, name, future(), 6500)
        await post(h, single())
        await post(h, single(strike=6550))
        quotes = (await h.call("/quotes")).json()
        assert [[len(q["positions"]), q["held"]] for q in quotes] == [[0, True], [0, False]]

    async def test_keeps_every_row_when_one_rule_s_reading_cannot_be_written_as_json(self, start):
        # a field the quote schema does not type passes through, so its Infinity reached `watched` and
        # the response model refused the whole watchlist: one row's figure took down every row
        async def figures(codes):
            return [{"code": c, "option_delta": 0.45, "option_open_interest": math.inf} for c in codes]

        h = start(fetch_quotes=figures)
        await post(h, single())
        far = (await post(h, single(strike=6550, field="option_open_interest", threshold=1000))).json()["id"]
        resp = await h.call("/quotes")
        assert resp.status_code == 200
        quotes = resp.json()
        assert len(quotes) == 2
        row = next(q for q in quotes if q["id"] == far)
        # and an infinite reading is no figure at all — no market quotes one — so it neither fills nor
        # rings, as the sweep counts it toward silence rather than alarming on it
        assert [row["watched"], row["distance"], row["fill"], row["triggered"]] == [None, None, None, False]

    async def test_answers_502_rather_than_500_when_the_provider_call_fails(self, start):
        h = start(fetch_quotes=echo_then_fail())
        await post(h, single())
        resp = await h.call("/quotes")
        assert resp.status_code == 502
        assert "moomoo call failed" in resp.json()["detail"]

    async def test_names_the_provider_that_failed_whichever_one_this_deployment_reads(self, start):
        # the dashboard prints this `detail` verbatim, and it said "OpenD call failed" whatever was
        # answering — the same leak ADR 0018 corrected in `verify_contracts` and the sweeper's degraded
        # default corrected again. A sentence naming one vendor is wrong the moment OPTIONALITY_PROVIDER
        # names another.
        h = start(provider_name="ibkr", fetch_quotes=echo_then_fail())
        await post(h, single())
        detail = (await h.call("/quotes")).json()["detail"]
        assert detail.startswith("ibkr call failed")
        assert "OpenD" not in detail, "never the vendor it is not"

    async def test_says_a_fault_of_its_own_is_its_own_logged_never_the_providers(self, start, caplog):
        # #572: the Provider answered; it is this service's reply that its own schema refuses
        code = "US.SPXW" + future()[2:].replace("-", "") + "C6500000"
        h = start(fetch_quotes=quoting({code: {"option_delta": "0.33"}}))
        await post(h, single())
        resp = await h.call("/quotes")
        assert (resp.status_code, resp.json()) == (500, {"detail": "internal error"})
        assert "unhandled error:" in caplog.messages

    async def test_excludes_a_disabled_monitor(self, start):
        h = start()
        id_ = (await post(h, single())).json()["id"]
        await patch(h, id_, {"enabled": False})
        assert (await h.call("/quotes")).json() == []


class TestAWatchedRulesDailyCloses:
    """#402: stored history and nothing live — the Provider answers creation and then refuses."""

    @staticmethod
    def start_closed(start):
        state = {"open": True}

        async def fetch(codes):
            if not state["open"]:
                raise RuntimeError("the history asked the Provider")
            return [{"code": c} for c in codes]

        return start(fetch_quotes=fetch), state

    @staticmethod
    def code_of(type_, strike):
        return build_spx_code(future(), type_, strike)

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

    def spread_codes(self):
        return [self.code_of("CALL", 8100), self.code_of("CALL", 8150)]

    async def test_serves_each_day_valued_under_the_rules_own_signs_with_its_strikes_against_that_days_spx(self, start):
        h, state = self.start_closed(start)
        id_ = (await post(h, combo(field="mid_price", threshold=1.5, direction="above"))).json()["id"]
        state["open"] = False
        codes = self.spread_codes()
        # +8100 −8150: 5.00 − 2.00 = 3.00
        self.watched(h, codes, "2026-10-01", 31, [5, 2], "2026-10-01 20:14:00.000000", iv=12, spx=6600)
        self.watched(h, codes, "2026-10-02", 30, None, "2026-10-03 01:00:00.000000")
        resp = await h.call(f"/monitors/{id_}/samples")
        assert resp.status_code == 200
        data = resp.json()
        assert data["contracts"] == codes
        assert data["price_rule"] == {"id": id_, "threshold": 1.5, "direction": "above", "compare": "abs"}
        first, second = data["samples"]
        assert first == {
            "observed_on": "2026-10-01", "observed_at": "2026-10-02 04:14:00+08:00", "timing": "close", "dte": 31,
            "price": 3, "legs_iv": dict.fromkeys(codes, 12), "legs_vega": None, "legs_delta": None, "spx": 6600,
        }  # fmt: skip
        assert second == {
            "observed_on": "2026-10-02", "observed_at": "2026-10-03 09:00:00+08:00", "timing": "after-close",
            "dte": 30, "price": None, "legs_iv": None, "legs_vega": None, "legs_delta": None, "spx": None,
        }  # fmt: skip

    async def test_finds_the_spreads_price_rule_for_a_rule_that_watches_its_delta_and_none_where_there_is_none(
        self, start
    ):
        h, _ = self.start_closed(start)
        delta = (await post(h, combo(field="option_delta", threshold=0.3, direction="above"))).json()["id"]
        assert (await h.call(f"/monitors/{delta}/samples")).json()["price_rule"] is None
        price = (await post(h, combo(field="mid_price", threshold=2, direction="above"))).json()["id"]
        assert (await h.call(f"/monitors/{delta}/samples")).json()["price_rule"] == {
            "id": price, "threshold": 2, "direction": "above", "compare": "abs",
        }  # fmt: skip

    async def test_keeps_the_history_through_an_edit_and_serves_it_to_every_rule_on_the_same_contracts(self, start):
        h, _ = self.start_closed(start)
        id_ = (await post(h, combo(field="mid_price"))).json()["id"]
        self.watched(h, self.spread_codes(), "2026-10-01", 31, [5, 2], "2026-10-01 20:14:00.000000")
        assert (await patch(h, id_, {"threshold": 4})).status_code == 200
        assert len((await h.call(f"/monitors/{id_}/samples")).json()["samples"]) == 1
        # the same contracts the other way round, named otherwise: one history, its own value
        other = (
            await post(
                h,
                combo(
                    name="debit",
                    field="mid_price",
                    legs=[
                        {"sign": -1, "option_type": "CALL", "strike": 8100},
                        {"sign": 1, "option_type": "CALL", "strike": 8150},
                    ],
                ),
            )
        ).json()["id"]
        assert [s["price"] for s in (await h.call(f"/monitors/{other}/samples")).json()["samples"]] == [-3]

    async def test_serves_a_single_contracts_history_as_its_mid(self, start):
        h, _ = self.start_closed(start)
        id_ = (await post(h, single(strike=8100))).json()["id"]
        self.watched(h, [self.code_of("CALL", 8100)], "2026-10-01", 31, [5], "2026-10-01 20:14:00.000000")
        (day,) = (await h.call(f"/monitors/{id_}/samples")).json()["samples"]
        assert day["price"] == 5
        # the strikes are the page's strike strip's, from /quotes: a day carries none (2026-11-17)
        assert "short_strikes" not in day

    async def test_answers_an_empty_history_for_a_rule_whose_contracts_were_never_recorded(self, start):
        h, _ = self.start_closed(start)
        id_ = (await post(h, single())).json()["id"]
        assert (await h.call(f"/monitors/{id_}/samples")).json()["samples"] == []

    async def test_is_404_for_a_rule_that_does_not_exist(self, start):
        h, _ = self.start_closed(start)
        assert (await h.call("/monitors/nope/samples")).status_code == 404

    @staticmethod
    async def closes_of(h):
        resp = await h.call("/monitors/closes")
        assert resp.status_code == 200
        return {r["id"]: r["last_close"] for r in resp.json()}

    async def test_closes_is_the_latest_close_in_a_session_with_when_and_what_it_was_the_provider_down(self, start):
        h, state = self.start_closed(start)
        id_ = (await post(h, combo(field="option_delta", threshold=0.3, direction="above"))).json()["id"]
        state["open"] = False
        # a Thursday's close, then that evening's reading: the close is what the price is drawn at
        self.watched(h, self.spread_codes(), "2026-10-01", 31, [5, 2], "2026-10-01 20:14:00.000000")
        self.watched(h, self.spread_codes(), "2026-10-02", 30, [6, 2], "2026-10-03 01:00:00.000000")
        assert (await self.closes_of(h))[id_] == {
            "price": 3, "observed_on": "2026-10-01", "observed_at": "2026-10-02 04:14:00+08:00", "timing": "close",
        }  # fmt: skip

    async def test_closes_is_never_a_price_read_outside_a_regular_session(self, start):
        # #416: an overnight (GTH) price is no close
        h, _ = self.start_closed(start)
        id_ = (await post(h, combo(field="mid_price"))).json()["id"]
        # Thursday 21:00 New York, GTH: before #416 the sweep stored such a price
        self.watched(h, self.spread_codes(), "2026-10-01", 31, [5, 2], "2026-10-02 01:00:00.000000")
        assert (await self.closes_of(h))[id_] is None
        # and beside a session's close, the close, though the GTH row is later
        self.watched(h, self.spread_codes(), "2026-09-30", 32, [6, 2], "2026-09-30 20:14:00.000000")
        found = (await self.closes_of(h))[id_]
        assert found["observed_on"] == "2026-09-30"
        assert found["price"] == 4
        assert found["timing"] == "close"

    async def test_closes_is_null_for_a_rule_with_no_day_priced(self, start):
        h, _ = self.start_closed(start)
        id_ = (await post(h, combo(field="mid_price"))).json()["id"]
        self.watched(h, self.spread_codes(), "2026-10-01", 31, None, "2026-10-01 20:14:00.000000")
        assert (await self.closes_of(h))[id_] is None

    async def test_closes_in_the_session_is_never_todays_row_fridays_close_at_monday_11_02(self, start):
        h, _ = self.start_closed(start)
        id_ = (await post(h, combo(field="mid_price"))).json()["id"]
        self.watched(h, self.spread_codes(), "2026-11-13", 18, [5, 2], "2026-11-13 21:14:00.000000")
        self.watched(h, self.spread_codes(), "2026-11-16", 15, [6, 2], "2026-11-16 15:55:00.000000")
        h.now = datetime(2026, 11, 16, 16, 2, tzinfo=UTC)  # Monday 11:02 in New York
        found = (await self.closes_of(h))[id_]
        assert (found["observed_on"], found["price"], found["timing"]) == ("2026-11-13", 3, "close")
        # after the close, today's row is the close
        h.now = datetime(2026, 11, 16, 22, 0, tzinfo=UTC)
        found = (await self.closes_of(h))[id_]
        assert (found["observed_on"], found["price"]) == ("2026-11-16", 4)

    async def test_closes_prices_the_rule_under_its_own_quantities(self, start):
        h, _ = self.start_closed(start)
        id_ = (await post(h, combo(field="mid_price"))).json()["id"]
        # a ratio is recorded through POST /spreads; its rule's legs as stored
        h.db.execute(
            "update monitors set legs = ? where id = ?",
            (
                json.dumps(
                    [
                        {"sign": 1, "option_type": "CALL", "strike": 8100},
                        {"sign": -1, "option_type": "CALL", "strike": 8150, "qty": 2},
                    ]
                ),
                id_,
            ),
        )
        self.watched(h, self.spread_codes(), "2026-10-01", 31, [5, 2], "2026-10-01 20:14:00.000000")
        # 5.00 − 2 × 2.00
        assert (await self.closes_of(h))[id_]["price"] == 1
        assert (await h.call(f"/monitors/{id_}/samples")).json()["samples"][0]["price"] == 1

    async def test_closes_is_null_for_a_rule_on_contracts_an_open_holding_holds_exactly(self, start):
        h, _ = self.start_closed(start)
        id_ = (await post(h, combo(field="mid_price"))).json()["id"]
        self.watched(h, self.spread_codes(), "2026-10-01", 31, [5, 2], "2026-10-01 20:14:00.000000")
        h.db.execute(
            """insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
               values ('p1', 'held', null, ?, 1, 3.0, ?, '2026-09-01 00:00:00.000000')""",
            (
                future(),
                json.dumps(
                    [
                        {"side": "long", "option_type": "CALL", "strike": 8100},
                        {"side": "short", "option_type": "CALL", "strike": 8150},
                    ]
                ),
            ),
        )
        assert (await self.closes_of(h))[id_] is None

    async def test_closes_is_null_for_a_rule_that_cannot_be_read_and_answers_for_the_rest(self, start):
        h, _ = self.start_closed(start)
        id_ = (await post(h, combo(field="mid_price"))).json()["id"]
        bad = (await post(h, single())).json()["id"]
        h.db.execute("""update monitors set legs = '[{"sign": 2}]' where id = ?""", (bad,))
        self.watched(h, self.spread_codes(), "2026-10-01", 31, [5, 2], "2026-10-01 20:14:00.000000")
        found = await self.closes_of(h)
        assert found[bad] is None
        assert found[id_]["price"] == 3

    async def test_answers_422_in_words_for_a_rule_that_cannot_be_read_rather_than_a_500(self, start):
        h, _ = self.start_closed(start)
        bad = (await post(h, single())).json()["id"]
        h.db.execute("""update monitors set legs = '[{"sign": 2}]' where id = ?""", (bad,))
        resp = await h.call(f"/monitors/{bad}/samples")
        assert resp.status_code == 422
        assert "cannot be read" in resp.json()["detail"]

    async def test_finds_the_price_rule_by_its_contracts_and_signs_whatever_it_is_named(self, start):
        h, _ = self.start_closed(start)
        delta = (await post(h, combo(field="option_delta", threshold=0.3, direction="above"))).json()["id"]
        price = (await post(h, combo(name="other-name", field="mid_price", threshold=2, direction="above"))).json()[
            "id"
        ]
        await post(
            h,
            combo(
                name="flipped",
                field="mid_price",
                legs=[
                    {"sign": -1, "option_type": "CALL", "strike": 8100},
                    {"sign": 1, "option_type": "CALL", "strike": 8150},
                ],
            ),
        )
        assert (await h.call(f"/monitors/{delta}/samples")).json()["price_rule"] == {
            "id": price, "threshold": 2, "direction": "above", "compare": "abs",
        }  # fmt: skip


class TestTotalEntry:
    async def test_is_a_404_for_a_rule_that_does_not_exist(self, start):
        h = start()
        resp = await h.call("/monitors/nope/total-entry", **json_body({"entry": 1.0}))
        assert resp.status_code == 404
        assert resp.json() == {"detail": "monitor not found"}

    async def test_is_a_422_for_a_rule_with_no_holdings_attached(self, start):
        h = start()
        id_ = (await post(h, single(strike=8100))).json()["id"]
        resp = await h.call(f"/monitors/{id_}/total-entry", **json_body({"entry": 3.21}))
        assert resp.status_code == 422
        assert resp.json()["detail"] == "no holdings attached to this rule"

    async def test_records_the_derived_credit_and_answers_ok(self, start):
        h = start()

        # a condor: two spreads, a rule over the calls alone, and one spanning both (ADR 0004)
        def seed(id_, name, entry, legs):
            h.db.execute(
                """insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
                 values (?, ?, 'credit_spread', '2026-12-18', 1, ?, ?, '2026-08-01 00:00:00.000000')""",
                (id_, name, entry, json.dumps(legs, separators=(",", ":"))),
            )

        # each wing holds BOTH its legs, so the rule over the calls covers it exactly and derives scope
        # "all". The old Python's version of this test forged that scope by writing the Monitor
        # directly; going through the API means it is computed, and computed from the legs.
        seed(
            "c" * 32,
            "calls",
            2.87,
            [
                {"side": "short", "option_type": "CALL", "strike": 8050},
                {"side": "long", "option_type": "CALL", "strike": 8075},
            ],
        )
        seed(
            "p" * 32,
            "puts",
            None,
            [
                {"side": "short", "option_type": "PUT", "strike": 7100},
                {"side": "long", "option_type": "PUT", "strike": 7075},
            ],
        )

        wing = (
            await post(
                h,
                combo(
                    name="calls_rule",
                    strike_date="2026-12-18",
                    legs=[
                        {"sign": 1, "option_type": "CALL", "strike": 8050},
                        {"sign": -1, "option_type": "CALL", "strike": 8075},
                    ],
                ),
            )
        ).json()
        assert wing["scope"] == "all"  # covers the calls wing exactly, so its credit is editable
        span = (
            await post(
                h,
                combo(
                    name="span_rule",
                    strike_date="2026-12-18",
                    legs=[
                        {"sign": 1, "option_type": "CALL", "strike": 8050},
                        {"sign": 1, "option_type": "PUT", "strike": 7100},
                    ],
                ),
            )
        ).json()["id"]
        resp = await h.call(f"/monitors/{span}/total-entry", **json_body({"entry": 3.21}))
        assert resp.status_code == 200
        assert resp.json() == {"ok": True}
        puts = h.db.execute("select entry from positions where name = 'puts'").fetchone()[0]
        assert abs(puts - 0.34) < 1e-10

    @staticmethod
    async def spanning(h):
        """Two spreads held, a rule of its own on the calls, and one spanning both: the puts' credit is the
        one a total sets."""

        def seed(id_, name, entry, option_type, short, long):
            legs = [
                {"side": "short", "option_type": option_type, "strike": short},
                {"side": "long", "option_type": option_type, "strike": long},
            ]
            h.db.execute(
                """insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
                 values (?, ?, 'credit_spread', '2026-12-18', 1, ?, ?, '2026-08-01 00:00:00.000000')""",
                (id_, name, entry, json.dumps(legs, separators=(",", ":"))),
            )

        seed("c" * 32, "calls", 2.87, "CALL", 8050, 8075)
        seed("p" * 32, "puts", 1.5, "PUT", 7100, 7075)
        calls = [
            {"sign": 1, "option_type": "CALL", "strike": 8050},
            {"sign": -1, "option_type": "CALL", "strike": 8075},
        ]
        await post(h, combo(name="calls_rule", strike_date="2026-12-18", legs=calls))
        both = [*calls, {"sign": 1, "option_type": "PUT", "strike": 7100}]
        return (await post(h, combo(name="span_rule", strike_date="2026-12-18", legs=both))).json()["id"]

    @staticmethod
    def entries(h):
        return h.db.execute("select name, entry from positions order by name").fetchall()

    @pytest.mark.parametrize(
        ("column", "value", "entry"),
        [
            pytest.param("entry", "abc", "abc", id="its entry is text"),
            pytest.param("entry", math.inf, math.inf, id="its entry is infinite"),
            pytest.param("legs", "not json", 2.87, id="its legs cannot be read"),
        ],
    )
    async def test_refuses_the_total_and_writes_nothing_where_another_wing_cannot_be_read_naming_it(
        self, start, column, value, entry
    ):
        # #572
        h = start()
        span = await self.spanning(h)
        h.db.execute(f"update positions set {column} = ? where name = 'calls'", (value,))
        resp = await h.call(f"/monitors/{span}/total-entry", **json_body({"entry": 5}))
        assert (resp.status_code, resp.json()) == (
            422,
            {"detail": "cannot split a total: 'calls' is under this rule too, and its record cannot be read"},
        )
        assert self.entries(h) == [("calls", entry), ("puts", 1.5)]

    async def test_asks_for_the_other_wings_credit_where_it_is_only_empty_as_before(self, start):
        h = start()
        span = await self.spanning(h)
        h.db.execute("update positions set entry = null where name = 'calls'")
        resp = await h.call(f"/monitors/{span}/total-entry", **json_body({"entry": 5}))
        assert (resp.status_code, resp.json()) == (422, {"detail": "set the other wings' credits first"})
        assert self.entries(h) == [("calls", None), ("puts", 1.5)]

    async def test_names_the_damaged_wing_before_asking_for_an_empty_ones_credit(self, start):
        # #572: the empty one's credit alone would not be enough
        h = start()
        span = await self.spanning(h)
        h.db.execute("update positions set legs = 'not json' where name = 'calls'")
        h.db.execute(
            "insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)"
            " select 'a-empty', 'a-empty', strategy, strike_date, contracts, null, '[]', created_at"
            " from positions where name = 'puts'"
        )
        # under the spanning rule, and under a rule of its own as the calls are
        own = (await post(h, single(strike=6000))).json()["id"]
        h.db.execute("update monitors set scope = 'all' where id = ?", (own,))
        for id_ in (span, own):
            h.db.execute("insert into monitor_positions (monitor_id, position_id) values (?, 'a-empty')", (id_,))
        resp = await h.call(f"/monitors/{span}/total-entry", **json_body({"entry": 5}))
        assert (resp.status_code, resp.json()) == (
            422,
            {"detail": "cannot split a total: 'calls' is under this rule too, and its record cannot be read"},
        )
        assert self.entries(h) == [("a-empty", None), ("calls", 2.87), ("puts", 1.5)]

    async def test_rejects_a_payload_with_no_entry_at_all(self, start):
        h = start()
        id_ = (await post(h, single())).json()["id"]
        assert (await h.call(f"/monitors/{id_}/total-entry", **json_body({}))).status_code == 422


class TestWhatOnlyThePythonCanGetWrong:
    """The TypeScript parses every answer through its zod schema, which refuses what does not fit and
    drops what it does not name; pydantic, left to its defaults, coerces instead and sets every
    optional key it has."""

    async def test_answers_a_single_leg_row_without_the_keys_only_a_combo_carries(self, start):
        # zod's `.optional()` leaves an absent key absent; a response model would answer it as null
        h = start()
        await post(h, single())
        await post(h, combo())
        quotes = {q["option_type"]: q for q in (await h.call("/quotes")).json()}
        assert not {"legs", "combo_value", "combo_greeks", "error"} & quotes["CALL"].keys()
        assert {"legs", "combo_value", "combo_greeks"} <= quotes["CMB"].keys()

    async def test_passes_through_what_the_provider_sent_beyond_the_fields_it_names(self, start):
        # the quote is a LOOSE object: its named fields are typed, and the rest go through for a human
        # reading JSON — but a named field the provider did not send stays absent rather than null
        code = "US.SPXW" + future()[2:].replace("-", "") + "C6500000"
        h = start(fetch_quotes=quoting({code: {"option_delta": 0.33, "volume": 12}}))
        await post(h, single())
        quote = (await h.call("/quotes")).json()[0]["quote"]
        assert quote["volume"] == 12
        assert "mid_price" not in quote

    async def test_leaves_empty_a_stored_figure_its_schema_refuses(self, start):
        # Text a REAL column cannot read as a number stays text, and pydantic's default would serve it where
        # zod refuses. A 500 for every rule until #574: the list always answers, with what it can send
        h = start()
        id_ = (await post(h, single())).json()["id"]
        h.db.execute("update monitors set strike = 'n/a' where id = ?", (id_,))
        resp = await h.call("/monitors")
        [row] = resp.json()
        assert (resp.status_code, row["id"], row["strike"], row["threshold"]) == (200, id_, None, 0.6)

    async def test_reads_an_absent_key_as_leave_it_and_refuses_an_explicit_null(self, start):
        # zod omits an absent key from what it parsed and refuses a null; the model must not read either
        # as "set it to None"
        h = start()
        id_ = (await post(h, single())).json()["id"]
        assert (await patch(h, id_, {"direction": None})).status_code == 422
        data = (await patch(h, id_, {"direction": "below"})).json()
        assert (data["threshold"], data["field"], data["enabled"]) == (0.6, "option_delta", True)

    async def test_answers_a_delete_with_no_body_at_all(self, start):
        h = start()
        id_ = (await post(h, single())).json()["id"]
        resp = await h.call(f"/monitors/{id_}", method="DELETE")
        assert (resp.status_code, resp.content) == (204, b"")
