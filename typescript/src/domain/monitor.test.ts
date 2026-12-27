/** The computational half of a monitor: what it is watching, how far that value has travelled,
 *  and whether it has breached.
 *
 *  These are not ported. The Python functions have almost no unit tests of their own — they are
 *  reached through the sweeper, which needs a session, and `threshold_fill` has exactly ONE
 *  assertion in 3,278 lines of test (`fill == 50`, in test_api_seam.py). So these were written
 *  from the invariants in CLAUDE.md and then checked value-by-value against the Python of the time,
 *  by a differential named `diff-api` that went with it (#145). The comparison runs the other way round now: this
 *  module is canonical and `python/src/optionality/monitor.py` is ported FROM it, held to
 *  testdata/golden/monitor.json exactly (ADR 0014).
 */
import { describe, expect, it } from "vitest";

import { buildSpxCode } from "./contract.ts";
import {
  comboFieldError, comboFieldSum, isBreached, monitorContracts, monitorLegCodes, monitorValue, thresholdDistance,
  thresholdFault, thresholdFill, type ByCode, type Monitor,
} from "./monitor.ts";
import { midPrice } from "./quote.ts";

const EXPIRY = "2026-10-16";
const code = (type: "CALL" | "PUT", strike: number) => buildSpxCode(EXPIRY, type, strike);

const single = (over: Partial<Monitor> = {}): Monitor => ({
  code: code("CALL", 8050), strike_date: EXPIRY, option_type: "CALL", strike: 8050,
  field: "option_delta", threshold: 0.5, direction: "above", compare: "abs", legs: null, ...over,
});

const combo = (over: Partial<Monitor> = {}): Monitor => ({
  ...single(), legs: [
    { sign: 1, option_type: "CALL", strike: 8050 },
    { sign: -1, option_type: "CALL", strike: 8075 },
  ], ...over,
});

describe("what a monitor watches", () => {
  it("uses its own code when it has no legs", () => {
    expect(monitorLegCodes(single())).toEqual([code("CALL", 8050)]);
  });

  it("builds a code per leg for a combo", () => {
    expect(monitorLegCodes(combo())).toEqual([code("CALL", 8050), code("CALL", 8075)]);
  });

  it("names the contracts it watches as a multiset, each leg as many times as its quantity (#351)", () => {
    expect(monitorContracts(single())).toEqual([code("CALL", 8050)]);
    expect(monitorContracts(combo())).toEqual([code("CALL", 8050), code("CALL", 8075)]);
    const ratio = combo({ legs: [combo().legs![0]!, { ...combo().legs![1]!, qty: 3 }] });
    expect(monitorContracts(ratio)).toEqual([code("CALL", 8050), code("CALL", 8075), code("CALL", 8075), code("CALL", 8075)]);
  });

  it("reads the field straight off the quote for a single leg", () => {
    const quotes: ByCode = { [code("CALL", 8050)]: { option_delta: 0.42 } };
    expect(monitorValue(single(), quotes)).toBe(0.42);
  });

  it("has no value when the quote is missing, and none when the field is", () => {
    expect(monitorValue(single(), {})).toBeNull();
    expect(monitorValue(single(), { [code("CALL", 8050)]: { mid_price: 1 } })).toBeNull();
    expect(monitorValue(single(), { [code("CALL", 8050)]: { option_delta: null } })).toBeNull();
  });
});

