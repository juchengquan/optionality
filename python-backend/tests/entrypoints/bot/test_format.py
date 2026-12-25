"""How the bot writes things, asserted character for character (ADR 0009, phase 7). Port of
backend/src/entrypoints/bot/format.test.ts. `standing_note` has no test there: `bot.test.ts`'s
`/holdings` tests hold it, and so do their ports in `test_bot.py`.

`in` is not enough here, and a mutation sweep proved it: the bot's own tests passed with the column
padding removed, with one space between columns instead of two, with the HTML escaping applied in the
wrong order, and with a delta printed to four places. Every one of those is a table that reads wrongly
on a phone, and none of them changes whether a substring appears.

So these are whole strings. Where a figure's precision is the point, the exact digits are the
assertion.

What only the Python can get wrong is at the end.
"""

import math
import re
from types import SimpleNamespace
from typing import Any, ClassVar

from optionality.alarm import RuleShape
from optionality.quote import DerivedSpx

from optionality_backend.entrypoints.bot.format import (
    BOT_COMMANDS,
    HELP_TEXT,
    TABLE_WIDTH,
    close_words,
    closed_line,
    escape_html,
    fit_cell,
    fixed,
    fmt_value,
    is_contract,
    js_text,
    limit_error,
    minus_sign,
    py_number,
    rule_text,
    standing_note,
    table,
    threshold_error,
)
from optionality_backend.holdings import HoldingValue


class TestEscapeHtml:
    def test_escapes_what_python_s_html_escape_does_quotes_included(self):
        assert escape_html("a&b") == "a&amp;b"
        assert escape_html("a<b>c") == "a&lt;b&gt;c"
        assert escape_html('say "hi"') == "say &quot;hi&quot;"
        assert escape_html("it's") == "it&#x27;s"
        assert escape_html("plain") == "plain"

    def test_escapes_the_ampersand_first_or_every_entity_gets_escaped_twice(self):
        # with < handled before &, "a<b" becomes "a&lt;b" and then "a&amp;lt;b"
        assert escape_html("a<b") == "a&lt;b"
        assert escape_html("&lt;") == "&amp;lt;"

    def test_leaves_the_characters_the_tables_are_actually_made_of_alone(self):
        assert escape_html("261030 C8100 ≥0.6 🔔 —") == "261030 C8100 ≥0.6 🔔 —"


class TestTable:
    def test_pads_every_column_to_its_widest_cell_and_separates_them_with_two_spaces(self):
        assert table(["contract", "mid"], [["261030 C8100", "4.5"], ["261101 P7100", "12.25"]]) == (
            "<pre>contract      mid\n261030 C8100  4.5\n261101 P7100  12.25</pre>"
        )

    def test_strips_the_trailing_space_a_short_last_cell_would_leave(self):
        # a line ending in spaces inside <pre> is a ragged right edge on the phone
        assert table(["a", "b"], [["x", "yy"], ["x", "z"]]) == "<pre>a  b\nx  yy\nx  z</pre>"

    def test_measures_the_header_too_so_a_wide_heading_widens_its_column(self):
        assert table(["contract", "f"], [["x", "y"]]) == "<pre>contract  f\nx         y</pre>"

    def test_escapes_the_cells_and_measures_the_escaped_text_as_the_python_does(self):
        # arguably wrong — &amp; is five characters of width for one of content — but it is what the
        # Python ships, and no contract code contains an escapable character, so the rows it could
        # misalign do not occur
        assert table(["a"], [["x&y"]]) == "<pre>a\nx&amp;y</pre>"

    def test_is_a_pre_block_which_is_what_makes_telegram_render_it_monospaced(self):
        out = table(["a"], [["b"]])
        assert out.startswith("<pre>")
        assert out.endswith("</pre>")

    def test_renders_a_header_only_table(self):
        assert table(["a", "b"], []) == "<pre>a  b</pre>"

    def test_keeps_the_widest_real_row_to_its_ratified_budget(self):
        # ~40 monospace characters a row and four columns at most (CLAUDE.md). The widest real row is a
        # watchlist line, and it is 45 — asserted exactly rather than loosely, so adding a column or
        # widening a heading shows up here instead of as a wrapped table on the phone.
        row = (
            table(["contract", "field", "last", "thr", "state"], [["261030 C8100", "delta", "0.046", "≥0.6", "armed"]])
            .replace("<pre>", "")
            .replace("</pre>", "")
            .split("\n")[1]
        )
        assert row == "261030 C8100  delta  0.046  ≥0.6  armed"
        assert len(row) == 39


