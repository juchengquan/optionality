/** One contract's draft (#331, ADR 0023): a Monitor on a single Contract — any of its six fields,
 *  either direction, either compare — and, when it is held, the lone-contract holding it warns about.
 *
 *  Pure, so what a save posts is decided here and tested here; `AddContract.tsx` only draws it.
 *
 *  - It is saved as a SPREAD OF ONE LEG through `POST /spreads`, with the one Monitor naming that
 *    leg: one request, all of it or none, and the route's linking is a spread's — a held contract's
 *    rule is linked to ITS holding even where another holding shares the strike, and a watch rule on
 *    the same (contract, field) is kept beside it, or attached where it is set exactly so (#501). The
 *    door scenarios hold what the route does with it.
 *  - Watched, the one Monitor. Held, the Monitor typed, or none if the owner says so; no default
 *    rule is added — #293's defaults (2x the Entry, the short leg at 0.30) are a spread's.
 *  - The Entry is typed as what MOVED, received or paid, and the side signs it: a long's paid 5.00
 *    is stored -5.00, as a Position's Entry is (CONTEXT.md: Entry). Typing it signed as well would
 *    be two signs for one fact, so a minus is refused rather than guessed at.
 *  - Opened starts as the New York trading day, never the local one (ADR 0011), as #293's does.
 */
import { readNumber } from "./shared/numbers";
import { strikeFault } from "./strikes";
import type { DraftPayoff, Monitor } from "./shared/api";
import {
  attachedWords, besideOf, contractCode, derivedName, type PlannedRule, ruleWords, takesOver, type HeldLegs, type OptionType,
  type Side, type SpreadsBody,
} from "./add";

/** What `POST /monitors` lets one Contract watch, as the old page's form offered it. IV is offered here and
 *  not to a spread: a spread's figure is a sum and IV is not additive, but one contract's is its own.
 *  Its value FIRST (#405): the owner looked for it and did not find it among the Greeks. The draft
 *  still starts on delta (`newContract`), the common case. */
export const CONTRACT_FIELDS = [
  "mid_price", "option_delta", "option_implied_volatility", "option_theta", "option_vega", "option_gamma",
] as const;

type Direction = "above" | "below";
type Compare = "abs" | "signed";

export interface ContractDraft {
  held: boolean;
  /** a held contract's Monitor is made unless switched off; a watched one always has it */
  rule: boolean;
  /** YYYY-MM-DD */
  expiry: string;
  /** a held contract's Opened, the New York trading day unless changed */
  opened: string;
  option_type: OptionType;
  /** as typed */
  strike: string;
  /** the strike "Record as held" brought in: as it came, it need be no multiple of 25 (`strikes.ts`) */
  given?: string;
  field: string;
  direction: Direction;
  compare: Compare;
  /** as typed */
  threshold: string;
  /** a held contract's: which way the money went */
  side: Side;
  /** as typed, unsigned: what was received (short) or paid (long), per contract */
  entry: string;
  contracts: string;
  /** as typed; blank takes `contractName` */
  name: string;
}

/** Where a refusal is said: beside the box it is about, or by the save button. */
export type ContractSpot =
  "expiry" | "opened" | "strike" | "threshold" | "field" | "entry" | "contracts" | "name" | "form";

/** A put's delta, watched — the common case on the old page — opened `today`, a New York trading
 *  day the caller supplies. */
export function newContract(today: string): ContractDraft {
  return {
    held: false, rule: true, expiry: "", opened: today, option_type: "PUT", strike: "", field: "option_delta",
    direction: "above", compare: "abs", threshold: "", side: "short", entry: "", contracts: "1", name: "",
  };
}

/** `20261218_P7150`: named as `add.ts` names a spread, with its one leg — the strike as the NUMBER it
 *  parses to, so "+7150", "7150.0" and "07150" all name the one contract they mean. */
export const contractName = (expiry: string, type: OptionType, strike: number) =>
  derivedName(expiry, [{ option_type: type, strike: String(strike) }]);

/** The Contract a single-leg rule watches, read back from its code as the service builds it
 *  (`contractCode`), or null for a combo's name. */
export function contractOfCode(code: string): { option_type: OptionType; strike: number } | null {
  const m = /^US\.SPXW\d{6}([CP])(\d+)000$/.exec(code);
  return m ? { option_type: m[1] === "C" ? "CALL" : "PUT", strike: Number(m[2]) } : null;
}

