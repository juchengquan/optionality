/** The add form's draft (#293): what it starts as, what a save posts, and what it refuses before
 *  posting anything. The body is parsed with the route's own schema, `SpreadsIn`, so the form
 *  cannot drift from what `POST /spreads` takes. */
import { describe, expect, it } from "vitest";

import { SpreadsIn } from "backend/schemas";
import {
  addLeg, addSpread, contractCode, deltaEnabled, deltaShown, derivedName, flipSide, MAX_LEGS, MIN_LEGS, newDraft, previewOf,
  contractCode as codeOf, isCreditStop, besideOf, keeps, removeLeg, saveWords, takesOver, setLeg, setSpread, spreadsBody, stopWarning, valueChoosable, valueDefault, valueDirectionShown,
  valueEnabled, valueHint, valueShown,
  type AddDraft, type SpreadDraft,
} from "../add";
import type { Monitor, Payoff } from "../shared/api";
import { bookOf, scenario, scenarioNames } from "../testing/scenarioBook";

/** The condor the audit timed: two spreads on one expiry, each with its credit. */
function condor(held = true): AddDraft {
  let d = newDraft("2026-11-11");
  d = { ...d, held, expiry: "2026-12-18" };
  d = addSpread(d, "call");
  const [p, c] = d.spreads;
  d = setLeg(d, p!.key, 0, { strike: "7150" });
  d = setLeg(d, p!.key, 1, { strike: "7100" });
  d = setLeg(d, c!.key, 0, { strike: "7700" });
  d = setLeg(d, c!.key, 1, { strike: "7750" });
  return {
    ...d,
    spreads: d.spreads.map((s, i) => ({ ...s, entry: i === 0 ? "1.50" : "1.25" })),
  };
}

/** A held credit spread's stop as posted: its cost to close at 2x the Entry or more. The value is
 *  signed (minus is short), so that is the value at or BELOW minus 2x the Entry — never its size,
 *  which a spread past its max profit reaches too (review of #343). */
const stop = (t: number) => ({ threshold: -t, direction: "below", compare: "signed" });

const bodyOf = (d: AddDraft) => {
  const out = spreadsBody(d);
  if ("error" in out) throw new Error(out.error);
  return out.body;
};

describe("a new draft", () => {
  it("is one put spread, watched, opened on the New York trading day it is given once held", () => {
    const d = newDraft("2026-11-11");
    expect(d.held).toBe(false);
    expect(d.opened).toBe("2026-11-11");
    expect(d.expiry).toBe("");
    expect(d.spreads).toHaveLength(1);
    expect(d.spreads[0]!.legs.map((l) => [l.side, l.option_type])).toEqual([["short", "PUT"], ["long", "PUT"]]);
    expect([valueEnabled(d.held, d.spreads[0]!), deltaEnabled(d.spreads[0]!)]).toEqual([true, true]);
  });

  it("fills in no figure for either choice, so pressing I hold it later is what starting held was (2026-12-24)", () => {
    const [s] = newDraft("2026-11-11").spreads;
    expect([s!.valueOn, s!.valueAt, s!.watchAt, s!.deltaOn, s!.deltaAt, s!.valueDirection, s!.watchDirection, s!.entry])
      .toEqual([null, null, null, null, null, null, null, ""]);
  });

  it("adds a call spread, and a condor as ONE four-leg holding", () => {
    const d = addSpread(addSpread(newDraft("2026-11-11"), "call"), "condor");
    expect(d.spreads.map((s) => s.legs.map((l) => `${l.side[0]}${l.option_type[0]}`).join(" "))).toEqual([
      "sP lP", "sC lC", "sP lP sC lC",
    ]);
    expect(new Set(d.spreads.map((s) => s.key)).size).toBe(3);
  });
});

