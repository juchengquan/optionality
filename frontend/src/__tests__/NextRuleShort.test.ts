/** A rule in its short form (#388): what the page draws, with the full sentence as its title and
 *  accessible name.
 *
 *  The words are the domain's — `typescript/src/domain/alarm.ts`, which writes the same rule into
 *  every Telegram message — and the page cannot import them (the frontend reaches only the backend,
 *  ADR 0021). So this holds the page's copy to the domain's GOLDEN CASES, case for case: a rewording
 *  on either side fails here until the other follows, as a domain change fails the Python port.
 *
 *  ONE word differs (the owner, 2026-12-24): the page says a rule on a price as `price ≥ 6.00`, where
 *  Telegram still says `|value| ≥ 6.00`, or `close ≥ 4.11` of a held credit's stop. Everything else is
 *  the domain's, so the cases are read through `onPage`.
 *
 *  And a number no reply can carry reaches the page as null (#574): the cases' NaN and infinities are
 *  read so, and the page's dash for an empty threshold is held to the domain's for one that is none.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entry } from "../shared/api";
import {
  cardShortSentence, fieldWords, sentence, shortDistance, shortFigure, shortRule, shortSentence, storedRuleWords,
  type CardFigure, type RuleShape,
} from "../needs";

afterEach(() => { vi.useRealTimers(); });

const GOLDEN = [".", ".."].map((d) => resolve(process.cwd(), d, "testdata/golden/alarm.json"))
  .find((f) => existsSync(f))!;
/** `{"$num": "NaN"}`, the cases' way of writing a number JSON has none for, as a reply carries it: null
 *  for one that is not finite, and 0 for a minus zero. */
const asServed = (_: string, v: unknown) =>
  (typeof v === "object" && v !== null && "$num" in v ? (v.$num === "-0" ? 0 : null) : v);
const cases = (JSON.parse(readFileSync(GOLDEN, "utf8"), asServed) as { cases: { fn: string; name: string; args: unknown[]; expect: unknown }[] }).cases;

/** A golden case's rule as the page says it: a price's size, and a contract's price, are `price`. */
const onPage = (expect: unknown, r: RuleShape) => String(expect).replace(/^(\|value\||close)(?= )/, "price")
  .replace(/^value(?= )/, r.combo ? "value" : "price");

describe("the page's short form is the domain's, case for case, but for the word price", () => {
  const ours: Record<string, (...args: never[]) => string> = {
    ruleShort: shortRule, figureShort: shortFigure, distanceShort: shortDistance,
  };
  for (const fn of Object.keys(ours)) {
    it(`has the domain's cases for ${fn}`, () => {
      expect(cases.filter((c) => c.fn === fn).length).toBeGreaterThan(5);
    });
  }
  /** A figure that is none is never handed to `shortFigure`: its line says there is no figure instead. */
  const noFigure = (c: { fn: string; args: unknown[] }) => c.fn === "figureShort" && c.args[1] === null;
  it("leaves out the domain's cases of a figure that is none, and only those", () => {
    expect(cases.filter(noFigure).map((c) => c.expect)).toEqual(["—", "—"]);
  });
  for (const c of cases.filter((x) => x.fn in ours && !noFigure(x))) {
    it(`${c.fn}: ${c.name}`, () => {
      expect((ours[c.fn] as (...args: unknown[]) => string)(...c.args)).toBe(onPage(c.expect, c.args[0] as RuleShape));
    });
  }
});

/** One vocabulary (#404): the full sentence — the picture, the copied text, every hover title and
 *  accessible name — words a rule with the short form's words, so it is held to the same golden
 *  cases. */