/** `name`, or the first of `name-2`, `name-3`… that no holding on record has: a holding's name is
 *  unique across closed ones too, so a closed `20261231_C8000` makes the next one `20261231_C8000-2`. */
export function uniqueName(name: string, taken: string[]): string {
  const names = new Set(taken);
  if (!names.has(name)) return name;
  let n = 2;
  while (names.has(`${name}-${n}`)) n += 1;
  return `${name}-${n}`;
}

/** "Record as held" from a watched contract (#408, retiring #336's form in the rule's controls): the
 *  one-contract form as "I hold it", with the contract, its derived name — apart from every holding's
 *  on record, `taken` — and the watch rule AS SAVED, its field, direction, compare and threshold, so
 *  the route attaches that rule to the holding as it is, its bell kept, rather than copy it (#501). Short until
 *  changed; the owner types Opened (today's New York trading day until changed), the Entry and the
 *  count. Null for a code that names no contract. */
export function contractFromWatch(
  r: { code: string; strike_date: string; field: string; direction: string; compare: string; threshold: number },
  today: string, taken: string[],
): ContractDraft | null {
  const c = contractOfCode(r.code);
  if (c === null) return null;
  return {
    ...newContract(today), held: true, expiry: r.strike_date, option_type: c.option_type, strike: String(c.strike),
    given: String(c.strike), field: r.field, direction: r.direction === "below" ? "below" : "above", compare: r.compare === "signed" ? "signed" : "abs",
    threshold: String(r.threshold), name: uniqueName(contractName(r.strike_date, c.option_type, c.strike), taken),
  };
}

/** A number as typed or pasted, or null for blank or not a plain number (`readNumber`). */
const typed = readNumber;

/** The threshold the route would refuse (`thresholdFault` in the domain), in the form's words, or
 *  null — said beside the box as it is typed, before anything is sent. */
export function thresholdFault(compare: string, threshold: string): string | null {
  const t = typed(threshold);
  if (t === null) return null;
  if (compare === "signed" && t === 0) return "a signed threshold is never exactly 0: use e.g. ±0.01";
  if (compare === "abs" && t <= 0) return "|x| compares the size, so the threshold is above 0";
  return null;
}

/** The draft as the request that saves it, or the first thing wrong with it and where to say so.
 *  @param today the New York trading day: an expiry before it has passed, and Opened is not after it */
export function contractBody(d: ContractDraft, today: string): { body: SpreadsBody } | { error: string; at: ContractSpot } {
  if (d.expiry.trim() === "") return { error: "type the expiry", at: "expiry" };
  if (d.expiry < today) return { error: "that expiry has passed", at: "expiry" };
  const strike = typed(d.strike);
  if (strike === null || strike <= 0) return { error: "type the strike", at: "strike" };
  const step = strikeFault(d.strike, d.given);
  if (step) return { error: step.words, at: "strike" };
  const leg = { side: d.side, option_type: d.option_type, strike };
  const name = d.name.trim() || contractName(d.expiry, d.option_type, strike);

  const monitors: SpreadsBody["spreads"][number]["monitors"] = [];
  if (d.rule || !d.held) {
    if (d.threshold.trim() === "") return { error: "type a threshold", at: "threshold" };
    const threshold = typed(d.threshold);
    if (threshold === null) return { error: "the threshold is not a number", at: "threshold" };
    const fault = thresholdFault(d.compare, d.threshold);
    if (fault) return { error: fault, at: "threshold" };
    monitors.push({
      option_type: d.option_type, strike, field: d.field, threshold, direction: d.direction, compare: d.compare,
    });
  }
  if (!d.held) {
    return { body: { strike_date: d.expiry, spreads: [{ name, held: false, legs: [leg], monitors }] } };
  }

  const opened = d.opened.trim();
  if (opened !== "" && opened > d.expiry) return { error: "Opened is after the expiry", at: "opened" };
  if (opened !== "" && opened > today) return { error: "Opened is after today's New York trading day", at: "opened" };
  let entry: number | null = null;
  if (d.entry.trim() !== "") {
    entry = typed(d.entry);
    if (entry === null) return { error: "the Entry is not a number", at: "entry" };
    if (entry < 0 || Object.is(entry, -0)) {
      return { error: `type the Entry as what was ${d.side === "short" ? "received" : "paid"}: the side signs it`, at: "entry" };
    }
  }
  const contracts = typed(d.contracts);
  if (contracts === null || !Number.isInteger(contracts) || contracts < 1) {
    return { error: "contracts is a whole number, 1 or more", at: "contracts" };
  }
  return {
    body: {
      strike_date: d.expiry,
      spreads: [{
        name, held: true, legs: [leg],
        // a null has no sign to flip, and 0 is a real Entry of nothing whichever way it went
        entry: entry === null ? null : signed(d.side, entry),
        contracts, opened_at: opened === "" ? null : opened, monitors,
      }],
    },
  };
}