describe("the body a save posts", () => {
  it("is the condor as two held spreads with their four Monitors, the expiry said once", () => {
    const body = bodyOf(condor());
    expect(SpreadsIn.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      strike_date: "2026-12-18",
      spreads: [
        {
          name: "20261218_P7150_P7100", held: true, entry: 1.5, contracts: 1, opened_at: "2026-11-11",
          legs: [
            { side: "short", option_type: "PUT", strike: 7150 },
            { side: "long", option_type: "PUT", strike: 7100 },
          ],
          // the stop at 2x the Entry, and the short leg's delta at 0.30
          monitors: [stop(3), { option_type: "PUT", strike: 7150, threshold: 0.3 }],
        },
        {
          name: "20261218_C7700_C7750", held: true, entry: 1.25, contracts: 1, opened_at: "2026-11-11",
          legs: [
            { side: "short", option_type: "CALL", strike: 7700 },
            { side: "long", option_type: "CALL", strike: 7750 },
          ],
          monitors: [stop(2.5), { option_type: "CALL", strike: 7700, threshold: 0.3 }],
        },
      ],
    });
  });

  it("leaves out a default that was switched off", () => {
    const d = condor();
    const off = { ...d, spreads: d.spreads.map((s, i) => (i === 0 ? { ...s, valueOn: false } : { ...s, deltaOn: false })) };
    const body = bodyOf(off);
    expect(body.spreads.map((s) => s.monitors)).toEqual([
      [{ option_type: "PUT", strike: 7150, threshold: 0.3 }],
      [stop(2.5)],
    ]);
  });

  it("takes a threshold typed over the default", () => {
    const d = condor();
    const typed = { ...d, spreads: d.spreads.map((s) => ({ ...s, valueAt: "4", deltaAt: "0.25" })) };
    expect(bodyOf(typed).spreads[0]!.monitors).toEqual([
      stop(4), { option_type: "PUT", strike: 7150, threshold: 0.25 },
    ]);
  });

  it("watches a spread at the thresholds typed, and carries no holding's figures", () => {
    const d = condor(false);
    const typed = { ...d, spreads: d.spreads.map((s) => ({ ...s, entry: "", watchAt: "1.8", deltaAt: "0.15" })) };
    const body = bodyOf(typed);
    expect(SpreadsIn.safeParse(body).success).toBe(true);
    expect(body.spreads[0]).toEqual({
      name: "20261218_P7150_P7100", held: false,
      legs: [
        { side: "short", option_type: "PUT", strike: 7150 },
        { side: "long", option_type: "PUT", strike: 7100 },
      ],
      monitors: [{ threshold: 1.8 }, { option_type: "PUT", strike: 7150, threshold: 0.15 }],
    });
  });

  it("gives a delta Monitor to EVERY short leg of a four-leg holding", () => {
    let d = addSpread({ ...newDraft("2026-11-11"), held: true, expiry: "2026-12-18", spreads: [] }, "condor");
    const key = d.spreads[0]!.key;
    ["7150", "7100", "7700", "7750"].forEach((k, i) => { d = setLeg(d, key, i, { strike: k }); });
    d = { ...d, spreads: [{ ...d.spreads[0]!, entry: "2.75" }] };
    expect(bodyOf(d).spreads[0]!.monitors).toEqual([
      stop(5.5),
      { option_type: "PUT", strike: 7150, threshold: 0.3 },
      { option_type: "CALL", strike: 7700, threshold: 0.3 },
    ]);
  });

  it("posts a held credit's stop as its cost to close, so it never rings at max profit", () => {
    // the review's demo: an iron condor taken in for 5.50, whose value reaches +30 past its call
    // side — the size of which, compared abs, rang the old ">= 11" stop at max profit
    let d = addSpread({ ...newDraft("2026-11-11"), held: true, expiry: "2026-12-18", spreads: [] }, "condor");
    const key = d.spreads[0]!.key;
    ["7000", "6975", "7225", "7200"].forEach((k, i) => { d = setLeg(d, key, i, { strike: k }); });
    d = { ...d, spreads: [{ ...d.spreads[0]!, entry: "5.50" }] };
    const body = bodyOf(d);
    expect(SpreadsIn.safeParse(body).success).toBe(true);
    expect(body.spreads[0]!.monitors[0]).toEqual({ threshold: -11, direction: "below", compare: "signed" });
  });

  it("keeps a watched spread's value rule as the size typed, and a debit's typed by hand, at or below (#405)", () => {
    expect(bodyOf({ ...condor(false), spreads: [{ ...condor(false).spreads[0]!, watchAt: "1.8", deltaOn: false }] })
      .spreads[0]!.monitors).toEqual([{ threshold: 1.8 }]);
    const d = condor();
    const debit = { ...d, spreads: [{ ...d.spreads[0]!, entry: "-1.50", valueOn: true, valueAt: "0.5", deltaOn: false }] };
    expect(bodyOf(debit).spreads[0]!.monitors).toEqual([{ threshold: 0.5, direction: "below" }]);
  });

  it("names a spread by its expiry and strikes unless a name was typed", () => {
    expect(derivedName("2026-12-18", condor().spreads[0]!.legs)).toBe("20261218_P7150_P7100");
    const d = condor();
    expect(bodyOf({ ...d, spreads: [{ ...d.spreads[0]!, name: " my put " }] }).spreads[0]!.name).toBe("my put");
  });
});

describe("what it refuses before posting", () => {
  const refused = (d: AddDraft) => {
    const out = spreadsBody(d);
    return "error" in out ? out.error : null;
  };

  it("an expiry not typed", () => {
    expect(refused({ ...condor(), expiry: "" })).toBe("type the expiry");
  });

  it("a strike not typed", () => {
    const d = condor();
    expect(refused(setLeg(d, d.spreads[1]!.key, 1, { strike: "" }))).toBe("spread 2: type every strike");
  });

  it("a held spread's stop with no Entry to double", () => {
    const d = condor();
    expect(refused({ ...d, spreads: [{ ...d.spreads[0]!, entry: "" }] }))
      .toBe("spread 1: type the Entry, or the value its rule watches for");
  });

  it("a watched spread's thresholds left blank", () => {
    expect(refused({ ...condor(false), spreads: [{ ...condor(false).spreads[0]!, entry: "" }] }))
      .toBe("spread 1: type the value its rule watches for");
  });

  it("a watched spread with every Monitor switched off", () => {
    const d = condor(false);
    expect(refused({ ...d, spreads: [{ ...d.spreads[0]!, valueOn: false, deltaOn: false }] }))
      .toBe("spread 1 is watched and has no rule: switch one on");
  });

  it("a count that is not a whole number of contracts", () => {
    const d = condor();
    expect(refused({ ...d, spreads: [{ ...d.spreads[0]!, contracts: "1.5" }] }))
      .toBe("spread 1: contracts is a whole number, 1 or more");
  });
});

describe("the preview", () => {
  it("draws each spread at its Entry, per contract, once every strike is typed", () => {
    const d = condor();
    expect(previewOf(d, d.spreads[0]!)).toEqual({
      legs: [
        { side: "short", option_type: "PUT", strike: 7150 },
        { side: "long", option_type: "PUT", strike: 7100 },
      ],
      entry: 1.5, contracts: 1,
    });
    const blank = setLeg(d, d.spreads[0]!.key, 0, { strike: "" });
    expect(previewOf(blank, blank.spreads[0]!)).toBeNull();
  });

  it("changes when a leg's side is flipped", () => {
    const d = condor();
    const flipped = flipSide(d, d.spreads[0]!.key, 1);
    expect(previewOf(flipped, flipped.spreads[0]!)!.legs[1]!.side).toBe("short");
  });

  it("draws a watched spread at the value it watches for", () => {
    const d = condor(false);
    const s = { ...d.spreads[0]!, watchAt: "1.8" };
    expect(previewOf(d, s)!.entry).toBe(1.8);
  });

  it("doubles the Entry for a held spread's stop, to the cent", () => {
    expect(valueDefault(true, { ...condor().spreads[0]!, entry: "1.333" })).toBe("2.67");
    expect(valueDefault(false, condor().spreads[0]!)).toBe("");
  });
});

