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
import { storedRuleWords } from "./needs";
import type { Entry, Holding, Monitor, Recorded } from "./shared/api";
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
export function structureOfEntry(e: Pick<Entry, "code" | "strike_date"> & { legs?: Entry["legs"] | null }): Structure | null {
  if (e.legs) {
    return { name: e.code, strike_date: e.strike_date, legs: e.legs.map((l) => leg(l.sign < 0 ? "short" : "long", l)) };
  }
  const c = contractOfCode(e.code);
  return c === null ? null
    : { name: contractName(e.strike_date, c.option_type, c.strike), strike_date: e.strike_date, legs: [leg("short", c)] };
}

/** Its legs and quantities, whatever their order. */
export const shape = (legs: readonly StructureLeg[]) =>
  legs.map((l) => `${l.side} ${l.option_type} ${l.strike} ${l.qty ?? 1}`).sort().join("|");

/** A holding's structure, under the name its rule on the whole of it already has — that rule may have
 *  been renamed, and one structure's rules read as one under one name — or the holding's own.
 *  @param rules the rules placed under it
 *  @param monitors every rule: one linked to it may be muted, and is then in no `/quotes` */
export function structureOfHolding(
  h: Pick<Holding, "id" | "name" | "strike_date" | "legs">, rules: readonly Pick<Entry | Monitor, "code" | "strike_date" | "legs">[],
  monitors: readonly Pick<Monitor, "code" | "strike_date" | "legs" | "positions">[] = [],
): Structure {
  const legs = h.legs.map((l) => leg(l.side as Side, l));
  const linked = monitors.filter((m) => m.positions.some((p) => p.id === h.id));
  const named = [...rules, ...linked].find((r) => r.legs && r.strike_date === h.strike_date && shape(structureOfEntry(r)!.legs) === shape(legs));
  return { name: named?.code ?? h.name, strike_date: h.strike_date, legs };
}

/** Said where another open holding has one of this one's contracts, as on a roll day: the service then
 *  links a rule on it to neither (`positionsHolding`), so it will not arrive in this holding's list.
 *  Null where none does; and where the page has no holdings, their values still loading or refused, that
 *  it is not known. */
export function heldTwiceWords(
  h: Pick<Holding, "id" | "strike_date" | "legs">, holdings: readonly Pick<Holding, "id" | "name" | "strike_date" | "legs">[] | null,
): string | null {
  if (holdings === null) {
    return "The holdings' values are not read yet, so whether another holding has one of its contracts could not be checked. "
      + "It is checked again as the rule is added.";
  }
  const codes = (x: Pick<Holding, "strike_date" | "legs">) =>
    new Map(x.legs.map((l) => [contractCode(x.strike_date, l.option_type as OptionType, l.strike), `${l.option_type[0]}${l.strike}`]));
  const mine = codes(h);
  for (const other of holdings) {
    if (other.id === h.id) continue;
    const shared = [...codes(other)].filter(([code]) => mine.has(code)).map(([, label]) => label);
    if (shared.length > 0) {
      return `${shared.join(" and ")} ${shared.length > 1 ? "are" : "is"} also in ${other.name}, so a rule on this is linked to neither holding: it is listed on its own in the book.`;
    }
  }
  return null;
}

type Holder = Pick<Holding, "id" | "name" | "strike_date" | "legs">;
interface Contracts { strike_date: string; legs: readonly { option_type: string; strike: number }[] }

/** Each leg's contract as the page writes it, with the holdings that have it: a holding is counted once
 *  for each of its legs, as the service counts it. */
const holdersOf = (on: Contracts, holdings: readonly Holder[]) => on.legs.map((l) => ({
  contract: `${l.option_type[0]}${l.strike}`,
  having: holdings.flatMap((h) => h.legs
    .filter((x) => h.strike_date === on.strike_date && x.option_type === l.option_type && x.strike === l.strike).map(() => h)),
}));

/** The holdings the service would link a rule on this to, as one text to compare two readings by: every
 *  open holding with one of its contracts, or none ("") where any of them is held more than once
 *  (`positionsHolding`). By id: a holding renamed is the same link.
 *  @param holdings the open ones that can be read */