describe("combos", () => {
  const priced = (a: number, b: number): ByCode => ({
    [code("CALL", 8050)]: { option_delta: a },
    [code("CALL", 8075)]: { option_delta: b },
  });

  it("is a signed sum under the leg signs the owner chose", () => {
    expect(comboFieldSum(combo(), priced(0.4, 0.25), "option_delta")).toBeCloseTo(0.15, 12);
  });

  it("multiplies a leg's signed figure by its quantity: a 1×2 sells the second leg twice (#351)", () => {
    const ratio = combo({ legs: [
      { sign: 1, option_type: "CALL", strike: 8050 },
      { sign: -1, option_type: "CALL", strike: 8075, qty: 2 },
    ] });
    expect(comboFieldSum(ratio, priced(0.4, 0.25), "option_delta")).toBeCloseTo(-0.1, 12);
    expect(monitorValue({ ...ratio, field: "option_delta" }, priced(0.4, 0.25))).toBeCloseTo(-0.1, 12);
  });

  it("reads a leg with no quantity as one", () => {
    const ones = combo({ legs: combo().legs!.map((l) => ({ ...l, qty: 1 })) });
    expect(comboFieldSum(ones, priced(0.4, 0.25), "option_delta"))
      .toBe(comboFieldSum(combo(), priced(0.4, 0.25), "option_delta"));
  });

  it("reports nothing rather than a part sum when a leg is missing", () => {
    // any missing leg skips the combo (CLAUDE.md) — a partial exposure reads as a real one
    expect(comboFieldSum(combo(), { [code("CALL", 8050)]: { option_delta: 0.4 } }, "option_delta"))
      .toBeNull();
  });

  it("never sums implied volatility, even for a row that predates the rule", () => {
    // IV is intensive: two legs at 20% are not a 40% combo. The guard is inside the sum, not
    // only at creation, so a legacy row cannot produce a figure either.
    const iv: ByCode = {
      [code("CALL", 8050)]: { option_implied_volatility: 20 },
      [code("CALL", 8075)]: { option_implied_volatility: 18 },
    };
    expect(comboFieldError("option_implied_volatility")).toMatch(/not additive/);
    expect(comboFieldSum(combo(), iv, "option_implied_volatility")).toBeNull();
    expect(monitorValue(combo({ field: "option_implied_volatility" }), iv)).toBeNull();
  });

  it("allows the additive fields", () => {
    for (const f of ["option_delta", "option_gamma", "option_theta", "option_vega", "mid_price"]) {
      expect(comboFieldError(f), f).toBeNull();
    }
  });
});

describe("how far the value has travelled", () => {
  it("fills the fraction of the threshold reached", () => {
    // the one figure the Python suite asserts: 4.5 against a threshold of 9.0
    expect(thresholdFill(4.5, 9.0, "above", "abs")).toBe(50);
  });

  it("measures magnitude in abs mode and the raw value in signed", () => {
    expect(thresholdFill(-0.3, 0.5, "above", "abs")).toBe(60);
    // a signed monitor watching for a rise has no baseline to fill from while the value is
    // negative — it must cross from the other side first
    expect(thresholdFill(-0.3, 0.5, "above", "signed")).toBeNull();
  });

  it("counts down toward a below threshold instead of up", () => {
    expect(thresholdFill(1.0, 0.5, "below", "abs")).toBe(50);
    expect(thresholdFill(0.25, 0.5, "below", "abs")).toBe(100);
    // zero cannot be divided into, and 100% would be a lie about a value already past
    expect(thresholdFill(0.0, 0.5, "below", "abs")).toBeNull();
  });

  it("clamps to 0-100 so a breached value does not read as 340%", () => {
    expect(thresholdFill(0.6, 0.5, "above", "abs")).toBe(100);
    expect(thresholdFill(1.7, 0.5, "above", "abs")).toBe(100);
  });

  it("has nothing to fill from without a threshold", () => {
    // `not threshold` in the Python, so zero is excluded along with absent
    expect(thresholdFill(0.5, 0, "above", "abs")).toBeNull();
    expect(thresholdFill(0.5, null, "above", "abs")).toBeNull();
    expect(thresholdFill(null, 0.5, "above", "abs")).toBeNull();
    expect(thresholdFill(0.5, -0.3, "above", "signed")).toBeNull();
  });

  it("rounds the percentage half to even, on the stored value", () => {
    // Python's round() again, and this one drives the colour band on the dashboard. 12.5 and
    // 22.5 are exact ties and go to the even neighbour; 0.135 * 100 is 13.500000000000002,
    // which is not a tie at all and goes up.
    expect(thresholdFill(0.125, 1.0, "above", "abs")).toBe(12);
    expect(thresholdFill(0.225, 1.0, "above", "abs")).toBe(22);
    expect(thresholdFill(0.135, 1.0, "above", "abs")).toBe(14);
  });
});