describe("a debit spread's stop", () => {
  /** A long put spread, bought for 1.50: its value FALLS when it loses. */
  const debit = () => {
    const d = condor();
    return { ...d, spreads: [{ ...d.spreads[0]!, entry: "-1.50", legs: d.spreads[0]!.legs.map((l) => ({ ...l, side: l.side === "short" ? "long" as const : "short" as const })) }] };
  };

  it("starts switched OFF, with no threshold, because 2x the Entry above would fire on a gain", () => {
    const d = debit();
    expect(valueEnabled(true, d.spreads[0]!)).toBe(false);
    expect(valueDefault(true, d.spreads[0]!)).toBe("");
    expect(valueHint(true, d.spreads[0]!)).toBe("a debit spread's stop is a fall in its value: at or below");
    expect(bodyOf(d).spreads[0]!.monitors).toEqual([{ option_type: "PUT", strike: 7100, threshold: 0.3 }]);
  });

  it("is called the stop at or below alone: at or above it is a signal, with no note and its place kept", () => {
    const s = debit().spreads[0]!;
    expect(valueHint(true, { ...s, valueDirection: "above" })).toBeNull();
    expect(valueHint(true, { ...s, valueDirection: "below" })).toBe("a debit spread's stop is a fall in its value: at or below");
    // watched, there is never one, so no place for it either
    expect(valueHint(false, s)).toBeUndefined();
  });

  it("can still be switched on by hand, and then wants its threshold typed", () => {
    const d = debit();
    const on = { ...d, spreads: [{ ...d.spreads[0]!, valueOn: true }] };
    expect(valueEnabled(true, on.spreads[0]!)).toBe(true);
    expect(spreadsBody(on)).toEqual({ error: "spread 1: type the value its rule watches for" });
  });

  it("gives a watched figure way to the holding's default when held — an empty ≤, on — and keeps it for Watch (owner, #408)", () => {
    const d = debit();
    const watched = { ...d.spreads[0]!, watchAt: "0.40", watchDirection: "above" as const };
    // held: the entry signal is no stop — the rule stays on, at or below, for the stop to be typed
    expect([valueEnabled(true, watched), valueDirectionShown(true, watched), valueShown(true, watched)]).toEqual([true, "below", ""]);
    expect(spreadsBody({ ...d, spreads: [watched] })).toEqual({ error: "spread 1: type the value its rule watches for" });
    // and back on Watch, what was typed
    expect([valueEnabled(false, watched), valueDirectionShown(false, watched), valueShown(false, watched)]).toEqual([true, "above", "0.40"]);
    // the stop typed held is the held one's, and a box emptied to retype stays on
    const stop = { ...watched, valueAt: "0.75" };
    expect(bodyOf({ ...d, spreads: [stop] }).spreads[0]!.monitors[0]).toEqual({ threshold: 0.75, direction: "below" });
    expect(valueShown(false, stop)).toBe("0.40");
    expect(valueEnabled(true, { ...stop, valueAt: "" })).toBe(true);
    // switched off by hand, it is off, figure or none
    expect(valueEnabled(true, { ...stop, valueOn: false })).toBe(false);
  });

  it("keeps a credit spread's on, saying it is the stop", () => {
    expect(valueEnabled(true, condor().spreads[0]!)).toBe(true);
    expect(valueHint(true, condor().spreads[0]!)).toBe("2× the Entry: the stop");
  });
});

describe("a stop that can never fire", () => {
  /** What `POST /positions/payoff` answers for the spread's preview: the most it can cost to close
   *  is its Entry less its max loss, which is all the warning reads (`payoffAtExpiry`'s figure). */
  const drawn = (d: AddDraft, s: SpreadDraft, maxLoss: number | null) => ({
    key: JSON.stringify(previewOf(d, s)),
    payoff: { at_strikes: [], slope_below: 0, slope_above: 0, breakevens: [], max_profit: null, max_loss: maxLoss } as Payoff,
  });
  const at = (d: AddDraft, s: SpreadDraft, maxLoss: number | null) => stopWarning(d, s, drawn(d, s, maxLoss));

  it("is warned of when 2x the credit is at or past what the served payoff says it can cost to close", () => {
    const d = condor();
    const wide = { ...d.spreads[0]!, entry: "1.50" };
    expect(at(d, wide, -48.5)).toBeNull();
    const rich = { ...d.spreads[0]!, entry: "25" };
    expect(at(d, rich, -25)).toBe("the stop at 50.00 can never fire: this spread costs at most 50.00 to close");
    // a condor as one holding costs at most its wider side: whatever the payoff route says it is
    let c = addSpread({ ...newDraft("2026-11-11"), held: true, expiry: "2026-12-18", spreads: [] }, "condor");
    ["7150", "7100", "7700", "7800"].forEach((k, i) => { c = setLeg(c, c.spreads[0]!.key, i, { strike: k }); });
    const s = { ...c.spreads[0]!, entry: "60" };
    expect(at(c, s, -40)).toBe("the stop at 120.00 can never fire: this spread costs at most 100.00 to close");
  });

  it("reads any number of legs from the served figure, not from the legs (#334)", () => {
    const d = sixLegs();
    const s = { ...d.spreads[0]!, entry: "30" };
    // six legs whose worst case is 75 to close: 2x30 = 60 can fire, and a richer 40 cannot
    expect(at(d, s, -45)).toBeNull();
    const rich = { ...s, entry: "40" };
    expect(at(d, rich, -35)).toBe("the stop at 80.00 can never fire: this spread costs at most 75.00 to close");
  });

  it("is not warned of before the payoff is served, or from a curve drawn for other legs", () => {
    const d = condor();
    const rich = { ...d.spreads[0]!, entry: "25" };
    expect(stopWarning(d, rich, null)).toBeNull();
    // a payoff served for other legs, whose figure WOULD warn were it this draft's
    const narrow = { ...rich, legs: [rich.legs[0]!, { ...rich.legs[1]!, strike: "7140" }] };
    const stale = drawn(d, narrow, -15);
    expect(stopWarning(d, narrow, stale)).toBe("the stop at 50.00 can never fire: this spread costs at most 40.00 to close");
    expect(stopWarning(d, rich, stale)).toBeNull();
  });

  it("is not warned of for a watched spread, a debit, a stop switched off, or no floor", () => {
    const d = condor();
    const w = condor(false);
    expect(at(w, { ...w.spreads[0]!, watchAt: "60" }, -10)).toBeNull();
    expect(at(d, { ...d.spreads[0]!, entry: "25", valueOn: false }, -25)).toBeNull();
    expect(at(d, { ...d.spreads[0]!, entry: "-25" }, -25)).toBeNull();
    expect(at(d, { ...d.spreads[1]!, entry: "25", legs: [d.spreads[1]!.legs[0]!] }, null)).toBeNull();
  });
});

