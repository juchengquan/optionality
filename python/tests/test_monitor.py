"""A figure exactly at its threshold, whatever float noise its sum carries (#580).

The golden cases hold the port to the TypeScript value by value. What they cannot say is the promise
over a range: that every spread whose prices land exactly on the threshold rings, that none a step
short does, and that `threshold_distance` never disagrees with `is_breached`. Mirrors the describe of
the same subject in `typescript/src/domain/monitor.test.ts`.
"""

import math
import random
from itertools import product

from optionality.monitor import is_breached, threshold_distance

SIDES = list(product(("above", "below"), ("abs", "signed")))


def test_a_sum_exactly_at_its_threshold_breaches_though_it_is_held_short_of_it():
    assert 4.6 - 0.4 < 4.2 < 10.55 - 6.35
    for value, threshold, direction, compare in [
        (4.6 - 0.4, 4.2, "above", "abs"),
        (0.4 - 4.6, 4.2, "above", "abs"),
        (10.55 - 6.35, 4.2, "below", "abs"),
        (4.6 - 0.4, 4.2, "above", "signed"),
        (0.4 - 4.6, -4.2, "below", "signed"),
    ]:
        assert is_breached(value, threshold, direction, compare) is True, (value, threshold, direction)
        assert threshold_distance(value, threshold, direction, compare) == 0


def test_agrees_with_whole_numbers_over_every_two_leg_and_many_four_leg_spreads():
    # the prices in fortieths of a point, a mid's own step, where at, past and short are not in doubt
    draw = random.Random(580)
    spreads = [(a, b) for a in range(0, 801, 4) for b in range(0, 801, 4)]
    spreads += [tuple(draw.randrange(1600) for _ in range(4)) for _ in range(20_000)]
    exact = noisy = 0
    for legs in spreads:
        ticks = sum(-t if i % 2 else t for i, t in enumerate(legs))
        value = 0.0
        for i, t in enumerate(legs):
            value += (-1 if i % 2 else 1) * (t / 40)
        for at in (168, 336, 672):
            for direction, compare, t in [
                ("above", "abs", at),
                ("below", "abs", at),
                ("above", "signed", at),
                ("below", "signed", -at),
            ]:
                size = abs(ticks) if compare == "abs" else ticks
                breached = size <= t if direction == "below" else size >= t
                what = (legs, direction, t / 40, compare)
                assert is_breached(value, t / 40, direction, compare) is breached, what
                d = threshold_distance(value, t / 40, direction, compare)
                assert (d <= 0) is breached, what
                assert (d == 0) is (size == t), what
                exact += size == t
                noisy += size == t and (abs(value) if compare == "abs" else value) != t / 40
    # it met what it is about: figures exactly at a threshold, many of them held off it
    assert exact > 1000
    assert noisy > 400


def test_the_distance_is_at_or_below_zero_exactly_when_it_is_breached():
    thresholds = [4.2, -4.2, 0.65, 0.00015, 1e-9, -1e-9, 5e-324, 1_000_000.0]
    off = [0.0, 1e-16, 1e-12, 4.9e-9, 5e-9, 5.1e-9, 1e-8, 1e-6, 0.005, 1.0]
    for threshold in thresholds:
        values = [math.nan, math.inf, -math.inf, 0.0, -0.0, 4.6 - 0.4, 10.55 - 6.35]
        for by in off:
            values += [threshold + by, threshold - by, -threshold + by, threshold * (1 + by), threshold * (1 - by)]
        for value, (direction, compare) in product(values, SIDES):
            d = threshold_distance(value, threshold, direction, compare)
            what = (value, threshold, direction, compare, d)
            assert (d is not None and d <= 0) is is_breached(value, threshold, direction, compare), what
            assert (d is None) is math.isnan(value), what
            # -0 is equal to 0 and is not the 0 the TypeScript answers
            assert d is None or d != 0 or math.copysign(1.0, d) == 1.0, what


def test_a_threshold_smaller_than_the_noise_it_drops_rings_on_nothing_short_of_it():
    for tiny in (1e-9, 1.4e-9, 3e-12, 1e-300, 5e-324):
        assert is_breached(0.0, tiny, "above", "abs") is False
        assert is_breached(tiny, tiny, "above", "abs") is True
        assert is_breached(tiny * 2, tiny, "below", "abs") is False
        assert is_breached(0.0, -tiny, "below", "signed") is False
    assert is_breached(0.9e-9, 1e-9, "above", "abs") is False


def test_tells_one_contract_from_none_against_a_large_threshold():
    for large in (1_000_000.0, 9_007_199_254_740_991.0):
        assert is_breached(large - 1, large, "above", "abs") is False
        assert is_breached(large, large, "above", "abs") is True
        assert is_breached(large, large - 1, "below", "abs") is False
    assert is_breached(1_000_000.7 - 0.7, 1_000_000.0, "above", "abs") is True


def test_the_distance_is_unrounded_away_from_the_threshold():
    assert threshold_distance(4.6 - 0.5, 4.2, "above", "abs") == 0.10000000000000053
    assert threshold_distance(1 / 3, 0.25, "below", "abs") == 0.08333333333333331