class TestANameTooLongForTheTable:
    """#351. Port of format.test.ts's "a name too long for the table"."""

    LONG = "1218_+P7050_+P7100_-2P7150_-C7700_+2C7750_+C7800"

    @staticmethod
    def lines(out: str) -> list[str]:
        return out.removeprefix("<pre>").removesuffix("</pre>").split("\n")

    @staticmethod
    def width(line: str) -> int:
        return len(line.encode("utf-16-le")) // 2

    def test_shortens_the_first_column_in_its_middle_so_every_row_stays_within_the_tables_width(self):
        out = table(
            ["contract", "field", "last", "thr", "state"],
            [[self.LONG, "mid", "-1.0000", "≥4.0", "armed"], ["261218 C7300", "delta", "0.312", "≥0.3", "🔔"]],
        )
        assert max(self.width(line) for line in self.lines(out)) <= TABLE_WIDTH
        assert re.match(r"^1218_\+P70…7800  mid", self.lines(out)[1])

    def test_keeps_a_bell_at_the_end_of_a_shortened_name(self):
        out = table(["contract", "mid", "bid/ask"], [[f"{self.LONG} 🔔", "1.5", "1.45/1.55"]])
        assert re.search(r"…C7800 🔔 +1\.5", self.lines(out)[1])
        assert max(self.width(line) for line in self.lines(out)) <= TABLE_WIDTH

    def test_never_shortens_a_contract_with_or_without_its_bell_and_cuts_no_other_name_narrower_than_it(self):
        for c in ("20261218 C7300", "20261218 P6425 🔔"):
            out = table(
                ["contract", "rule", "last", "now"],
                [[c, "|value| ≥ 4000.00", "−3999.99", "on"], ["1231_8050", "|value| ≥ 4.51", "−1.75", "on"]],
            )
            assert self.lines(out)[1].startswith(f"{c}  "), out
            assert "…" not in out
        out = table(
            ["contract", "rule", "last", "now"],
            [["20261218 C7300", "|value| ≥ 4000.00", "−3999.99", "on"], [self.LONG, "|value| ≥ 4.51", "−1.75", "on"]],
        )
        assert re.match(r"^20261218 C7300  \|value\|", self.lines(out)[1])
        assert re.match(r"^1218_\+P70…7800  \|value\|", self.lines(out)[2])

    def test_knows_a_contract_as_the_bot_writes_one_and_nothing_else(self):
        for c in ("20261218 C7300", "20261218 P6425 🔔"):
            assert is_contract(c), c
        for n in ("261218 C7300", "1231_8050", "1218-6800", "20261218 C7300 x", "dec-calls", "20260230 C7300"):
            assert not is_contract(n), n

    def test_leaves_every_table_that_already_fits_exactly_as_it_was(self):
        rows = [["dec-calls", "mid", "-1.0000", "≥4.0", "armed"]]
        assert self.lines(table(["contract", "field", "last", "thr", "state"], rows))[1] == (
            "dec-calls  mid    \u22121.0000  ≥4.0  armed"
        )
        assert fit_cell("short", 10) == "short"

    def test_cuts_by_code_point_never_through_a_surrogate_pair_and_counts_utf16_units_as_the_width(self):
        assert fit_cell("abcdefghij🔔", 8) == "abcde…🔔"
        assert fit_cell("abcdefghij", 5) == "abc…j"


class TestFmtValue:
    def test_gives_a_delta_and_an_iv_three_places(self):
        assert fmt_value("option_delta", 0.512345) == "0.512"
        assert fmt_value("option_delta", 0.5) == "0.500"
        assert fmt_value("option_implied_volatility", 21.45678) == "21.457"

    def test_gives_everything_else_python_s_str(self):
        assert fmt_value("mid_price", 4.5) == "4.5"
        assert fmt_value("mid_price", 5) == "5.0"
        assert fmt_value("bid_price", 1) == "1.0"
        assert fmt_value("anything", "N/A") == "N/A"