/** A six-leg spread on one expiry: the condor with a further wing bought on each side. */
function sixLegs(): AddDraft {
  let d = addSpread({ ...newDraft("2026-11-11"), held: true, expiry: "2026-12-18", spreads: [] }, "condor");
  const key = d.spreads[0]!.key;
  d = addLeg(addLeg(d, key), key);
  ["7150", "7100", "7700", "7750", "7050", "7800"].forEach((k, i) => { d = setLeg(d, key, i, { strike: k }); });
  return setLeg(d, key, 4, { option_type: "PUT" });
}

describe("legs added and removed (#334)", () => {
  it("adds a leg up to six, each a long of the last leg's type until changed", () => {
    let d = { ...newDraft("2026-11-11"), expiry: "2026-12-18" };
    const key = d.spreads[0]!.key;
    expect([MIN_LEGS, MAX_LEGS]).toEqual([2, 6]);
    for (let n = 3; n <= 6; n++) {
      d = addLeg(d, key);
      expect(d.spreads[0]!.legs).toHaveLength(n);
    }
    expect(d.spreads[0]!.legs.slice(2).map(({ key: _, ...l }) => l))
      .toEqual(Array(4).fill({ side: "long", option_type: "PUT", strike: "", qty: "1" }));
    // each leg its own key, kept when legs around it come and go, so the form's focus follows it
    const keys = d.spreads[0]!.legs.map((l) => l.key);
    expect(new Set(keys).size).toBe(6);
    expect(removeLeg(d, key, 1).spreads[0]!.legs.map((l) => l.key)).toEqual(keys.filter((_, i) => i !== 1));
    expect(addLeg(d, key)).toBe(d);
  });

  it("removes any leg down to two, keeping the others in their order", () => {
    const d = sixLegs();
    const key = d.spreads[0]!.key;
    const less = removeLeg(d, key, 1);
    expect(less.spreads[0]!.legs.map((l) => `${l.side[0]}${l.option_type[0]}${l.strike}`))
      .toEqual(["sP7150", "sC7700", "lC7750", "lP7050", "lC7800"]);
    let two = d;
    while (two.spreads[0]!.legs.length > 2) two = removeLeg(two, key, 0);
    expect(removeLeg(two, key, 0)).toBe(two);
  });

  for (const n of [3, 5, 6]) {
    it(`posts a ${n}-leg spread the route accepts, each leg its own side, type and strike`, () => {
      let d = sixLegs();
      const key = d.spreads[0]!.key;
      while (d.spreads[0]!.legs.length > n) d = removeLeg(d, key, d.spreads[0]!.legs.length - 1);
      d = { ...d, spreads: [{ ...d.spreads[0]!, entry: "3" }] };
      const body = bodyOf(d);
      expect(SpreadsIn.safeParse(body).success).toBe(true);
      expect(body.spreads[0]!.legs).toEqual(d.spreads[0]!.legs.map(({ key: _, qty: __, ...l }) => ({ ...l, strike: Number(l.strike) })));
      // the value, and a delta Monitor on EACH short leg
      const shorts = d.spreads[0]!.legs.filter((l) => l.side === "short");
      expect(body.spreads[0]!.monitors).toEqual([
        stop(6), ...shorts.map((l) => ({ option_type: l.option_type, strike: Number(l.strike), threshold: 0.3 })),
      ]);
    });
  }

  it("names every leg, in strike order, each with its side and quantity (#351)", () => {
    const d = sixLegs();
    const legs = d.spreads[0]!.legs;
    const name = (n: number) => derivedName("2026-12-18", legs.slice(0, n));
    // one contract, and a two-leg spread of one each, are named exactly as #293 named them: the
    // watch rules saved under those names are still the ones a held spread finds there (#322, #501)
    expect(derivedName("2026-12-18", [legs[0]!])).toBe("20261218_P7150");
    expect(name(2)).toBe("20261218_P7150_P7100");
    expect(name(3)).toBe("20261218_+P7100_-P7150_-C7700");
    expect(name(6)).toBe("20261218_+P7050_+P7100_-P7150_-C7700_+C7750_+C7800");
    // a strike not yet typed comes last, as typed
    expect(derivedName("", [...legs.slice(0, 2), { ...legs[2]!, strike: "" }])).toBe("spread_+P7100_-P7150_-C");
  });

  it("draws the preview of every leg, however many", () => {
    const d = sixLegs();
    expect(previewOf(d, d.spreads[0]!)!.legs).toHaveLength(6);
  });
});

