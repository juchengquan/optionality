/** One contract as a spread of one leg (the owner, 2026-12-24): its rules are the spread form's two
 *  lines, a price and a |Δ|, and any more the owner adds with "+ rule". Held here is every Monitor a
 *  save posts, line by line: what a new draft starts with, what a holding's defaults are for each side,
 *  that a rule the form could make before is posted exactly as it was, that two alike are refused, and
 *  that what is kept, attached and taken over is read for every rule being sent. */
import { describe, expect, it } from "vitest";

import { SpreadsIn } from "backend/schemas";
import {
  addRule, CONTRACT_FIELDS, contractBody, contractFromWatch, contractKeeps, contractSaveWords, contractTakesOver, deltaOn, deltaShown,
  flipContract, newContract, priceDirection, priceDirectionChange, priceOn, priceShown, refusalSpot, removeRule, setRule, type ContractDraft,
} from "../contract";
import type { Monitor } from "../shared/api";

const TODAY = "2026-11-11";
const CODE = "US.SPXW261218P7150000";

/** A put at 7150 on the 18 December expiry, as the form starts it. */
const put = (over: Partial<ContractDraft> = {}): ContractDraft =>
  ({ ...newContract(TODAY), expiry: "2026-12-18", strike: "7150", ...over });
const held = (over: Partial<ContractDraft> = {}) => put({ held: true, ...over });
/** `d` with these "+ rule" lines besides. */
const plus = (d: ContractDraft, ...rules: Partial<ContractDraft["rules"][number]>[]) =>
  rules.reduce<ContractDraft>((at, r) => { const next = addRule(at); return setRule(next, next.rules.at(-1)!.key, r); }, d);

const monitorsOf = (d: ContractDraft) => {
  const out = contractBody(d, TODAY);
  if ("error" in out) throw new Error(`${out.at}: ${out.error}`);
  expect(SpreadsIn.safeParse(out.body).success).toBe(true);
  return out.body.spreads[0]!.monitors;
};
const refusal = (d: ContractDraft) => contractBody(d, TODAY) as { error: string; at: string };
const rule = (field: string, direction: string, threshold: number, compare = "abs") =>
  ({ option_type: "PUT", strike: 7150, field, threshold, direction, compare });

describe("a short contract's stop", () => {
  it("is its price AT OR ABOVE twice the Entry, by size: a contract's price is never negative, as a spread's signed value is", () => {
    expect(monitorsOf(held({ entry: "2.40", deltaOn: false }))).toEqual([rule("mid_price", "above", 4.8)]);
  });

  it("is the same with a figure typed over the default, and never signed whichever way it points", () => {
    expect(monitorsOf(held({ entry: "2.40", deltaOn: false, valueAt: "6" }))).toEqual([rule("mid_price", "above", 6)]);
    const cheap = { ...held({ entry: "2.40", deltaOn: false }), ...priceDirectionChange(held(), "below"), valueAt: "0.50" };
    expect(monitorsOf(cheap)).toEqual([rule("mid_price", "below", 0.5)]);
  });
});