export function linksOf(on: Contracts, holdings: readonly Holder[]): string {
  const held = holdersOf(on, holdings);
  if (held.some((c) => c.having.length > 1)) return "";
  return [...new Set(held.flatMap((c) => c.having.map((h) => h.id)))].sort().join(" ");
}

/** Said on a watched row where a holding has one of its contracts, as after "Record as held" with the watch
 *  rule kept beside the holding's own (#501): the kept rule is linked to nothing, and a new one would be
 *  linked to every open holding with one of its contracts, or to none where any of them is held twice, as
 *  the service does it (`positionsHolding`). Null where there is none but what its own rule has; and where
 *  the page has no holdings, that it is not known.
 *  @param has the holdings its own rule is linked to */
export function linkedWords(
  on: Structure, has: readonly { id: string }[], holdings: readonly Pick<Holding, "id" | "name" | "strike_date" | "legs">[] | null,
): string | null {
  if (holdings === null) {
    return "The holdings' values are not read yet, so whether a holding has one of its contracts could not be checked. "
      + "It is checked again as the rule is added.";
  }
  const names = new Map<string, string>();
  const held: string[] = [];
  for (const { contract, having } of holdersOf(on, holdings)) {
    if (having.length > 1) return null;
    const holder = having[0];
    if (!holder || has.some((p) => p.id === holder.id)) continue;
    names.set(holder.id, holder.name);
    held.push(contract);
  }
  return names.size === 0 ? null
    : `${held.join(" and ")} ${held.length > 1 ? "are" : "is"} held in ${[...names.values()].join(" and ")}, `
      + `so a rule added here is linked to ${names.size > 1 ? "those holdings" : "that holding"}.`;
}

const areOrIs = (contracts: readonly string[]) => `${contracts.join(" and ")} ${contracts.length > 1 ? "are" : "is"}`;

/** What a rule on a watched row is linked to now, said once that has changed: to the holdings with its
 *  contracts, or to none, and why. */
function linkedNowWords(on: Structure, holdings: readonly Holder[]): string {
  const held = holdersOf(on, holdings);
  const twice = held.filter((c) => c.having.length > 1);
  if (twice.length > 0) {
    const names = [...new Map(twice.flatMap((c) => c.having.map((h) => [h.id, h.name] as const))).values()];
    return `${areOrIs(twice.map((c) => c.contract))} held more than once now, in ${names.join(" and ")}, so a rule added here is linked to no holding.`;
  }
  return linkedWords(on, [], holdings)
    ?? `${areOrIs(held.map((c) => c.contract))} in no holding now, so a rule added here is linked to none.`;
}

/** The same on a holding: to it and any other with one of its contracts, or to neither. */
const heldNowWords = (h: Holder, holdings: readonly Holder[]): string => heldTwiceWords(h, holdings)
  ?? `${areOrIs(holdersOf(h, []).map((c) => c.contract))} in no other holding now, so a rule on this is linked to this holding.`;

/** What "add rule" is on, to be found again in the book as the service has it: a watched row by its own
 *  rule, or a holding with the ids of the rules placed under it. */
export type About = { entry: Pick<Entry, "id" | "positions"> } | { holding: Pick<Holding, "id">; rules: readonly string[] };

/** The book as just read: `/monitors`, and `/positions`, closed ones and all. */
export interface BookNow { monitors: readonly Monitor[]; holdings: readonly Recorded[] }

/** A structure as the service has it now: what the form says of its contracts, what a rule on it would be
 *  linked to (`linksOf`), and the words for that where it has changed. */
export interface Found { on: Structure; note: string | null; links: string; linkWords: string }