describe("a structure with no short leg", () => {
  /** Two long puts and a long call: nothing sold, so no short leg's delta to watch. */
  const allLong = (): AddDraft => {
    let d = sixLegs();
    const key = d.spreads[0]!.key;
    d = removeLeg(removeLeg(removeLeg(d, key, 5), key, 3), key, 2);
    d = flipSide(d, key, 0);
    return { ...d, spreads: [{ ...d.spreads[0]!, entry: "-4" }] };
  };

  it("gets no |Δ| Monitor by default, and saves without one rather than being refused", () => {
    const d = allLong();
    expect(d.spreads[0]!.legs.every((l) => l.side === "long")).toBe(true);
    expect(deltaEnabled(d.spreads[0]!)).toBe(false);
    expect(spreadsBody(d)).not.toHaveProperty("error");
    expect(bodyOf(d).spreads[0]!.monitors).toEqual([]);
    expect(saveWords(d)).toBe("Record holding + 0 rules");
  });

  it("gets one again once a leg is made short, and keeps a switch the owner set", () => {
    const d = allLong();
    const key = d.spreads[0]!.key;
    expect(deltaEnabled(flipSide(d, key, 0).spreads[0]!)).toBe(true);
    const on = { ...d, spreads: [{ ...d.spreads[0]!, deltaOn: true }] };
    expect(spreadsBody(on)).toEqual({ error: "spread 1 has no short leg to watch the delta of: switch that rule off" });
  });
});

describe("a watched spread's preview, signed by its structure", () => {
  it("draws a credit spread at the value watched for, as a credit", () => {
    const d = condor(false);
    expect(previewOf(d, { ...d.spreads[0]!, watchAt: "1.8" })!.entry).toBe(1.8);
  });

  it("draws a debit spread at the value watched for, as a debit", () => {
    const d = condor(false);
    const s = flipSide(flipSide(d, d.spreads[0]!.key, 0), d.spreads[0]!.key, 1).spreads[0]!;
    expect(previewOf(d, { ...s, watchAt: "1.8" })!.entry).toBe(-1.8);
  });
});

describe("the watch rules a held spread keeps beside its own, or attaches (#501)", () => {
  const rule = (over: Partial<Monitor>): Monitor => ({
    id: "m", code: "", strike_date: "2026-12-18", option_type: "PUT", strike: 0, field: "option_delta",
    threshold: 0.15, direction: "above", compare: "abs", legs: null, enabled: true, scope: null, positions: [],
    disabled_reason: null, triggered: false, last_value: null, last_checked_at: null, created_at: null, ...over,
  });
  const value = rule({ id: "v", code: "20261218_P7150_P7100", option_type: "CMB", field: "mid_price", threshold: 1.8,
    legs: [{ sign: -1, option_type: "PUT", strike: 7150 }, { sign: 1, option_type: "PUT", strike: 7100 }] });
  const delta = rule({ id: "d", code: contractCode("2026-12-18", "PUT", 7150), strike: 7150 });

  it("keeps the Monitors on what it makes that no holding owns, said as the issue words them", () => {
    expect(contractCode("2026-12-18", "PUT", 7150)).toBe("US.SPXW261218P7150000");
    const d = condor();
    expect(keeps(d, [value, delta])).toEqual([
      { kept: ["20261218_P7150_P7100 price ≥ 1.80", "7150 put |Δ| ≥ 0.15"], attached: [] }, { kept: [], attached: [] },
    ]);
  });

  it("attaches one set exactly as a rule the holding makes, and keeps the rest", () => {
    const d = condor();
    const body = spreadsBody(d) as { body: { spreads: { monitors: { option_type?: string; threshold: number }[] }[] } };
    const at = body.body.spreads[0]!.monitors.find((m) => m.option_type)!.threshold;
    expect(keeps(d, [value, { ...delta, threshold: at }])[0]).toEqual({
      kept: ["20261218_P7150_P7100 price ≥ 1.80"],
      attached: [`7150 put |Δ| ≥ ${at.toFixed(2)} is already set: attached to this holding`],
    });
    // muted by hand, it is switched back on; switched off by the service, it is not (#501)
    const muted = { ...delta, threshold: at, enabled: false, disabled_reason: "manual" };
    expect(keeps(d, [muted])[0]!.attached)
      .toEqual([`7150 put |Δ| ≥ ${at.toFixed(2)} is already set: attached to this holding and switched back on`]);
    expect(keeps(d, [{ ...muted, disabled_reason: "no-figure" }])[0]!.attached)
      .toEqual([`7150 put |Δ| ≥ ${at.toFixed(2)} is already set: attached to this holding`]);
    // the same threshold the other way is another rule, kept
    expect(keeps(d, [{ ...delta, threshold: at, direction: "below" }])[0]!.attached).toEqual([]);
  });

  it("say a signed stop as the price it is bought back at, not as a negative value", () => {
    const signed = { ...value, threshold: -11, direction: "below" as const, compare: "signed" as const };
    expect(keeps(condor(), [signed])[0]!.kept).toEqual(["20261218_P7150_P7100 price ≥ 11.00"]);
  });

  it("are none for a rule another holding owns, a default switched off, or a watched spread", () => {
    const d = condor();
    expect(keeps(d, [{ ...value, positions: [{ id: "p", name: "other" }] }, delta])[0]!.kept).toEqual(["7150 put |Δ| ≥ 0.15"]);
    expect(keeps({ ...d, spreads: [{ ...d.spreads[0]!, deltaOn: false }] }, [value, delta])[0]!.kept).toEqual(["20261218_P7150_P7100 price ≥ 1.80"]);
    expect(keeps(condor(false), [value, delta])).toEqual([{ kept: [], attached: [] }, { kept: [], attached: [] }]);
  });

  it("attaches nothing while a rule's figure is not typed: only its (code, field) is known", () => {
    expect(besideOf([{ code: delta.code, field: "option_delta" }], [delta])).toEqual({ kept: [delta], attached: [] });
  });
});