describe("what each new contract starts with", () => {
  it("watched: both lines on and blank, at or above, each asked for by its own line", () => {
    const d = put();
    expect([d.held, priceOn(d), priceShown(d), priceDirection(d), deltaOn(d), d.deltaDirection]).toEqual([false, true, "", "above", true, "above"]);
    expect(refusal(d)).toEqual({ error: "type the price its rule watches for", at: "rule:price" });
    expect(refusal({ ...d, watchAt: "1.80" })).toEqual({ error: "type the delta its rule watches for", at: "rule:delta" });
    expect(monitorsOf({ ...d, watchAt: "1.80", deltaAt: "0.15" })).toEqual([
      rule("mid_price", "above", 1.8), rule("option_delta", "above", 0.15),
    ]);
  });

  it("held short: a stop at twice the Entry and its |Δ| at 0.30", () => {
    expect(monitorsOf(held({ entry: "2.40" }))).toEqual([rule("mid_price", "above", 4.8), rule("option_delta", "above", 0.3)]);
    expect(refusal(held())).toEqual({ error: "type the Entry, or the price its rule watches for", at: "rule:price" });
  });

  it("held long: no rule until one is switched on, its price then at or below and blank", () => {
    const d = held({ side: "long", entry: "5.20" });
    expect([priceOn(d), deltaOn(d)]).toEqual([false, false]);
    expect(monitorsOf(d)).toEqual([]);
    const on = { ...d, valueOn: true };
    expect([priceDirection(on), priceShown(on)]).toEqual(["below", ""]);
    expect(refusal(on)).toEqual({ error: "type the price its rule watches for", at: "rule:price" });
    expect(monitorsOf({ ...on, valueAt: "2.60" })).toEqual([rule("mid_price", "below", 2.6)]);
    // 0.30 is a sold contract's risk, so a bought one's is typed
    expect(refusal({ ...d, deltaOn: true })).toEqual({ error: "type the delta its rule watches for", at: "rule:delta" });
  });

  it("offers no stop of twice the Entry on a price turned to at or below, which would ring at once", () => {
    const d = { ...held({ entry: "2.40" }), ...priceDirectionChange(held(), "below") };
    expect(priceShown(d)).toBe("");
    expect(priceShown({ ...d, ...priceDirectionChange(d, "above") })).toBe("4.80");
  });

  it("keeps a watched figure and a held one apart, as the spread form does, and a rule typed stays on", () => {
    const watched = put({ watchAt: "1.80", deltaAt: "0.15" });
    expect(priceShown({ ...watched, held: true, entry: "2.40" })).toBe("4.80");
    expect(priceShown({ ...watched, held: true, entry: "2.40", valueAt: "5", valueDirection: "above" })).toBe("5");
    // held as a long, a rule the owner had typed is asked for, not dropped without a word
    const long = { ...watched, held: true, side: "long" as const };
    expect([priceOn(long), priceShown(long), deltaOn(long)]).toEqual([true, "", true]);
    expect(priceShown({ ...long, held: false })).toBe("1.80");
  });
});

describe("a held contract switched between sold and bought (the owner, 2026-12-24)", () => {
  const flipped = (d: ContractDraft): ContractDraft => ({ ...d, ...flipContract(d) });
  const line = (d: ContractDraft) => [d.side, priceOn(d), priceDirection(d), priceShown(d)];

  it("sold to bought, clears the price typed and its ≥, and leaves the rule on, at or below and blank", () => {
    const d = flipped(held({ entry: "2.40", valueAt: "3.50", valueDirection: "above" }));
    expect(line(d)).toEqual(["long", true, "below", ""]);
    expect(refusal(d)).toEqual({ error: "type the price its rule watches for", at: "rule:price" });
  });

  it("bought to sold, clears the price typed and its ≤, and shows twice the Entry at or above", () => {
    const d = flipped(held({ side: "long", entry: "5.20", valueOn: true, valueAt: "2.60", valueDirection: "below" }));
    expect(line(d)).toEqual(["short", true, "above", "10.40"]);
    expect(monitorsOf({ ...d, deltaOn: false })).toEqual([rule("mid_price", "above", 10.4)]);
  });

  it("clears a direction pressed with no figure typed, and starts as the new side does", () => {
    expect(line(flipped(held({ entry: "2.40", valueDirection: "below" })))).toEqual(["long", false, "below", ""]);
    expect(line(flipped(held({ side: "long", entry: "2.40", valueDirection: "below" })))).toEqual(["short", true, "above", "4.80"]);
  });

  it("leaves a price rule switched off by hand off, its figure gone", () => {
    const d = flipped(held({ entry: "2.40", valueOn: false, valueAt: "3.50" }));
    expect(line(d)).toEqual(["long", false, "below", ""]);
    expect(line(flipped(d))).toEqual(["short", false, "above", "4.80"]);
  });

  it("leaves everything else as it was: the Entry, the contracts, the strike, the |Δ|, the other rules and what was typed while watching", () => {
    const d = plus(held({
      entry: "2.40", contracts: "3", name: "mine", valueAt: "3.50", valueDirection: "below", watchAt: "1.80", watchDirection: "below",
      deltaAt: "0.15", deltaDirection: "below",
    }), { field: "mid_price", direction: "below", threshold: "0.60" });
    expect(flipped(d)).toEqual({ ...d, side: "long", valueAt: null, valueDirection: null, valueOn: true });
  });
});

describe("the |Δ| nobody typed", () => {
  it("is 0.30 on a sold contract at or above alone: blank at or below, asked for at Save, and back again", () => {
    const d = held({ entry: "2.40" });
    const below = { ...d, deltaDirection: "below" as const };
    expect([deltaShown(d), deltaShown(below), deltaShown({ ...below, deltaDirection: "above" })]).toEqual(["0.30", "", "0.30"]);
    expect(deltaOn(below)).toBe(true);
    expect(refusal(below)).toEqual({ error: "type the delta its rule watches for", at: "rule:delta" });
  });

  it("is not a typed one, which stays whichever way it is turned", () => {
    for (const deltaDirection of ["above", "below"] as const) {
      const d = held({ valueOn: false, deltaAt: "0.30", deltaDirection });
      expect(monitorsOf(d)).toEqual([rule("option_delta", deltaDirection, 0.3)]);
    }
  });
});