/** Where `POST /spreads`'s refusal is said, read from its words — which are the older routes',
 *  word for word (`create-spread.ts`): a threshold's fault beside the threshold — and an exact copy
 *  of another holding's rule, which asks for "a different threshold" (#501) — an exact copy of a
 *  rule already there beside what it watches, a holding's name taken beside the name, and anything
 *  else — an unknown contract, a service down — by the button. */
export function refusalSpot(text: string): ContractSpot {
  if (/threshold/i.test(text)) return "threshold";
  if (/^position '.*' already exists/.test(text)) return "name";
  if (/already exists|cannot watch/i.test(text)) return "field";
  return "form";
}

/** What a HELD contract's save does to the WATCH rules already on its (contract, field) (#501,
 *  `add.ts`'s `besideOf`): one set exactly as its rule is attached to the holding, every other kept
 *  beside it, in the words the spread form uses. A watched contract, or a holding with no rule, does
 *  nothing to them. Read from the `/monitors` the page has. */
export function contractKeeps(d: ContractDraft, monitors: Monitor[]): { kept: string[]; attached: string[] } {
  const b = besideOf(plannedRule(d), monitors);
  return { kept: b.kept.map(ruleWords), attached: b.attached.map(attachedWords) };
}

/** The rule a held contract makes, whole where its threshold reads, else only its (contract, field). */
function plannedRule(d: ContractDraft): PlannedRule[] {
  const strike = typed(d.strike);
  if (!d.held || !d.rule || strike === null || strike <= 0 || d.expiry.length < 10) return [];
  const code = contractCode(d.expiry, d.option_type, strike);
  const threshold = typed(d.threshold);
  return [threshold === null || thresholdFault(d.compare, d.threshold)
    ? { code, field: d.field }
    : { code, field: d.field, direction: d.direction, compare: d.compare, threshold }];
}

/** The rules a HELD contract's holding takes over besides its own (#408, `add.ts`'s `takesOver`): a
 *  watched spread holding the contract, another rule on it, all as the service adopts them — never
 *  one beside its own rule (#501). Null where the holdings are not read; none for a watched contract,
 *  or before the strike is typed. */
export function contractTakesOver(d: ContractDraft, monitors: Monitor[], holdings: HeldLegs[] | null): Monitor[] | null {
  const strike = typed(d.strike);
  if (!d.held || strike === null || strike <= 0 || d.expiry.length < 10) return [];
  const out = takesOver(d.expiry, [[{ option_type: d.option_type, strike }]], plannedRule(d), monitors, holdings);
  return out === null ? null : out[0]!.map((r) => r.monitor);
}

/** What moved, signed as a Position's Entry: received positive, paid negative; never -0. */
const signed = (side: Side, amount: number) => (side === "long" ? -amount : amount) || 0;

/** A held contract's payoff at expiry, PER CONTRACT as the spread form's is (privacy hides the
 *  count), at its Entry — or null: a watched contract has no side to draw, and none before its
 *  strike is typed. */
export function contractPreview(d: ContractDraft): DraftPayoff | null {
  const strike = typed(d.strike);
  if (!d.held || strike === null || strike <= 0) return null;
  const entry = typed(d.entry);
  return {
    legs: [{ side: d.side, option_type: d.option_type, strike }],
    entry: entry === null || entry < 0 ? 0 : signed(d.side, entry),
    contracts: 1,
  };
}

/** The words under the preview: at what — or that no Entry was given, rather than a
 *  credit of nothing nobody typed. */
export function contractNote(d: ContractDraft): string {
  const entry = typed(d.entry);
  // no "per contract": every figure under the chart says "pts per contract" (part L, 2026-11-17)
  if (entry === null || entry < 0) return "no Entry given, so drawn at 0";
  return `at a ${d.side === "long" ? "debit" : "credit"} of ${entry.toFixed(2)}`;
}

/** What a save will make, said on its button: a holding and a rule (part G), never contracts. */
export const contractSaveWords = (d: ContractDraft) =>
  !d.held ? "Watch it + 1 rule" : d.rule ? "Record holding + 1 rule" : "Record holding";