describe("a quantity per leg (#351)", () => {
  /** a 1×2 put ratio held: the 7150 bought, the 7100 sold twice over, for a credit */
  function ratio(held = true): AddDraft {
    let d = { ...newDraft("2026-11-11"), held, expiry: "2026-12-18" };
    const key = d.spreads[0]!.key;
    d = setLeg(d, key, 0, { side: "long", strike: "7150" });
    d = setLeg(d, key, 1, { side: "short", strike: "7100", qty: "2" });
    return { ...d, spreads: [{ ...d.spreads[0]!, entry: "0.50" }] };
  }

  it("starts every leg at one, and posts no quantity for it", () => {
    const d = condor();
    expect(d.spreads.flatMap((s) => s.legs.map((l) => l.qty))).toEqual(["1", "1", "1", "1"]);
    expect(bodyOf(d).spreads.flatMap((s) => s.legs).some((l) => "qty" in l)).toBe(false);
    const more = addLeg(d, d.spreads[0]!.key);
    expect(more.spreads[0]!.legs.at(-1)!.qty).toBe("1");
  });

  it("posts a quantity typed, which the route accepts", () => {
    const body = bodyOf(ratio());
    expect(SpreadsIn.safeParse(body).success).toBe(true);
    expect(body.spreads[0]!.legs).toEqual([
      { side: "long", option_type: "PUT", strike: 7150 }, { side: "short", option_type: "PUT", strike: 7100, qty: 2 },
    ]);
  });

  it("gives the short leg ONE |Δ| Monitor whatever its quantity: a contract's delta is the contract's", () => {
    expect(bodyOf(ratio()).spreads[0]!.monitors).toEqual([stop(1), { option_type: "PUT", strike: 7100, threshold: 0.3 }]);
  });

  it.each([["0"], ["11"], ["1.5"], [""], ["two"]])("refuses a quantity of %j before posting", (qty) => {
    const d = ratio();
    const bad = setLeg(d, d.spreads[0]!.key, 1, { qty });
    expect(spreadsBody(bad)).toEqual({ error: "spread 1, leg 2: the quantity is a whole number from 1 to 10" });
  });

  it("signs a watched ratio's preview by the quantities: two sold against one bought can cost, so a credit", () => {
    // long P7150 / short 2×P7100: as a 1×1 it could only pay, a debit; sold twice over it can cost
    // without limit below 7050, and is taken as the credit it is entered for
    const d = ratio(false);
    expect(previewOf(d, { ...d.spreads[0]!, watchAt: "1.00" })!.entry).toBe(1);
  });

  it("draws the preview with the quantities", () => {
    expect(previewOf(ratio(), ratio().spreads[0]!)!.legs).toEqual([
      { side: "long", option_type: "PUT", strike: 7150 }, { side: "short", option_type: "PUT", strike: 7100, qty: 2 },
    ]);
  });

  it("names a quantity in the spread's name, so a 1×2 and a 1×1 on the same strikes are two rules", () => {
    const d = ratio();
    expect(derivedName(d.expiry, d.spreads[0]!.legs)).toBe("20261218_-2P7100_+P7150");
    // the 1×1 on those strikes keeps #293's name, in the order typed
    const one = d.spreads[0]!.legs.map((l) => ({ ...l, qty: "1" }));
    expect(derivedName(d.expiry, one)).toBe("20261218_P7150_P7100");
    expect(derivedName("2026-12-18", fly(7350))).toBe("20261218_+C7300_-2C7350_+C7400");
    expect(derivedName("2026-12-18", fly(7350).map((l) => ({ ...l, qty: "1" })))).toBe("20261218_+C7300_-C7350_+C7400");
  });

  /** a call butterfly on 7300 and 7400, its middle at `middle`, sold twice over */
  const fly = (middle: number) => [
    { side: "long" as const, option_type: "CALL" as const, strike: "7300", qty: "1" },
    { side: "short" as const, option_type: "CALL" as const, strike: String(middle), qty: "2" },
    { side: "long" as const, option_type: "CALL" as const, strike: "7400", qty: "1" },
  ];

  it("never names two structures alike: every strike, side, type and quantity is in the name", () => {
    const structures = [
      fly(7350), fly(7325),
      fly(7350).map((l) => ({ ...l, qty: "1" })),
      fly(7350).map((l) => ({ ...l, side: l.side === "long" ? "short" as const : "long" as const })),
      fly(7350).map((l) => ({ ...l, option_type: "PUT" as const })),
      fly(7350).map((l, i) => (i === 1 ? { ...l, qty: "3" } : l)),
      fly(7350).slice(0, 2),
      [{ ...fly(7350)[0]!, option_type: "PUT" as const }, ...fly(7350).slice(1)],
    ];
    const names = structures.map((legs) => derivedName("2026-12-18", legs));
    expect(new Set(names).size).toBe(structures.length);
  });

  it("never derives a new-format name equal to an old-format one: the new always carries a sign", () => {
    // every two-leg 1×1 over a spread of strikes, types and sides is old-format; every other
    // structure — three legs, or a quantity — is new-format. An old name has no + or −; a new one
    // has one per leg, so the two sets cannot meet
    const strikes = ["7100", "7150", "7200"];
    const legsOf = (qty: string) => strikes.flatMap((strike) => (["CALL", "PUT"] as const).flatMap((option_type) =>
      (["short", "long"] as const).map((side) => ({ side, option_type, strike, qty }))));
    const ones = legsOf("1");
    const pairs = ones.flatMap((a) => ones.filter((b) => b !== a).map((b) => [a, b]));
    const old = new Set(pairs.map((p) => derivedName("2026-12-18", p)));
    const fresh = new Set([
      ...pairs.map(([a, b]) => derivedName("2026-12-18", [a!, { ...b!, qty: "2" }])),
      ...pairs.flatMap(([a, b]) => ones.filter((c) => c !== a && c !== b).map((c) => derivedName("2026-12-18", [a!, b!, c]))),
    ]);
    expect([...old].every((n) => !/[+-]/.test(n))).toBe(true);
    expect([...fresh].every((n) => n.split("_").slice(1).every((w) => /^[+-]/.test(w)))).toBe(true);
    expect([...old].filter((n) => fresh.has(n))).toEqual([]);
  });

  it("names a structure the same whatever order its legs were typed in", () => {
    const legs = fly(7350);
    const orders = [[0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0]];
    expect(new Set(orders.map((o) => derivedName("2026-12-18", o.map((i) => legs[i]!)))).size).toBe(1);
    // a put and a call on one strike, either way round (a quantity, so the new format: a two-leg
    // 1×1 keeps #293's name, in the order typed)
    const both = [{ ...legs[0]!, option_type: "PUT" as const }, { ...legs[0]!, qty: "2" }];
    expect(derivedName("2026-12-18", both)).toBe(derivedName("2026-12-18", [...both].reverse()));
  });

  it("names a strike and a quantity by the numbers they are, not as typed", () => {
    const typed = [{ ...fly(7350)[0]!, strike: "07300" }, { ...fly(7350)[1]!, qty: "02" }, { ...fly(7350)[2]!, strike: "7400.0" }];
    expect(derivedName("2026-12-18", typed)).toBe(derivedName("2026-12-18", fly(7350)));
  });
});