describe("a contract with no rule on", () => {
  const off = { valueOn: false, deltaOn: false };
  it("is refused when watched, in the spread form's words, by the rules", () => {
    expect(refusal(put(off))).toEqual({ error: "this contract is watched and has no rule: switch one on", at: "rules" });
  });
  it("is a holding alone when held", () => {
    expect(monitorsOf(held(off))).toEqual([]);
  });
  it("is saved when a \"+ rule\" is its only one", () => {
    expect(monitorsOf(plus(put(off), { field: "option_theta", threshold: "0.5" }))).toEqual([rule("option_theta", "above", 0.5)]);
  });
});

describe("\"+ rule\"", () => {
  const off = { valueOn: false, deltaOn: false };
  it("reaches every field, both ways, by size and signed, each posted as the one-rule form posted it", () => {
    let seen = 0;
    for (const field of CONTRACT_FIELDS) {
      for (const direction of ["above", "below"] as const) {
        for (const [compare, threshold] of [["abs", 0.4], ["signed", -0.4]] as const) {
          const sent = monitorsOf(plus(put(off), { field, direction, compare, threshold: String(threshold) }));
          // byte for byte, the order of its keys included
          expect(JSON.stringify(sent)).toBe(JSON.stringify([{ option_type: "PUT", strike: 7150, field, threshold, direction, compare }]));
          seen += 1;
        }
      }
    }
    expect(seen).toBe(24);
  });

  it("adds a blank line at or above by size, of a field no line watches yet", () => {
    const d = addRule(addRule(put()));
    expect(d.rules.map(({ key: _, ...r }) => r)).toEqual([
      { field: "option_implied_volatility", direction: "above", compare: "abs", threshold: "" },
      { field: "option_theta", direction: "above", compare: "abs", threshold: "" },
    ]);
    expect(new Set(d.rules.map((r) => r.key)).size).toBe(2);
    expect(removeRule(d, d.rules[0]!.key).rules).toEqual([d.rules[1]]);
  });

  it("is posted after the two lines, in the order added: two rules, then three", () => {
    const two = plus(put({ ...off, deltaOn: true, deltaAt: "0.15" }), { field: "option_theta", compare: "signed", direction: "below", threshold: "-1.5" });
    expect(monitorsOf(two)).toEqual([rule("option_delta", "above", 0.15), rule("option_theta", "below", -1.5, "signed")]);
    const three = plus(held({ entry: "2.40" }), { field: "mid_price", direction: "below", threshold: "0.60" });
    expect(monitorsOf(three)).toEqual([
      rule("mid_price", "above", 4.8), rule("option_delta", "above", 0.3), rule("mid_price", "below", 0.6),
    ]);
  });

  it("is refused by its own line for a figure missing, unreadable or the route would refuse", () => {
    const d = plus(put(off), { field: "option_vega" });
    const [key] = d.rules.map((r) => r.key);
    const at = `rule:${key}`;
    expect(refusal(d)).toEqual({ error: "type a threshold", at });
    expect(refusal(setRule(d, key!, { threshold: "0x10" }))).toEqual({ error: "the threshold is not a number", at });
    expect(refusal(setRule(d, key!, { threshold: "0", compare: "signed" })).at).toBe(at);
    expect(refusal(setRule(d, key!, { threshold: "-1" })).at).toBe(at);
  });
});

describe("two rules alike in one save", () => {
  it("are refused before anything is sent, by the later one", () => {
    const d = plus(put({ watchAt: "1.80", deltaAt: "0.15" }), { field: "option_delta", threshold: "0.150" });
    expect(refusal(d)).toEqual({ error: "the same rule is above: change this one or take it out", at: `rule:${d.rules[0]!.key}` });
    const twice = plus(put({ valueOn: false, deltaAt: "0.15" }), { field: "option_theta", threshold: "1" }, { field: "option_theta", threshold: "1" });
    expect(refusal(twice).at).toBe(`rule:${twice.rules[1]!.key}`);
  });

  it("are not alike when the way, the compare or the figure differs, nor when the other is switched off", () => {
    const on = put({ valueOn: false, deltaAt: "0.15" });
    for (const other of [{ direction: "below" as const }, { compare: "signed" as const }, { threshold: "0.16" }]) {
      expect(monitorsOf(plus(on, { field: "option_delta", threshold: "0.15", ...other }))).toHaveLength(2);
    }
    expect(monitorsOf(plus(put({ valueOn: false, deltaOn: false, deltaAt: "0.15" }), { field: "option_delta", threshold: "0.15" }))).toHaveLength(1);
  });
});