class TestPyNumber:
    def test_keeps_the_point_on_an_integral_value_as_python_s_str_does(self):
        assert py_number(0) == "0.0"
        assert py_number(1) == "1.0"
        assert py_number(100) == "100.0"
        assert py_number(-1) == "-1.0"
        assert py_number(123456789) == "123456789.0"

    def test_writes_the_shortest_round_trip_form_in_between(self):
        assert py_number(0.5) == "0.5"
        assert py_number(26.4) == "26.4"
        assert py_number(0.045548793) == "0.045548793"
        assert py_number(1 / 3) == "0.3333333333333333"

    def test_goes_exponential_exactly_where_python_does(self):
        # below 1e-4, and at 1e16. JavaScript's own String waits until 1e21, so these are the two
        # boundaries that had to be implemented rather than inherited.
        assert py_number(0.0001) == "0.0001"
        assert py_number(0.000015) == "1.5e-05"
        assert py_number(1e-7) == "1e-07"
        assert py_number(1e15) == "1000000000000000.0"
        assert py_number(1e16) == "1e+16"
        assert py_number(1e21) == "1e+21"

    def test_pads_the_exponent_to_two_digits_and_always_signs_it(self):
        assert py_number(1e-5) == "1e-05"
        assert py_number(1e-100) == "1e-100"

    def test_names_the_values_that_are_not_numbers_as_python_does(self):
        assert py_number(math.nan) == "nan"
        assert py_number(math.inf) == "inf"
        assert py_number(-math.inf) == "-inf"
        assert py_number(-0.0) == "-0.0"


class TestThresholdError:
    def test_says_what_to_add_rather_than_only_that_it_is_wrong(self):
        assert threshold_error("abs", -0.5) == (
            "Threshold must be positive — abs monitors compare magnitudes. Add 'signed' to compare raw values."
        )
        assert re.match(r"^Threshold must be positive", threshold_error("abs", 0) or "")
        assert threshold_error("signed", 0) == (
            "Signed threshold cannot be 0 (zero-width hysteresis band); use e.g. ±0.01."
        )

    def test_allows_what_should_be_allowed(self):
        assert threshold_error("abs", 0.6) is None
        assert threshold_error("signed", -4.05) is None
        assert threshold_error("signed", 0.01) is None


class TestLimitError574:
    def test_names_the_figure_and_the_range_and_takes_one_exactly_at_the_limit(self):
        assert limit_error("Threshold", 1_000_000.01) == "Threshold must be between -1000000 and 1000000."
        assert limit_error("Strike", -1_000_000.01) == "Strike must be between -1000000 and 1000000."
        assert limit_error("Threshold", 1_000_000) is None
        assert limit_error("Threshold", -1_000_000) is None
        assert limit_error("Strike", 6500) is None


class TestOneMinusInEveryTable388:
    def test_writes_a_negative_figure_with_the_real_minus_and_leaves_a_name_alone(self):
        assert minus_sign("-0.85") == "\u22120.85"
        assert minus_sign("-.5") == "\u2212.5"
        assert minus_sign("bear-cs") == "bear-cs"
        assert minus_sign("-") == "-"
        assert table(["c", "delta"], [["x", "-0.850"]]) == "<pre>c  delta\nx  \u22120.850</pre>"


class TestRuleText:
    @staticmethod
    def rule(field: str, combo: bool, threshold: float, direction: str, compare: str) -> RuleShape:
        return RuleShape(field=field, combo=combo, threshold=threshold, direction=direction, compare=compare)

    def test_says_the_rule_back_in_the_short_form_so_a_mistyped_direction_is_visible_at_once_388(self):
        rule = self.rule
        assert (
            rule_text("Watching US.X", rule("option_delta", False, 0.6, "above", "abs"))
            == "Watching US.X: alarm when |Δ| ≥ 0.60"
        )
        assert rule_text("US.X", rule("mid_price", False, 30, "below", "abs")) == "US.X: alarm when |value| ≤ 30.00"
        # signed drops the bars, because the sign is the point
        assert (
            rule_text("bear-cs", rule("option_delta", False, -0.15, "below", "signed"))
            == "bear-cs: alarm when Δ ≤ \u22120.15"
        )
        # and a spread's signed value at or below a negative figure is its cost to close
        assert (
            rule_text("bear-cs", rule("mid_price", True, -4.05, "below", "signed"))
            == "bear-cs: alarm when close ≥ 4.05"
        )