describe("the direction of a spread's two rules (#405)", () => {
  /** The put spread of `condor`, alone, watched or held. */
  const one = (held: boolean, change: Partial<SpreadDraft> = {}): AddDraft => {
    const d = condor(held);
    const s = { ...d.spreads[0]!, valueAt: "1.80", watchAt: "1.80", deltaAt: "0.15", ...change };
    return { ...d, spreads: [s] };
  };

  it("starts both at or above, as #293 set them", () => {
    const d = newDraft("2026-11-11");
    const s = d.spreads[0]!;
    expect([valueDirectionShown(d.held, s), s.deltaDirection]).toEqual(["above", "above"]);
    expect(valueDirectionShown(false, s)).toBe("above");
    expect(bodyOf(one(false)).spreads[0]!.monitors).toEqual([
      { threshold: 1.8 }, { option_type: "PUT", strike: 7150, threshold: 0.15 },
    ]);
  });

  it("posts a watched spread's price ≤ and |Δ| ≤ as below", () => {
    const body = bodyOf(one(false, { watchDirection: "below", deltaDirection: "below" }));
    expect(SpreadsIn.safeParse(body).success).toBe(true);
    expect(body.spreads[0]!.monitors).toEqual([
      { threshold: 1.8, direction: "below" },
      { option_type: "PUT", strike: 7150, threshold: 0.15, direction: "below" },
    ]);
  });

  it("gives EVERY short leg's |Δ| the direction chosen", () => {
    let d = addSpread({ ...newDraft("2026-11-11"), held: false, expiry: "2026-12-18" }, "condor");
    d = { ...d, spreads: [d.spreads[1]!] };
    const k = d.spreads[0]!.key;
    ["7150", "7100", "7700", "7750"].forEach((x, i) => { d = setLeg(d, k, i, { strike: x }); });
    d = setSpread(d, k, { valueOn: false, deltaAt: "0.2", deltaDirection: "below" });
    expect(bodyOf(d).spreads[0]!.monitors).toEqual([
      { option_type: "PUT", strike: 7150, threshold: 0.2, direction: "below" },
      { option_type: "CALL", strike: 7700, threshold: 0.2, direction: "below" },
    ]);
  });

  it("keeps a held credit's stop the cost to close at or above, whatever its value's choice says", () => {
    const d = one(true, { valueAt: null, valueDirection: "below", deltaDirection: "below" });
    expect(isCreditStop(d.held, d.spreads[0]!)).toBe(true);
    expect(valueChoosable(d.held, d.spreads[0]!)).toBe(false);
    expect(bodyOf(d).spreads[0]!.monitors).toEqual([
      stop(3), { option_type: "PUT", strike: 7150, threshold: 0.15, direction: "below" },
    ]);
  });

  it("starts a held debit's value at or below — its stop is a fall in value — and posts it below", () => {
    const d = one(true, { entry: "-1.50", valueOn: true });
    expect(valueChoosable(d.held, d.spreads[0]!)).toBe(true);
    expect(valueDirectionShown(d.held, d.spreads[0]!)).toBe("below");
    expect(bodyOf(d).spreads[0]!.monitors[0]).toEqual({ threshold: 1.8, direction: "below" });
  });

  it("keeps a held debit's ≥ when it is pressed, and starts the |Δ| at or above still", () => {
    const d = one(true, { entry: "-1.50", valueOn: true, valueDirection: "above" });
    expect(valueDirectionShown(d.held, d.spreads[0]!)).toBe("above");
    expect(bodyOf(d).spreads[0]!.monitors).toEqual([
      { threshold: 1.8 }, { option_type: "PUT", strike: 7150, threshold: 0.15 },
    ]);
  });

  it("shows a held spread's |Δ| nobody typed as 0.30 at or above alone: blank at or below, refused, and back again (2026-12-24)", () => {
    const above = one(true, { valueAt: null, deltaAt: null });
    const below = one(true, { valueAt: null, deltaAt: null, deltaDirection: "below" });
    const shown = (d: AddDraft) => deltaShown(d.held, d.spreads[0]!);
    expect([shown(above), shown(below)]).toEqual(["0.30", ""]);
    expect(deltaEnabled(below.spreads[0]!)).toBe(true);
    expect(spreadsBody(below)).toEqual({ error: "spread 1: type the delta its rule watches for" });
    expect(shown(setSpread(below, below.spreads[0]!.key, { deltaDirection: "above" }))).toBe("0.30");
  });

  it("keeps a |Δ| that was typed whichever way it is turned, 0.30 itself too", () => {
    for (const deltaDirection of ["above", "below"] as const) {
      const d = one(true, { deltaAt: "0.30", deltaDirection });
      expect(deltaShown(d.held, d.spreads[0]!)).toBe("0.30");
      expect(bodyOf(d).spreads[0]!.monitors[1]).toMatchObject({ strike: 7150, threshold: 0.3 });
    }
  });

  it("offers a watched spread's value the choice, and its delta's in every case", () => {
    expect(valueChoosable(false, one(false).spreads[0]!)).toBe(true);
  });
});