describe("the breach decision", () => {
  it("flips truthfully AT the threshold, with no band", () => {
    // no value hysteresis: flapping is throttled by the alarm cooldown, never by widening the
    // threshold (CLAUDE.md)
    expect(isBreached(0.5, 0.5, "above", "abs")).toBe(true);
    expect(isBreached(0.4999999, 0.5, "above", "abs")).toBe(false);
    expect(isBreached(0.5, 0.5, "below", "abs")).toBe(true);
    expect(isBreached(0.5000001, 0.5, "below", "abs")).toBe(false);
  });

  it("compares magnitude in abs mode, so a put's negative delta still breaches", () => {
    expect(isBreached(-0.6, 0.5, "above", "abs")).toBe(true);
    expect(isBreached(-0.6, 0.5, "above", "signed")).toBe(false);
  });

  it("allows a negative threshold in signed mode", () => {
    expect(isBreached(-0.4, -0.3, "below", "signed")).toBe(true);
    expect(isBreached(-0.2, -0.3, "below", "signed")).toBe(false);
  });

  it("treats anything that is not below as above", () => {
    // the Python asks `direction != "below"`, so an unexpected value means above rather than
    // throwing — a monitor that cannot decide is worse than one that errs toward warning
    expect(isBreached(0.6, 0.5, "sideways", "abs")).toBe(true);
    expect(isBreached(0.4, 0.5, "sideways", "abs")).toBe(false);
  });
});

/** How far the watched figure still has to move, which a rule's sentence states: "value
 *  ≥ 6.01 — now 2.00, 4.01 away" (ADR 0023). It is the breach decision said as a number, so the
 *  one property that matters is that the two cannot disagree. */