describe("the full sentence words a rule as the short form does (#404)", () => {
  const shorts = cases.filter((c) => c.fn === "ruleShort");
  const fields = ["mid_price", "option_delta", "option_gamma", "option_theta", "option_vega", "option_implied_volatility"];

  it("has the domain's cases for a price and a delta, on a spread and on a contract", () => {
    const has = (field: string, combo: boolean) =>
      shorts.some((c) => (c.args[0] as RuleShape).field === field && (c.args[0] as RuleShape).combo === combo);
    for (const field of ["mid_price", "option_delta"]) for (const combo of [true, false]) expect(has(field, combo)).toBe(true);
  });

  for (const c of shorts) {
    it(`${c.name}`, () => {
      const r = c.args[0] as RuleShape;
      const words = storedRuleWords(r.field, r.combo, r.compare, r.direction, r.threshold);
      expect(words).toBe(onPage(c.expect, r));
    });
  }

  it("names each field as the domain's short form does, a figure as value and the Greeks as letters", () => {
    expect(fields.map((f) => [fieldWords(f), fieldWords(f, true)]))
      .toEqual([["value", "value"], ["Δ", "Δ"], ["Γ", "Γ"], ["Θ", "Θ"], ["ν", "ν"], ["IV", "IV"]]);
  });

  it("writes the issue's sentences, with a real minus and the short form's places", () => {
    expect(sentence(entry({ threshold: 5.51, watched: null, distance: null }))).toBe("price ≥ 5.51 — no figure");
    expect(sentence(entry({ ...delta, watched: -0.087, distance: 0.113 }))).toBe("|Δ| ≥ 0.20 — now \u22120.087, 0.113 away");
    expect(sentence(entry({ legs: undefined, threshold: 30, watched: 26.41, distance: 3.59 })))
      .toBe("price ≥ 30.00 — now 26.41, 3.59 away");
    expect(sentence(entry({ ...delta, compare: "signed", direction: "below", threshold: -0.1, watched: -0.05, distance: 0.05 })))
      .toBe("Δ ≤ \u22120.10 — now \u22120.050, 0.050 away");
  });

  it("says a held credit's stop as the price it is bought back at, and never as a negative value", () => {
    const stop = { threshold: -9.44, direction: "below", compare: "signed" };
    expect(sentence(entry({ ...stop, watched: -3.05, distance: 6.39 }))).toBe("price ≥ 9.44 — now 3.05, 6.39 away");
    expect(storedRuleWords("mid_price", true, "signed", "below", -4.5)).toBe("price ≥ 4.50");
  });

  it("writes no ASCII minus anywhere in a sentence", () => {
    const e = entry({ ...delta, compare: "signed", direction: "below", threshold: -0.1, watched: -0.25, distance: -0.15 });
    expect(sentence(e)).not.toMatch(/-/);
  });
});

function entry(over: Record<string, unknown>): Entry {
  return {
    held: false, id: "e1", code: "1218_7150P", strike_date: "2026-12-18", option_type: "CMB",
    field: "mid_price", threshold: 4.51, direction: "above", compare: "abs", triggered: false,
    quote: null, legs: [], combo_value: 2.1, dte: 38, scope: null, positions: [],
    cost_to_close: null, entry: null, pnl: null, fill: 47, schedule: null,
    watched: 2.1, distance: 2.41, in_combos: [],
    ...over,
  } as unknown as Entry;
}
const delta = { legs: undefined, field: "option_delta", threshold: 0.2 };