class TestTheHelpAndTheMenu:
    def test_documents_every_command_the_menu_publishes_and_no_others(self):
        published = [c.command for c in BOT_COMMANDS]
        documented = [m.group(1) for line in HELP_TEXT.split("\n") if (m := re.match(r"^/([a-z]+)", line))]
        assert sorted(documented) == sorted(published)

    def test_must_never_be_html_parsed_which_is_why_it_is_allowed_to_contain_angle_brackets(self):
        # the usage lines are full of <date> and <CALL|PUT> placeholders. Those are the reason the reply
        # goes out as plain text: parsed as HTML, "/watch <date>" would arrive as "/watch" and the owner
        # would be told nothing at all. The parse_mode rule is asserted in test_bot.py; this is why.
        assert "<date>" in HELP_TEXT
        assert not HELP_TEXT.startswith("<pre>")

    def test_gives_every_menu_entry_a_description_which_telegram_requires(self):
        assert all(len(c.description) > 0 for c in BOT_COMMANDS)
        assert all(re.fullmatch(r"[a-z]+", c.command, re.ASCII) for c in BOT_COMMANDS)


class TestWhatOnlyThePythonCanGetWrong:
    def test_measures_a_cell_in_utf16_code_units_as_javascript_s_length_does(self):
        # the bell is ONE code point and TWO UTF-16 code units. `padEnd` and `.length` count units, so
        # the TypeScript's column is a space wider than `len` would make it — and /quotes puts the bell
        # in the FIRST column, where the width reaches every row below it. Measured against the
        # TypeScript's `table` on 2026-11-09.
        out = table(["contract", "mid"], [["261101 C6500 🔔", "1.5"], ["261101 C6500", "2.0"]])
        assert out == "<pre>contract         mid\n261101 C6500 🔔  1.5\n261101 C6500     2.0</pre>"

    def test_strips_only_what_javascript_calls_whitespace_from_a_line_s_end(self):
        # `/\s+$/`: the BOM is whitespace to JavaScript and not to Python; \x1c is the reverse
        assert table(["a", "b"], [["x", "y﻿"]]) == "<pre>a  b\nx  y</pre>"
        assert table(["a", "b"], [["x", "y\x1c"]]) == "<pre>a  b\nx  y\x1c</pre>"

    def test_fixed_is_javascript_s_to_fixed_rounding_and_text(self):
        # half away from zero on the EXACT binary value, where Python's format rounds half to even
        assert fixed(0.03125, 4) == "0.0313"
        assert fixed(2.5, 0) == "3"
        assert fixed(-1.117809, 2) == "-1.12"
        # -0 has no sign in `toFixed`, a negative that rounds to zero keeps one, and a value too large
        # for fixed notation is written as `String` writes it
        assert fixed(-0.0, 2) == "0.00"
        assert fixed(-0.001, 2) == "-0.00"
        assert fixed(1e21, 2) == "1e+21"
        assert fixed(math.nan, 2) == "NaN"

    def test_writes_a_value_that_is_not_a_number_as_javascript_s_string_does(self):
        assert js_text("N/A") == "N/A"
        assert js_text(None) == "null"
        assert js_text(True) == "true"
        assert js_text(42) == "42"
        assert js_text(4.0) == "4"
        assert js_text([1, None, "a"]) == "1,,a"
        assert js_text({"a": 1}) == "[object Object]"
        # a number goes through `py_number` in `fmt_value`, and anything else through `String` — a
        # boolean included, which Python counts as an int and `typeof` does not count as a number
        assert fmt_value("anything", True) == "true"
        assert fmt_value("option_delta", "0.5") == "0.5"

    def test_says_a_pace_gap_to_javascript_s_two_places(self):
        # 0.125 is an exact tie, which `toFixed` takes away from zero and Python's format takes to even
        assert standing(pace_gap=0.125) == "behind 0.13"
        assert standing(pace_gap=-0.125) == "ahead 0.13"


def standing(**schedule: Any) -> str:
    """`standing_note` of a holding whose schedule says this, which is all of the holding it reads."""
    full = {
        "dte_at_open": 45,
        "on_pace": None,
        "pace_gap": None,
        "target": None,
        "stop": None,
        "target_dte": None,
        "manage_by_dte": 21,
        "reached": None,
        "manage_by_due": False,
    }
    value = HoldingValue(  # type: ignore[arg-type]
        row=None,
        position=None,
        cost=None,
        pnl=None,
        captured=None,
        schedule=full | schedule,
        dte=30,
        valued_from="live",
        unpriced=None,
        close=None,
        records={},
        spx=DerivedSpx(price=None, reason="none"),
        contract_size=None,
        figures_dte=30,
    )
    return standing_note(value)