describe("\"Record as held\" from a watched contract's rule", () => {
  const watch = (over: object) => ({ code: CODE, strike_date: "2026-12-18", field: "option_delta", direction: "above", compare: "abs", threshold: 0.1, ...over });
  const recorded = (over: object) => contractFromWatch(watch(over), TODAY, [])!;

  it("carries that rule exactly, whatever it is, and makes no other", () => {
    let seen = 0;
    for (const field of CONTRACT_FIELDS) {
      for (const direction of ["above", "below"]) {
        for (const [compare, threshold] of [["abs", 0.155], ["signed", -0.05], ["signed", 0.05]] as const) {
          for (const side of ["short", "long"] as const) {
            const d = { ...recorded({ field, direction, compare, threshold }), side, entry: "2.40" };
            expect(monitorsOf(d), `${field} ${direction} ${compare} ${side}`).toEqual([rule(field, direction, threshold, compare)]);
            seen += 1;
          }
        }
      }
    }
    expect(seen).toBe(72);
  });

  it("fills the price or the |Δ| line where it is one by size, the other line off, and is a \"+ rule\" otherwise", () => {
    const delta = recorded({});
    expect([priceOn(delta), deltaOn(delta), delta.deltaAt, delta.rules]).toEqual([false, true, "0.1", []]);
    const price = recorded({ field: "mid_price", direction: "below", threshold: 0.5 });
    expect([priceOn(price), priceShown(price), priceDirection(price), deltaOn(price), price.rules]).toEqual([true, "0.5", "below", false, []]);
    const signed = recorded({ compare: "signed", threshold: -0.1 });
    expect([priceOn(signed), deltaOn(signed), signed.rules.length]).toEqual([false, false, 1]);
    // still that rule when it is only watched after all
    expect(monitorsOf({ ...price, held: false })).toEqual([rule("mid_price", "below", 0.5)]);
  });

  it("keeps that rule through a switch between sold and bought: its figure was not typed", () => {
    for (const direction of ["above", "below"] as const) {
      let d: ContractDraft = { ...recorded({ field: "mid_price", direction, threshold: 0.5 }), entry: "2.40" };
      for (const side of ["long", "short"]) {
        d = { ...d, ...flipContract(d) };
        expect(d.side).toBe(side);
        expect(monitorsOf(d)).toEqual([rule("mid_price", direction, 0.5)]);
      }
      // a ≥ or ≤ pressed for the old side goes, back to the rule's own
      const turned = { ...d, ...priceDirectionChange(d, direction === "above" ? "below" : "above") };
      expect(monitorsOf({ ...turned, ...flipContract(turned) })).toEqual([rule("mid_price", direction, 0.5)]);
    }
    const delta = recorded({});
    expect(monitorsOf({ ...delta, ...flipContract(delta) })).toEqual([rule("option_delta", "above", 0.1)]);
  });

  it("clears a figure typed over that rule's, as any typed", () => {
    const typed = { ...recorded({ field: "mid_price", direction: "above", threshold: 0.5 }), entry: "2.40", valueAt: "3.50" };
    const d = { ...typed, ...flipContract(typed) };
    expect([priceOn(d), priceDirection(d), priceShown(d)]).toEqual([true, "below", ""]);
    const back = { ...d, ...flipContract(d) };
    expect(monitorsOf(back)).toEqual([rule("mid_price", "above", 4.8)]);
    // the watch rule's own number typed after that is typed
    const again = { ...d, valueAt: "0.5" };
    expect(priceShown({ ...again, ...flipContract(again) })).toBe("4.80");
  });

  it("keeps an exempt strike exempt: the watch rule's own need be no multiple of 25", () => {
    const d = { ...recorded({ code: "US.SPXW261218P7160000" }), entry: "2.40" };
    expect(monitorsOf(d)).toEqual([{ ...rule("option_delta", "above", 0.1), strike: 7160 }]);
    expect(refusal({ ...d, strike: "7165" }).at).toBe("strike");
  });
});