/** What it is on as the service has it now; or why nothing may be added there any more. */
export function structureNow(about: About, now: BookNow): Found | { lost: string } {
  // what the service links a rule to: the open ones, of those it can read
  const open = now.holdings.filter((x) => x.closed_on === null && x.unreadable === null);
  if ("entry" in about) {
    const own = now.monitors.find((m) => m.id === about.entry.id);
    if (!own) return { lost: "its rule was deleted." };
    const had = new Set(about.entry.positions.map((p) => p.id));
    const taken = own.positions.filter((p) => !had.has(p.id)).map((p) => p.name);
    if (taken.length > 0) {
      return { lost: `${taken.join(" and ")} ${taken.length > 1 ? "have" : "has"} it now. Its rules are added on the holding.` };
    }
    const on = structureOfEntry(own);
    return on === null ? { lost: "its contract cannot be read." }
      : { on, note: linkedWords(on, own.positions, open), links: linksOf(on, open), linkWords: linkedNowWords(on, open) };
  }
  const h = now.holdings.find((x) => x.id === about.holding.id);
  if (!h) return { lost: "the holding was deleted." };
  if (h.closed_on !== null) return { lost: "the holding was closed." };
  if (h.unreadable !== null) return { lost: `the holding's record cannot be read: ${h.unreadable}` };
  // the rules as they were placed under it, in that order: the first on the whole of it names it
  const rules = about.rules.flatMap((id) => now.monitors.filter((m) => m.id === id));
  const on = structureOfHolding(h, rules, now.monitors);
  return { on, note: heldTwiceWords(h, open), links: linksOf(on, open), linkWords: heldNowWords(h, open) };
}

/** What has changed between two readings of one structure, in words, or null. */
export function changedWords(was: Structure, now: Structure): string | null {
  const contracts = (s: Structure) => `${s.strike_date} ${s.legs.map((l) => `${l.side} ${l.option_type} ${l.strike}`).sort().join("|")}`;
  const changes = [
    was.name === now.name ? null : `it goes by the name ${now.name} now`,
    contracts(was) !== contracts(now) ? "its legs changed" : shape(was.legs) === shape(now.legs) ? null : "its quantities changed",
  ].filter((c) => c !== null);
  return changes.length > 0 ? `${changes.join(" and ")}.` : null;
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
      from: null,
    },
    draft: { ...start, name: on.name, threshold: "" },
  };
}

/** Why no rule can be added to a structure, whatever is typed, or null. A combo stored with one contract
 *  in two of its legs is refused by the route (`twiceOverWords`), which wants one leg with a quantity:
 *  said here in the owner's words, and the two never summed into one, which would be another spread. */
export function unaddable(on: Structure): string | null {
  const seen = new Map<string, Side>();
  for (const l of on.legs) {
    const contract = `${l.option_type[0]}${l.strike}`;
    const before = seen.get(contract);
    if (before !== undefined) {
      const cannot = "and the service adds no rule to a spread stored so.";
      return before === l.side
        ? `${contract} is in this spread twice, ${cannot} Add the spread again under another name, with ${contract} as one leg with a quantity.`
        : `${contract} is in this spread both short and long, ${cannot}`;
    }
    seen.set(contract, l.side);
  }
  return null;
}

/** The draft as the request that adds it, or the first thing wrong with it and where to say so. */
export function addRuleBody(on: Structure, d: Draft): { body: SpreadsBody } | { error: string; at: Spot } {
  const never = unaddable(on);
  if (never !== null) return { error: never, at: "form" };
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

/** The refusal of an exact copy in the owner's words, where the page has the rule it copies — which may
 *  be muted, and so in no list beside the form — else the service's own. */
export function copyWords(message: string, rule: Rule, d: Draft, monitors: readonly Monitor[]): string {
  if (!/already exists|already has the rule/.test(message)) return message;
  const threshold = readNumber(d.threshold);
  const twin = monitors.find((m) => m.code === rule.code && m.field === d.field && m.direction === d.direction
    && m.compare === d.compare && m.threshold === threshold);
  if (!twin) return message;
  const words = `this rule already exists: ${storedRuleWords(twin.field, Boolean(twin.legs), twin.compare, twin.direction, twin.threshold)}`;
  if (twin.enabled) return words;
  // nothing switches an expired one back on
  if (twin.disabled_reason === "expired") return `${words}. It has expired`;
  return `${words}. It is ${twin.disabled_reason === "manual" ? "muted" : "switched off"}: switch it back on instead`;
}

/** Where the service's refusal is said: a figure it will not sum beside what the rule watches; a
 *  threshold's fault, or an exact copy of a rule already there, beside the threshold, which is what
 *  makes it another rule; anything else — a contract not listed, a service down — by the button. */
export function addRuleSpot(message: string): Spot {
  if (/already names a combo/.test(message)) return "form";
  if (/threshold|already exists/i.test(message)) return "threshold";
  return /cannot watch|not additive/i.test(message) ? "field" : "form";
}