describe("a rule's short line", () => {
  it("is the rule, the figure and the distance, as the owner's examples write them", () => {
    expect(shortSentence(entry({}))).toBe("price ≥ 4.51   2.10  ↑2.41");
    expect(shortSentence(entry({ ...delta, watched: -0.087, distance: 0.113 }))).toBe("|Δ| ≥ 0.20   −0.087  ↑0.113");
    expect(shortSentence(entry({ ...delta, watched: -0.25, distance: -0.05 }))).toBe("|Δ| ≥ 0.20   −0.250  ▲ past 0.050");
  });

  it("points a below rule's arrow down, and marks it past with the down marker", () => {
    expect(shortSentence(entry({ ...delta, direction: "below", watched: 0.3, distance: 0.1 }))).toBe("|Δ| ≤ 0.20   0.300  ↓0.100");
    expect(shortSentence(entry({ ...delta, direction: "below", watched: 0.15, distance: -0.05 }))).toBe("|Δ| ≤ 0.20   0.150  ▼ past 0.050");
  });

  it("says at it compactly", () => {
    expect(shortSentence(entry({ watched: 4.51, distance: 0 }))).toBe("price ≥ 4.51   4.51  ▲ at");
  });

  it("bars a magnitude and not a signed figure", () => {
    expect(shortSentence(entry({ ...delta, compare: "signed", watched: 0.1, distance: 0.1 }))).toBe("Δ ≥ 0.20   0.100  ↑0.100");
  });

  it("says a held credit's signed stop as a price, and its figure as the cost", () => {
    expect(shortSentence(entry({ threshold: -9.44, direction: "below", compare: "signed", watched: -3.05, distance: 6.39 })))
      .toBe("price ≥ 9.44   3.05  ↑6.39");
  });

  it("draws a dash for no figure, and the last reading in the session with its New York weekday", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T17:00:00Z")); // Sunday 12:00 New York
    expect(shortSentence(entry({ watched: null, distance: null }))).toBe("price ≥ 4.51   —");
    // 05:14:59 Singapore on Saturday is 16:14 New York on Friday
    expect(shortSentence(entry({ threshold: 5.51, watched: null, distance: null,
      last_reading: { value: 3.05, at: "2026-11-14 05:14:59+08:00" } }))).toBe("price ≥ 5.51   —  last 3.05 Fri 16:14 ET");
  });

  it("dates a last reading older than six days, where a weekday would name the wrong week (#400)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T17:00:00Z"));
    // Friday Fri 20261106 16:14 New York, nine days before
    expect(shortSentence(entry({ threshold: 5.51, watched: null, distance: null,
      last_reading: { value: 3.05, at: "2026-11-07 05:14:59+08:00" } }))).toBe("price ≥ 5.51   —  last 3.05 Fri 20261106 16:14 ET");
  });

  it("is always narrower than the sentence it stands for", () => {
    for (const e of [entry({}), entry({ ...delta, watched: -0.25, distance: -0.05 }), entry({ watched: null, distance: null })]) {
      expect(shortSentence(e).length).toBeLessThan(sentence(e).length);
    }
  });

  it("writes a draft's typed threshold as typed", () => {
    const r: Omit<RuleShape, "threshold"> = { field: "option_delta", combo: false, compare: "abs", direction: "above" };
    expect(shortRule({ ...r, threshold: "0.2" })).toBe("|Δ| ≥ 0.2");
    expect(shortRule({ ...r, threshold: "…" })).toBe("|Δ| ≥ …");
  });
});