class TestClosedLine:
    """Which close `/holdings` is valued from, out of session (#380)."""

    @staticmethod
    def row(observed_on: str, observed_at: str | None) -> Any:
        return {"observed_on": observed_on, "observed_at": observed_at}

    @staticmethod
    def valued(close: Any) -> Any:
        """only `close` and `unpriced` are read"""
        return SimpleNamespace(close=close, unpriced=None)

    FRI: ClassVar[dict[str, str]] = {"observed_on": "2026-11-13", "observed_at": "2026-11-13 21:14:59.000000"}

    def test_names_the_close_on_new_york_s_clock(self):
        assert close_words(self.FRI) == "as of the close, Fri 20261113 16:14"
        assert (
            close_words(self.row("2026-09-30", "2026-09-30 20:14:00.000000")) == "as of the close, Wed 20260930 16:14"
        )

    def test_never_passes_a_reading_off_as_a_close(self):
        assert (
            close_words(self.row("2026-11-13", "2026-11-14 01:30:00.000000"))
            == "as of Fri 20261113 20:30, after the close"
        )
        assert (
            close_words(self.row("2026-11-13", "2026-11-13 10:00:00.000000"))
            == "as of Fri 20261113 05:00, before the open"
        )
        assert close_words(self.row("2026-11-13", None)) == "as of 20261113, at a time not recorded"

    def test_says_the_latest_close_and_how_many_holdings_were_valued_otherwise(self):
        fri, v = self.FRI, self.valued
        assert closed_line([v(fri), v(fri)]) == "market closed — as of the close, Fri 20261113 16:14"
        assert (
            closed_line([v(self.row("2026-11-13", "2026-11-13 21:10:00.000000")), v(fri)])
            == "market closed — as of the close, Fri 20261113 16:14"
        )
        assert (
            closed_line([v(fri), v(self.row("2026-11-13", "2026-11-14 01:30:00.000000")), v(None)])
            == "market closed — as of the close, Fri 20261113 16:14; 1 as of another reading; 1 with no close, valued live"
        )
        assert closed_line([v(None)]) == "market closed — no close recorded yet; valued live"

    def test_names_a_weekend_reading_by_its_time_never_as_a_close(self):
        # #387
        sat = self.row("2026-11-14", "2026-11-14 16:00:00.000000")  # Saturday 11:00 New York
        assert close_words(sat) == "as of Sat 20261114 11:00"
        # and it is no close to name before a weekday's, though it is in the hours and later
        assert (
            closed_line([self.valued(self.FRI), self.valued(sat)])
            == "market closed — as of the close, Fri 20261113 16:14; 1 as of another reading"
        )

    def test_in_the_curb_and_gth_says_live_and_thin_and_the_failure_whichever_way_each_was_valued(self):
        # #416
        assert closed_line([self.valued(None)], "overnight") == "overnight session — live quotes, thin"
        assert closed_line([self.valued(None)], "curb") == "Curb — live quotes, thin"
        assert (
            closed_line([self.valued(None), self.valued(self.FRI)], "overnight")
            == "overnight session — live quotes, thin; 1 not quoted, as of the close, Fri 20261113 16:14"
        )
        down_from_close = SimpleNamespace(close=self.FRI, unpriced="OpenD down")
        assert (
            closed_line([down_from_close], "overnight")
            == "overnight session — live quotes, thin; 1 not quoted, as of the close, Fri 20261113 16:14;"
            " the Provider could not be asked"
        )

    def test_says_a_holding_with_no_close_was_not_valued_where_the_provider_could_not_be_asked(self):
        # #387
        failed = SimpleNamespace(close=None, unpriced="OpenD down")
        assert (
            closed_line([self.valued(self.FRI), failed])
            == "market closed — as of the close, Fri 20261113 16:14; 1 with no close, and the Provider could not be asked"
        )
        assert (
            closed_line([failed, failed])
            == "market closed — no close recorded yet, and the Provider could not be asked"
        )