describe("what a held save keeps, attaches and takes over, as the service does it (#408, #501)", () => {
  type Sent = {
    strike_date: string;
    spreads: { name: string; held: boolean; legs: { side: string; option_type: "PUT" | "CALL"; strike: number; qty?: number }[];
      monitors: { option_type?: "PUT" | "CALL"; strike?: number; field?: string; threshold: number; direction?: string;
        compare?: string }[] }[];
  };
  const names = scenarioNames("post-spreads-").filter((n) => scenario(n).expect.response?.status === 201);

  it("is held to every door scenario that saved", () => {
    expect(names.length).toBeGreaterThan(10);
  });

  for (const name of names) {
    it(`agrees with the backend on ${name}`, () => {
      const s = scenario(name);
      const book = bookOf(s);
      const sent = s.request.body as Sent;
      const keysOf = (sp: Sent["spreads"][number]) => sp.monitors.map((m) => {
        const leg = m.option_type !== undefined ? { option_type: m.option_type, strike: m.strike! }
          : sp.legs.length === 1 ? sp.legs[0]! : null;
        return {
          code: leg ? codeOf(sent.strike_date, leg.option_type, leg.strike) : sp.name,
          field: m.field ?? (leg ? "option_delta" : "mid_price"),
          direction: m.direction ?? "above", compare: m.compare ?? "abs", threshold: m.threshold,
        };
      });
      const rows = s.expect.rows;
      // nothing is ever deleted (#501)
      expect(rows.monitors?.removed ?? []).toEqual([]);
      const keys = sent.spreads.filter((sp) => sp.held).flatMap(keysOf);
      const out = takesOver(sent.strike_date, sent.spreads.map((sp) => (sp.held ? sp.legs : null)), keys, book.monitors,
        book.holdings)!;
      const made = new Set((rows.monitors?.added ?? []).map((m) => m.id as string));
      const linked = new Set((rows.monitor_positions?.added ?? []).map((l) => l.monitor_id as string));
      const scopes = new Map((rows.monitors?.changed ?? []).map((c) => [c.key.id as string, c.to.scope]));
      sent.spreads.forEach((sp, i) => {
        const beside = sp.held ? besideOf(keysOf(sp), book.monitors) : { kept: [], attached: [] };
        // the kept stay unlinked; the attached are linked to the holding, as it is, never copied
        for (const m of beside.kept) expect(linked.has(m.id), m.id).toBe(false);
        const position = (rows.positions?.added ?? []).find((p) => p.name === sp.name);
        const expected = position === undefined ? [] : (rows.monitor_positions?.added ?? [])
          .filter((l) => l.position_id === position.id && !made.has(l.monitor_id as string)).map((l) => l.monitor_id as string);
        expect([...beside.attached.map((m) => m.id), ...out[i]!.map((t) => t.monitor.id)].sort(), `spread ${i + 1}`)
          .toEqual(expected.sort());
        for (const t of out[i]!) expect(t.scope, t.monitor.id).toBe(scopes.get(t.monitor.id));
      });
    });
  }

  it("takes nothing a contract held twice names: the service calls that ambiguous, a roll day", () => {
    const book = bookOf(scenario("post-spreads-records-one-contract-held-and-a-watched-spread-holding-it-is-linked-to-it"));
    const other = { id: "h-other", strike_date: "2026-12-18",
      legs: [{ option_type: "CALL", strike: 7300 }, { option_type: "CALL", strike: 7400 }] };
    const news = [[{ option_type: "CALL", strike: 7300 }]];
    const planned = book.monitors.filter((m) => m.id === "mon-c7300");
    expect(takesOver("2026-12-18", news, planned, book.monitors, book.holdings)![0]!.map((t) => t.monitor.id)).toEqual(["mon-cs"]);
    expect(takesOver("2026-12-18", news, planned, book.monitors, [...book.holdings, other])).toEqual([[]]);
  });

  it("takes nothing it cannot say while the holdings are not read", () => {
    expect(takesOver("2026-12-18", [[{ option_type: "PUT", strike: 7150 }]], [], [], null)).toBeNull();
  });
});