describe("a card's rule line leaves out the figure the card already draws (2026-12-23)", () => {
  const held: CardFigure[] = [{ field: "mid_price", text: "0.75" }];
  const delta: CardFigure[] = [{ field: "option_delta", text: "−0.170" }];

  it("drops the rule's own current figure when it equals the card's, keeping three spaces and the distance", () => {
    const e = entry({ threshold: -4.11, direction: "below", compare: "signed", watched: -0.75, distance: 3.36 });
    expect(shortSentence(e)).toBe("price ≥ 4.11   0.75  ↑3.36");
    const short = cardShortSentence(e, held);
    expect(short).toBe("price ≥ 4.11   ↑3.36");
    expect(short).toMatch(/^price ≥ 4\.11 {3}↑3\.36$/);
    // the full sentence is not changed: it stays the line's title and a reader's words
    expect(sentence(e)).toBe("price ≥ 4.11 — now 0.75, 3.36 away");
  });

  it("keeps the figure when it is not the card's, or the rule watches another field", () => {
    const other = entry({ threshold: -4.11, direction: "below", compare: "signed", watched: -0.80, distance: 3.31 });
    expect(cardShortSentence(other, held)).toBe("price ≥ 4.11   0.80  ↑3.31");
    expect(cardShortSentence(entry({ ...deltaShape, watched: -0.17, distance: 0.03 }), held))
      .toBe("|Δ| ≥ 0.20   −0.170  ↑0.030");
    // the same digits on another field are not this rule's figure
    expect(cardShortSentence(entry({ ...deltaShape, watched: -0.17, distance: 0.03 }), [{ field: "mid_price", text: "−0.170" }]))
      .toBe("|Δ| ≥ 0.20   −0.170  ↑0.030");
    expect(cardShortSentence(entry({ ...deltaShape, watched: -0.17, distance: 0.03 }), delta))
      .toBe("|Δ| ≥ 0.20   ↑0.030");
  });

  it("says the rule alone with no distance to keep, and is shortSentence with no figure or out of session", () => {
    const noDistance = entry({ threshold: -4.11, direction: "below", compare: "signed", watched: -0.75, distance: null });
    expect(cardShortSentence(noDistance, held)).toBe("price ≥ 4.11");
    const out = entry({ watched: null, distance: null });
    expect(cardShortSentence(out, held)).toBe(shortSentence(out));
    const blind = entry({ watched: null, distance: null, last_reading: { value: 3.05, at: "2026-11-14 05:14:59+08:00" } });
    expect(cardShortSentence(blind, held)).toBe(shortSentence(blind));
    // a card with no figure of the rule's field keeps it
    expect(cardShortSentence(entry({ watched: 2.1, distance: 2.41 }), [])).toBe("price ≥ 4.51   2.10  ↑2.41");
  });
});

const deltaShape = { legs: undefined, field: "option_delta", threshold: 0.2 };

/** One word for what a held stop and an entry signal both watch (the owner, 2026-12-24): the price of
 *  the spread or the contract, without the sign a sold spread's value carries. */
describe("a rule on a price says price, held or not, on a spread and a contract", () => {
  const stop = { threshold: -4.11, direction: "below", compare: "signed", watched: -0.5, distance: 3.61 };
  const signal = { threshold: 6, watched: -6.25, distance: -0.25 };

  it("draws the owner's two cards", () => {
    expect(cardShortSentence(entry(stop), [{ field: "mid_price", text: "0.50" }])).toBe("price ≥ 4.11   ↑3.61");
    expect(cardShortSentence(entry(signal), [{ field: "mid_price", text: "−6.25" }])).toBe("price ≥ 6.00   ▲ past 0.25");
  });

  it("writes the figure beside it without the sign too, in the line and in the sentence", () => {
    expect(shortSentence(entry(signal))).toBe("price ≥ 6.00   6.25  ▲ past 0.25");
    expect(sentence(entry(signal))).toBe("price ≥ 6.00 — now 6.25, past it by 0.25");
    expect(shortSentence(entry({ ...signal, watched: null, distance: null, last_reading: { value: -6.25, at: null } })))
      .toBe("price ≥ 6.00   —  last 6.25");
  });

  it("says a contract's the same, by its size or signed", () => {
    for (const compare of ["abs", "signed"]) {
      expect(shortSentence(entry({ legs: undefined, compare, threshold: 30, watched: 26.41, distance: 3.59 })))
        .toBe("price ≥ 30.00   26.41  ↑3.59");
    }
  });

  it("keeps value where the sign counts, so it is never read as the other rule", () => {
    const signed = entry({ compare: "signed", threshold: 6, watched: -6.25, distance: 12.25 });
    expect(shortSentence(signed)).toBe("value ≥ 6.00   −6.25  ↑12.25");
    expect(sentence(signed)).toBe("value ≥ 6.00 — now −6.25, 12.25 away");
  });

  it("leaves a Greek's size in bars, and its figure signed", () => {
    expect(shortSentence(entry({ ...deltaShape, watched: -0.087, distance: 0.113 }))).toBe("|Δ| ≥ 0.20   −0.087  ↑0.113");
  });
});
