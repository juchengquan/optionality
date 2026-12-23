/** A rule added to what a detail is of — a spread or one contract, held or watched — without going back
 *  to the Add page (the owner, 2026-12-24: "for added spread: it seems we cannot add new rules").
 *
 *  Pure: what the form starts on and what it sends are decided here, and `AddRule.tsx` draws it. It is
 *  saved through `POST /spreads` as WATCHED (`held: false`) whatever it is on: that adds the rule and
 *  no holding, prices the structure's quantities, which `POST /monitors` refuses, and links the rule to
 *  the holding that holds its contracts, where one does. The service judges the rest, an exact copy of
 *  a rule already there included. */
import { contractCode, type OptionType, type Side, type SpreadsBody } from "./add";
import { contractName, contractOfCode, thresholdFault } from "./contract";
import type { Draft, Rule, Spot } from "./edit";
import type { Entry, Holding } from "./shared/api";
import { readNumber } from "./shared/numbers";

interface StructureLeg { side: Side; option_type: OptionType; strike: number; qty?: number }

/** What a new rule is on: its expiry and legs, and the name a spread's rule is stored under. */
export interface Structure { name: string; strike_date: string; legs: StructureLeg[] }

const leg = (side: Side, l: { option_type: string; strike: number; qty?: number | null }): StructureLeg => ({
  side, option_type: l.option_type as OptionType, strike: l.strike, ...((l.qty ?? 1) === 1 ? {} : { qty: l.qty! }),
});

/** A watched row's structure: a combo's legs, minus being short (ADR 0013), under its own name; or the
 *  one contract its code names, whose side nothing records and the route does not store. Null for a code
 *  that names no contract. */
export function structureOfEntry(e: Pick<Entry, "code" | "strike_date" | "legs">): Structure | null {
  if (e.legs) {
    return { name: e.code, strike_date: e.strike_date, legs: e.legs.map((l) => leg(l.sign < 0 ? "short" : "long", l)) };
  }
  const c = contractOfCode(e.code);
  return c === null ? null
    : { name: contractName(e.strike_date, c.option_type, c.strike), strike_date: e.strike_date, legs: [leg("short", c)] };
}

const shape = (legs: readonly StructureLeg[]) =>
  legs.map((l) => `${l.side} ${l.option_type} ${l.strike} ${l.qty ?? 1}`).sort().join("|");

/** A holding's structure, under the name its rule on the whole of it already has — that rule may have
 *  been renamed, and one structure's rules read as one under one name — or the holding's own.
 *  @param rules the rules placed under it */
export function structureOfHolding(
  h: Pick<Holding, "name" | "strike_date" | "legs">, rules: readonly Pick<Entry, "code" | "strike_date" | "legs">[],
): Structure {
  const legs = h.legs.map((l) => leg(l.side as Side, l));
  const named = rules.find((r) => r.legs && r.strike_date === h.strike_date && shape(structureOfEntry(r)!.legs) === shape(legs));
  return { name: named?.code ?? h.name, strike_date: h.strike_date, legs };
}

/** Said where another open holding has one of this one's contracts, as on a roll day: the service then
 *  links a rule on it to neither (`positionsHolding`), so it will not arrive in this holding's list.
 *  Null where none does, or the holdings are not read. */
export function heldTwiceWords(
  h: Pick<Holding, "id" | "strike_date" | "legs">, holdings: readonly Pick<Holding, "id" | "name" | "strike_date" | "legs">[] | null,
): string | null {
  const codes = (x: Pick<Holding, "strike_date" | "legs">) =>
    new Map(x.legs.map((l) => [contractCode(x.strike_date, l.option_type as OptionType, l.strike), `${l.option_type[0]}${l.strike}`]));
  const mine = codes(h);
  for (const other of holdings ?? []) {
    if (other.id === h.id) continue;
    const shared = [...codes(other)].filter(([code]) => mine.has(code)).map(([, label]) => label);
    if (shared.length > 0) {
      return `${shared.join(" and ")} ${shared.length > 1 ? "are" : "is"} also in ${other.name}, so a rule on this is linked to neither holding: it is listed on its own in the book.`;
    }
  }
  return null;
}

/** The rule the form starts as: a spread's value or a contract's Δ, by its size, at or above, no
 *  threshold. Never copied from a rule beside it: a figure typed as its size into a copied "value ≤"
 *  would ring at once. */
export function newRuleOn(on: Structure, label: string): { rule: Rule; draft: Draft } {
  const combo = on.legs.length > 1;
  const first = on.legs[0]!;
  const start = { field: combo ? "mid_price" : "option_delta", direction: "above", compare: "abs" };
  return {
    rule: {
      ...start, id: "", name: label, code: combo ? on.name : contractCode(on.strike_date, first.option_type, first.strike),
      threshold: 0, combo, enabled: true, disabled_reason: null, strike_date: on.strike_date, scope: null, holdings: [], held: null,
    },
    draft: { ...start, name: on.name, threshold: "" },
  };
}

/** The draft as the request that adds it, or the first thing wrong with it and where to say so. */
export function addRuleBody(on: Structure, d: Draft): { body: SpreadsBody } | { error: string; at: Spot } {
  if (d.threshold.trim() === "") return { error: "type a threshold", at: "threshold" };
  const threshold = readNumber(d.threshold);
  if (threshold === null) return { error: "the threshold is not a number", at: "threshold" };
  const fault = thresholdFault(d.compare, d.threshold);
  if (fault) return { error: fault, at: "threshold" };
  const [only, second] = on.legs;
  return {
    body: {
      strike_date: on.strike_date,
      spreads: [{
        name: on.name, held: false, legs: on.legs,
        monitors: [{
          // one leg alone is watched as that contract, which the route wants named
          ...(second ? {} : { option_type: only!.option_type, strike: only!.strike }),
          field: d.field, threshold, direction: d.direction as "above" | "below", compare: d.compare as "abs" | "signed",
        }],
      }],
    },
  };
}

/** Where the service's refusal is said: a figure it will not sum beside what the rule watches; a
 *  threshold's fault, or an exact copy of a rule already there, beside the threshold, which is what
 *  makes it another rule; anything else — a contract not listed, a service down — by the button. */
export function addRuleSpot(message: string): Spot {
  if (/already names a combo/.test(message)) return "form";
  if (/threshold|already exists/i.test(message)) return "threshold";
  return /cannot watch|not additive/i.test(message) ? "field" : "form";
}