describe("how far the figure has still to go", () => {
  it("is the room left before the breach, in the field's own units", () => {
    expect(thresholdDistance(2, 6, "above", "abs")).toBe(4);
    expect(thresholdDistance(1, 0.25, "below", "abs")).toBe(0.75);
  });

  it("goes negative past the threshold, by how far past", () => {
    expect(thresholdDistance(7, 6, "above", "abs")).toBe(-1);
    expect(thresholdDistance(0.25, 1, "below", "abs")).toBe(-0.75);
  });

  it("reads the figure as isBreached does: magnitude in abs mode, the raw value in signed", () => {
    // a put's delta of -0.5 is 0.25 short of 0.75 by magnitude, and 0.75 short of 0.25 signed
    expect(thresholdDistance(-0.5, 0.75, "above", "abs")).toBe(0.25);
    expect(thresholdDistance(-0.5, 0.25, "above", "signed")).toBe(0.75);
    expect(thresholdDistance(-0.5, -0.25, "below", "signed")).toBe(-0.25);
  });

  it("treats anything that is not below as above, as isBreached does", () => {
    expect(thresholdDistance(2, 6, "sideways", "abs")).toBe(4);
  });

  it("has no figure to measure from without a reading", () => {
    expect(thresholdDistance(null, 6, "above", "abs")).toBeNull();
    expect(thresholdDistance(undefined, 6, "above", "abs")).toBeNull();
    // a quote field that is not a number reads NaN through monitorValue, and NaN is no distance —
    // nor is a NaN threshold, which nothing can be measured against
    expect(thresholdDistance(NaN, 6, "above", "abs")).toBeNull();
    expect(thresholdDistance(2, NaN, "above", "abs")).toBeNull();
  });

  it("is zero AT the threshold, which is breached, in both directions", () => {
    expect(thresholdDistance(0.3, 0.3, "above", "abs")).toBe(0);
    expect(thresholdDistance(0.3, 0.3, "below", "abs")).toBe(0);
    expect(thresholdDistance(-2, -2, "below", "signed")).toBe(0);
  });

  it("is at or below zero exactly when isBreached says so", () => {
    // the invariant the sentence rests on: "0.00 away" beside a quiet bell, or a bell beside
    // "0.01 away", would be two definitions of a breach on one row. Checked either side of each
    // threshold and on it, both directions, both compares, and signs either way.
    const values = [-7, -6.01, -6, -5.99, -0.31, -0.3, -0.29, 0, 0.29, 0.3, 0.31, 5.99, 6, 6.01, 7];
    let checked = 0;
    for (const threshold of [0.3, 6, -0.3, -6]) {
      for (const direction of ["above", "below"]) {
        for (const compare of ["abs", "signed"]) {
          for (const value of values) {
            const d = thresholdDistance(value, threshold, direction, compare)!;
            expect(d <= 0, `${value} ${direction} ${threshold} ${compare}: ${d} away`)
              .toBe(isBreached(value, threshold, direction, compare));
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(4 * 2 * 2 * values.length);
  });
});

/** A figure is a sum of mids, and each mid a sum of a bid and an ask, so a figure exactly at its
 *  threshold is often held a hair to one side of it (#580): 4.60 − 0.40 is 4.199999999999999. */
describe("a figure exactly at its threshold, whatever its decimals (#580)", () => {
  /** direction, compare, a figure exactly at the threshold but held short of it, the threshold */
  const SHORT_BY_NOISE: [string, string, number, number][] = [
    ["above", "abs", 4.6 - 0.4, 4.2],
    ["above", "abs", 0.4 - 4.6, 4.2],
    ["below", "abs", 10.55 - 6.35, 4.2],
    ["above", "signed", 4.6 - 0.4, 4.2],
    ["below", "signed", 0.4 - 4.6, -4.2],
    ["above", "signed", 6.35 - 10.55, -4.2],
  ];

  it("breaches, though the sum is held on the wrong side, and is 0 away", () => {
    for (const [direction, compare, value, threshold] of SHORT_BY_NOISE) {
      const metric = compare === "abs" ? Math.abs(value) : value;
      const what = `${value} ${direction} ${threshold} ${compare}`;
      expect(direction === "below" ? metric > threshold : metric < threshold, `${what}: held short`).toBe(true);
      expect(isBreached(value, threshold, direction, compare), what).toBe(true);
      expect(thresholdDistance(value, threshold, direction, compare), what).toBe(0);
    }
  });

  it("is 0 away when it is held a hair past it too, never past by nothing", () => {
    expect(thresholdDistance(10.55 - 6.35, 4.2, "above", "abs")).toBe(0);
    expect(thresholdDistance(4.6 - 0.4, 4.2, "below", "abs")).toBe(0);
  });

  it("is 0 and never −0, a zero of either sign included", () => {
    // `toBe` is Object.is, which tells the two apart
    for (const direction of ["above", "below"]) {
      for (const compare of ["abs", "signed"]) {
        for (const [value, threshold] of [[4.2, 4.2], [4.6 - 0.4, 4.2], [0, 0], [-0, 0], [0, -0], [-0, -0]] as const) {
          expect(thresholdDistance(value, threshold, direction, compare)).toBe(0);
        }
      }
    }
  });

  it("holds for a single contract's mid, which is worked out as well", () => {
    // 0.60 at 0.70 is 0.65, held as 0.6499999999999999; 0.20 at 0.40 is 0.30, held a hair over
    expect(midPrice(0.6, 0.7)!).toBeLessThan(0.65);
    expect(isBreached(midPrice(0.6, 0.7)!, 0.65, "above", "abs")).toBe(true);
    expect(midPrice(0.2, 0.4)!).toBeGreaterThan(0.3);
    expect(isBreached(midPrice(0.2, 0.4)!, 0.3, "below", "abs")).toBe(true);
  });

  it("does not breach half a cent short, nor by any step a figure takes", () => {
    for (const [value, threshold, direction, compare] of [
      [4.195, 4.2, "above", "abs"], [4.205, 4.2, "below", "abs"],
      [4.195, 4.2, "above", "signed"], [-4.195, -4.2, "below", "signed"],
      // a gamma against a five-place threshold, and a delta to eight places
      [0.0001499, 0.00015, "above", "abs"], [0.0001501, 0.00015, "below", "abs"],
      [0.59999999, 0.6, "above", "abs"], [0.60000001, 0.6, "below", "abs"],
    ] as const) {
      expect(isBreached(value, threshold, direction, compare), `${value} ${direction} ${threshold}`).toBe(false);
      expect(thresholdDistance(value, threshold, direction, compare)!).toBeGreaterThan(0);
    }
  });

  it("measures a threshold smaller than the noise it drops by itself, and rings on nothing short of it", () => {
    for (const tiny of [1e-9, 1.4e-9, 3e-12, 1e-300, 5e-324]) {
      expect(isBreached(0, tiny, "above", "abs"), `0 against ${tiny}`).toBe(false);
      expect(isBreached(tiny / 2, tiny, "above", "abs"), `half of ${tiny}`).toBe(tiny / 2 === tiny);
      expect(isBreached(tiny, tiny, "above", "abs")).toBe(true);
      expect(isBreached(tiny * 2, tiny, "below", "abs"), `twice ${tiny}`).toBe(false);
      expect(isBreached(0, -tiny, "below", "signed"), `0 against -${tiny}`).toBe(false);
    }
    expect(isBreached(0.9e-9, 1e-9, "above", "abs")).toBe(false);
    expect(thresholdDistance(0, 1e-9, "above", "abs")).toBe(1e-9);
  });

  it("tells one contract from none against the largest threshold there is, and past it", () => {
    for (const large of [1_000_000, 9_007_199_254_740_991, 1e21, 1e300]) {
      const less = large === 1e21 || large === 1e300 ? large * (1 - 2 ** -52) : large - 1;
      expect(isBreached(less, large, "above", "abs"), `${less} against ${large}`).toBe(false);
      expect(isBreached(large, large, "above", "abs")).toBe(true);
      expect(isBreached(large, less, "below", "abs")).toBe(false);
    }
    // cents of a large sum: 1000000.10 − 0.10 is a hair off a million, and half a cent is not
    expect(isBreached(999_999.995, 1_000_000, "above", "abs")).toBe(false);
    expect(isBreached(1_000_000.7 - 0.7, 1_000_000, "above", "abs")).toBe(true);
  });

  it("answers as it always did where a figure or a threshold is no finite number", () => {
    for (const direction of ["above", "below"]) {
      for (const compare of ["abs", "signed"]) {
        for (const [value, threshold] of [[NaN, 4.2], [4.2, NaN], [NaN, NaN], [NaN, Infinity]] as const) {
          expect(isBreached(value, threshold, direction, compare)).toBe(false);
          expect(thresholdDistance(value, threshold, direction, compare)).toBeNull();
        }
      }
    }
    expect(isBreached(Infinity, 4.2, "above", "abs")).toBe(true);
    expect(thresholdDistance(Infinity, 4.2, "above", "abs")).toBe(-Infinity);
    expect(isBreached(-Infinity, 4.2, "above", "signed")).toBe(false);
    expect(thresholdDistance(-Infinity, 4.2, "above", "signed")).toBe(Infinity);
    // an infinite THRESHOLD, which no door takes: met by the same infinity, with no distance to give
    expect(isBreached(Infinity, Infinity, "above", "abs")).toBe(true);
    expect(thresholdDistance(Infinity, Infinity, "above", "abs")).toBeNull();
  });

  it("serves the distance unrounded away from the threshold", () => {
    expect(thresholdDistance(4.6 - 0.5, 4.2, "above", "abs")).toBe(0.10000000000000053);
    expect(thresholdDistance(0.1 + 0.2, 0.25, "above", "abs")).toBe(-0.050000000000000044);
    expect(thresholdDistance(1 / 3, 0.25, "below", "abs")).toBe(0.08333333333333331);
  });

  it("agrees with whole numbers over every two-leg and many four-leg spreads", () => {
    // the prices in fortieths of a point, a mid's own step, where at, past and short are not in doubt
    const valued = (ticks: number[]) => ({
      ticks: ticks.reduce((sum, t, i) => sum + (i % 2 ? -t : t), 0),
      value: ticks.reduce((sum, t, i) => sum + (i % 2 ? -1 : 1) * (t / 40), 0),
    });
    const spreads: number[][] = [];
    for (let a = 0; a <= 800; a += 2) for (let b = 0; b <= 800; b += 2) spreads.push([a, b]);
    let seed = 580;
    const draw = (n: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % n; };
    for (let i = 0; i < 40_000; i++) spreads.push([draw(1600), draw(1600), draw(1600), draw(1600)]);
    const wrong: string[] = [];
    let exact = 0;
    let noisy = 0;
    for (const legs of spreads) {
      const { ticks, value } = valued(legs);
      for (const at of [168, 336, 672]) {
        for (const [direction, compare, t] of [
          ["above", "abs", at], ["below", "abs", at], ["above", "signed", at], ["below", "signed", -at],
        ] as const) {
          const threshold = t / 40;
          const size = compare === "abs" ? Math.abs(ticks) : ticks;
          const breached = direction === "below" ? size <= t : size >= t;
          const d = thresholdDistance(value, threshold, direction, compare)!;
          if (size === t) {
            exact++;
            if ((compare === "abs" ? Math.abs(value) : value) !== threshold) noisy++;
          }
          if (isBreached(value, threshold, direction, compare) !== breached || (d <= 0) !== breached
            || (size === t) !== Object.is(d, 0)) wrong.push(`${legs} ${direction} ${threshold} ${compare}: ${d}`);
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    // it met what it is about: figures exactly at a threshold, many of them held off it
    expect(exact).toBeGreaterThan(3000);
    expect(noisy).toBeGreaterThan(1000);
  });

  it("is at or below zero exactly when isBreached says so, over all of those at once", () => {
    const thresholds = [4.2, -4.2, 0.65, 0.00015, 1e-9, -1e-9, 5e-324, 1_000_000];
    const off = [0, 1e-16, 1e-12, 4.9e-9, 5e-9, 5.1e-9, 1e-8, 1e-6, 0.005, 1];
    let checked = 0;
    for (const threshold of thresholds) {
      const values = [NaN, Infinity, -Infinity, 0, -0, 4.6 - 0.4, 10.55 - 6.35, ...off.flatMap((by) =>
        [threshold + by, threshold - by, -threshold + by, threshold * (1 + by), threshold * (1 - by)])];
      for (const value of values) {
        for (const direction of ["above", "below"]) {
          for (const compare of ["abs", "signed"]) {
            const d = thresholdDistance(value, threshold, direction, compare);
            const what = `${value} ${direction} ${threshold} ${compare}: ${d} away`;
            expect(d !== null && d <= 0, what).toBe(isBreached(value, threshold, direction, compare));
            expect(d === null, what).toBe(Number.isNaN(value));
            expect(Object.is(d, -0), what).toBe(false);
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(thresholds.length * (7 + off.length * 5) * 4);
  });
});

/** The threshold rule itself, which lived in three places under two signatures.
 *
 *  Both halves follow from the alarm flipping truthfully AT the threshold with no value hysteresis
 *  (CLAUDE.md, ratified): a non-positive absolute threshold is breached by everything, and a signed
 *  threshold of zero is a band of zero width that a value can sit exactly on.
 */
describe("why a threshold cannot be compared that way", () => {
  it("refuses an absolute threshold that is not positive", () => {
    expect(thresholdFault("abs", -0.5)).toBe("abs-not-positive");
    expect(thresholdFault("abs", 0), "zero is breached by everything too").toBe("abs-not-positive");
    expect(thresholdFault("abs", 0.01), "the smallest positive one is fine").toBeNull();
  });

  it("refuses a signed threshold of exactly zero, and only zero", () => {
    expect(thresholdFault("signed", 0)).toBe("signed-zero");
    expect(thresholdFault("signed", -4.05), "negative thresholds are legal when signed").toBeNull();
    expect(thresholdFault("signed", 0.01)).toBeNull();
  });

  it("knows nothing about wording", () => {
    // three surfaces say this three ways — the API long, the PATCH route short, the bot longer
    // still because it is read without the form that produced it. The RULE is one.
    expect(thresholdFault("abs", -1)).not.toContain(" ");
  });
});