describe("what a held save does to the rules already there, for every rule being sent", () => {
  const watching = (id: string, over: Partial<Monitor>): Monitor => ({
    id, code: CODE, strike_date: "2026-12-18", option_type: "PUT", strike: 7150,
    field: "option_delta", threshold: 0.3, direction: "above", compare: "abs", legs: null, enabled: true,
    scope: null, positions: [], disabled_reason: null, triggered: false, last_value: null,
    last_checked_at: null, created_at: null, ...over,
  });
  const BOOK = [
    watching("same delta", {}), watching("other price", { field: "mid_price", threshold: 9 }),
    watching("same theta", { field: "option_theta", threshold: 1 }), watching("other vega", { field: "option_vega", threshold: 7 }),
  ];
  const three = plus(held({ entry: "2.40" }), { field: "option_theta", threshold: "1" });

  it("keeps and attaches by each of three rules, not the first alone", () => {
    expect(contractKeeps(three, BOOK)).toEqual({
      kept: ["7150 put price ≥ 9.00"],
      attached: ["7150 put |Δ| ≥ 0.30 is already set: attached to this holding", "7150 put |Θ| ≥ 1.00 is already set: attached to this holding"],
    });
  });

  it("takes over only what none of its own rules stands beside", () => {
    expect(contractTakesOver(three, BOOK, [])!.map((m) => m.id)).toEqual(["other vega"]);
    expect(contractTakesOver({ ...three, rules: [] }, BOOK, [])!.map((m) => m.id)).toEqual(["same theta", "other vega"]);
    expect(contractTakesOver(three, BOOK, null)).toBeNull();
  });
});

describe("the save button", () => {
  it("says how many rules the save makes", () => {
    const off = { valueOn: false, deltaOn: false };
    expect(contractSaveWords(put())).toBe("Watch it + 2 rules");
    expect(contractSaveWords(put({ valueOn: false }))).toBe("Watch it + 1 rule");
    expect(contractSaveWords(plus(held(), { threshold: "1" }))).toBe("Record holding + 3 rules");
    expect(contractSaveWords(held(off))).toBe("Record holding");
    expect(contractSaveWords(held({ side: "long" }))).toBe("Record holding");
  });
});

describe("where the service's refusal is said, with several rules sent", () => {
  const d = plus(put({ watchAt: "1.80", deltaAt: "0.15" }), { field: "option_delta", direction: "below", threshold: "0.05" });
  it("by the line it names, told apart by the rule it quotes where two watch one field", () => {
    expect(refusalSpot(`monitor for (${CODE}, mid_price) already exists: |value| ≥ 1.80`, d)).toBe("rule:price");
    expect(refusalSpot(`monitor for (${CODE}, option_delta) already exists: |Δ| ≥ 0.15`, d)).toBe("rule:delta");
    expect(refusalSpot(`monitor for (${CODE}, option_delta) already exists: |Δ| ≤ 0.05`, d)).toBe(`rule:${d.rules[0]!.key}`);
    expect(refusalSpot(`holding 'x' already has the rule |Δ| ≤ 0.05 on (${CODE}, option_delta): give this one a different threshold`, d))
      .toBe(`rule:${d.rules[0]!.key}`);
  });
  it("reads the service's own word for a price, which is `value` where the page's is `price`, by size and signed", () => {
    const two = plus(put({ deltaOn: false, watchAt: "1.80" }), { field: "mid_price", direction: "below", threshold: "0.60" },
      { field: "mid_price", compare: "signed", threshold: "1.80" });
    const [below, signed] = two.rules.map((r) => `rule:${r.key}`);
    const said = (rule: string) => refusalSpot(`monitor for (${CODE}, mid_price) already exists: ${rule}`, two);
    expect([said("|value| ≥ 1.80"), said("|value| ≤ 0.60"), said("value ≥ 1.80")]).toEqual(["rule:price", below, signed]);
  });
  it("by the only line there is, and by the button where no line can be told", () => {
    const words = "signed threshold cannot be 0 (zero-width hysteresis band); use e.g. ±0.01";
    expect(refusalSpot(words, d)).toBe("form");
    expect(refusalSpot(words, put({ valueOn: false }))).toBe("rule:delta");
    expect(refusalSpot("position '20261218_P7150' already exists", d)).toBe("name");
    expect(refusalSpot(`contract does not exist: ${CODE} — check strike and expiry`, d)).toBe("form");
  });
});
