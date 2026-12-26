/** One contract's draft (#331, ADR 0023): the Monitors on a single Contract — any of its six fields,
 *  either direction, either compare — and, when it is held, the lone-contract holding they warn about.
 *
 *  Pure, so what a save posts is decided here and tested here; `AddContract.tsx` only draws it.
 *
 *  - It is saved as a SPREAD OF ONE LEG through `POST /spreads`, with its Monitors naming that
 *    leg: one request, all of it or none, and the route's linking is a spread's — a held contract's
 *    rule is linked to ITS holding even where another holding shares the strike, and a watch rule on
 *    the same (contract, field) is kept beside it, or attached where it is set exactly so (#501). The
 *    door scenarios hold what the route does with it.
 *  - It reads as a spread of one leg too (the owner, 2026-12-24): its rules are the spread form's two
 *    lines, a price and a |Δ|, each switched on or off, and any more added with "+ rule", where the
 *    field and the compare are chosen as well. Watched, both lines start on and blank. Held SHORT, the
 *    price at 2x the Entry, the stop, and the |Δ| at 0.30; held LONG, neither, and the price at or
 *    below once switched on. Switched from one to the other, a price typed goes (`flipContract`).
 *    `rulesOf` is the one list of them: what is posted, counted and said to be kept beside or attached
 *    is read from it.
 *  - A short's stop is its price AT OR ABOVE the figure, by size. Not the spread's stop, which is
 *    signed, below and minus the figure: a sold spread's value is negative, a contract's price never
 *    is, so that rule on one would never ring.
 *  - The Entry is typed as what MOVED, received or paid, and the side signs it: a long's paid 5.00
 *    is stored -5.00, as a Position's Entry is (CONTEXT.md: Entry). Typing it signed as well would
 *    be two signs for one fact, so a minus is refused rather than guessed at.
 *  - Opened starts as the New York trading day, never the local one (ADR 0011), as #293's does.
 */
import { readNumber } from "./shared/numbers";
import { strikeFault } from "./strikes";
import type { DraftPayoff, Monitor } from "./shared/api";
import {
  attachedWords, besideOf, contractCode, derivedName, heldDelta, type PlannedRule, ruleWords, takesOver, twiceEntry,
  type HeldLegs, type OptionType, type Side, type SpreadsBody,
} from "./add";
import { fieldWords, shortRule } from "./needs";

/** What `POST /monitors` lets one Contract watch, as the old page's form offered it. IV is offered here and
 *  not to a spread: a spread's figure is a sum and IV is not additive, but one contract's is its own.
 *  Its value FIRST (#405): the owner looked for it and did not find it among the Greeks. */
export const CONTRACT_FIELDS = [
  "mid_price", "option_delta", "option_implied_volatility", "option_theta", "option_vega", "option_gamma",
] as const;

type Direction = "above" | "below";
type Compare = "abs" | "signed";

/** A rule added with "+ rule": all of it the owner's to choose. */
export interface AddedRule {
  /** its own, kept while rules around it come and go: what the form keys its line by */
  key: string;
  field: string;
  direction: Direction;
  compare: Compare;
  /** as typed */
  threshold: string;
}

export interface ContractDraft {
  held: boolean;
  /** YYYY-MM-DD */
  expiry: string;
  /** a held contract's Opened, the New York trading day unless changed */
  opened: string;
  option_type: OptionType;
  /** as typed */
  strike: string;
  /** the strike "Record as held" brought in: as it came, it need be no multiple of 25 (`strikes.ts`) */
  given?: string;
  /** the price line, as `SpreadDraft` keeps its value line: null follows the default (`priceOn`), and
   *  the held figure and direction are kept apart from the watched ones (#408) */
  valueOn: boolean | null;
  valueAt: string | null;
  watchAt: string | null;
  valueDirection: Direction | null;
  watchDirection: Direction | null;
  /** the price rule "Record as held" brought in, which nobody typed: a switch between sold and bought
   *  keeps it (`flipContract`) */
  recorded?: { at: string; direction: Direction };
  /** the |Δ| line; null follows the default (`deltaOn`, `deltaShown`) */
  deltaOn: boolean | null;
  deltaAt: string | null;
  deltaDirection: Direction;
  /** the ones added with "+ rule", in the order added */
  rules: AddedRule[];
  /** a held contract's: which way the money went */
  side: Side;
  /** as typed, unsigned: what was received (short) or paid (long), per contract */
  entry: string;
  contracts: string;
  /** as typed; blank takes `contractName` */
  name: string;
}

/** One rule's line: the price's, the |Δ|'s, or an added one's by its key. */
export type RuleSpot = `rule:${string}`;

/** Where a refusal is said: beside the box it is about, by the rule's own line, under the rules as a
 *  whole, or by the save button. */
export type ContractSpot =
  "expiry" | "opened" | "strike" | "entry" | "contracts" | "name" | RuleSpot | "rules" | "form";

/** A put, watched, opened `today`, a New York trading day the caller supplies. */
export function newContract(today: string): ContractDraft {
  return {
    held: false, expiry: "", opened: today, option_type: "PUT", strike: "",
    valueOn: null, valueAt: null, watchAt: null, valueDirection: null, watchDirection: null,
    deltaOn: null, deltaAt: null, deltaDirection: "above", rules: [],
    side: "short", entry: "", contracts: "1", name: "",
  };
}

const heldLong = (d: ContractDraft) => d.held && d.side === "long";

/** Whether the price line is on: as switched, or by default on, except for a contract held LONG, whose
 *  stop is a fall in price nobody has typed. A figure typed is a rule the owner had on, and stays on
 *  whichever way the contract is then held (#408, `valueEnabled`). */
export const priceOn = (d: ContractDraft) => d.valueOn ?? (!heldLong(d) || d.valueAt !== null || d.watchAt !== null);

/** Its direction: as pressed, or at or below for a contract held long and at or above otherwise. */
export const priceDirection = (d: ContractDraft): Direction =>
  (d.held ? d.valueDirection : d.watchDirection) ?? (heldLong(d) ? "below" : "above");

/** Its figure: as typed, or twice a short's Entry, the stop — which it is only at or above: at or below
 *  it would ring at once. */
export const priceShown = (d: ContractDraft): string =>
  (d.held ? d.valueAt : d.watchAt)
    ?? (d.held && d.side === "short" && priceDirection(d) === "above" ? twiceEntry(d.entry) : "");

/** What its figure means, behind its icon: only where the rule is the stop, a short's at or above and a
 *  long's at or below. The other way round it is a signal, which its line already says: null, for no note
 *  but its place kept, so that pressing ≥ or ≤ moves nothing. Watched, it never has one. */
export function priceHint(d: ContractDraft): string | null | undefined {
  if (!d.held) return undefined;
  if (d.side === "short") return priceDirection(d) === "above" ? "2× the Entry: the stop" : null;
  return priceDirection(d) === "below" ? "a bought contract's stop is a fall in its price: at or below" : null;
}

/** What typing in its box, or pressing ≥ or ≤, changes: the held one, or the watched one. */
export const priceChange = (d: ContractDraft, at: string): Partial<ContractDraft> => (d.held ? { valueAt: at } : { watchAt: at });
export const priceDirectionChange = (d: ContractDraft, way: Direction): Partial<ContractDraft> =>
  (d.held ? { valueDirection: way } : { watchDirection: way });

/** A held contract switched between sold and bought (the owner, 2026-12-24): the price typed for its rule
 *  goes, with the ≥ or ≤ pressed for it, since a sold contract's stop means nothing for a bought one, and
 *  the line shows what the new side starts with. A rule that was on by the figure typed stays on, its box
 *  blank or not (#408). The rule "Record as held" brought in was not typed, and stays as it came until
 *  another figure is typed over it. Nothing else changes: not the Entry, the |Δ|, another rule or what
 *  was typed while watching. */
export function flipContract(d: ContractDraft): Partial<ContractDraft> {
  const kept = d.recorded !== undefined && d.valueAt === d.recorded.at ? d.recorded : null;
  return {
    side: d.side === "short" ? "long" : "short",
    valueOn: d.valueOn ?? (d.valueAt !== null ? true : null),
    valueAt: kept?.at ?? null, valueDirection: kept?.direction ?? null, recorded: kept ?? undefined,
  };
}

/** Whether the |Δ| line is on: as switched, or by default as the price line is — but one figure, held or
 *  watched, as the spread form's is. 0.30 is a SOLD contract's risk, and only at or above: a bought one's,
 *  or one at or below, is typed. */
export const deltaOn = (d: ContractDraft) => d.deltaOn ?? (!heldLong(d) || d.deltaAt !== null);
export const deltaShown = (d: ContractDraft) => d.deltaAt ?? (d.held && d.side === "short" ? heldDelta(d.deltaDirection) : "");

let keys = 0;

/** One more rule, at or above by size and blank, on the first field no line watches yet — the price and
 *  the |Δ| having theirs — or on IV once every one is watched. */
export function addRule(d: ContractDraft): ContractDraft {
  const watched = new Set(["mid_price", "option_delta", ...d.rules.map((r) => r.field)]);
  const field = CONTRACT_FIELDS.find((f) => !watched.has(f)) ?? "option_implied_volatility";
  return { ...d, rules: [...d.rules, { key: `r${++keys}`, field, direction: "above", compare: "abs", threshold: "" }] };
}

export const removeRule = (d: ContractDraft, key: string): ContractDraft => ({ ...d, rules: d.rules.filter((r) => r.key !== key) });

export const setRule = (d: ContractDraft, key: string, change: Partial<AddedRule>): ContractDraft =>
  ({ ...d, rules: d.rules.map((r) => (r.key === key ? { ...r, ...change } : r)) });

/** A rule the save will make, its threshold as typed, and the line it is on. */
export interface DraftRule extends Omit<AddedRule, "key"> { at: RuleSpot }

/** Every rule this draft makes, in the order its lines are drawn and posted. */
export function rulesOf(d: ContractDraft): DraftRule[] {
  return [
    ...(priceOn(d) ? [{ at: "rule:price" as const, field: "mid_price", direction: priceDirection(d), compare: "abs" as const, threshold: priceShown(d) }] : []),
    ...(deltaOn(d) ? [{ at: "rule:delta" as const, field: "option_delta", direction: d.deltaDirection, compare: "abs" as const, threshold: deltaShown(d) }] : []),
    ...d.rules.map(({ key, ...r }) => ({ at: `rule:${key}` as const, ...r })),
  ];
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
 *  the route attaches that rule to the holding as it is, its bell kept, rather than copy it (#501). A price
 *  or a |Δ| by size is that line's, and anything else a rule added; the other line is OFF, so recording
 *  a holding makes no rule the owner did not ask for. Short until changed; the owner types Opened (today's New York trading day until changed), the Entry and the
 *  count. Null for a code that names no contract. */
export function contractFromWatch(
  r: { code: string; strike_date: string; field: string; direction: string; compare: string; threshold: number | null },
  today: string, taken: string[],
): ContractDraft | null {
  const c = contractOfCode(r.code);
  if (c === null) return null;
  const direction = r.direction === "below" ? "below" : "above", compare = r.compare === "signed" ? "signed" : "abs";
  // empty where a damaged rule's cannot be read (#574): to be typed
  const at = String(r.threshold ?? "");
  const line = compare === "signed" ? null : r.field === "mid_price" ? "price" : r.field === "option_delta" ? "delta" : null;
  return {
    ...newContract(today), held: true, expiry: r.strike_date, option_type: c.option_type, strike: String(c.strike),
    given: String(c.strike), name: uniqueName(contractName(r.strike_date, c.option_type, c.strike), taken),
    valueOn: line === "price", deltaOn: line === "delta",
    // the watched figure too, so "Watch it" shows the rule it still is
    ...(line === "price" ? { valueAt: at, watchAt: at, valueDirection: direction, watchDirection: direction, recorded: { at, direction } } : {}),
    ...(line === "delta" ? { deltaAt: at, deltaDirection: direction } : {}),
    rules: line === null ? [{ key: `r${++keys}`, field: r.field, direction, compare, threshold: at }] : [],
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

/** What is asked for where a line that is on has no figure. */
function askFor(d: ContractDraft, at: RuleSpot): string {
  if (at === "rule:delta") return "type the delta its rule watches for";
  if (at !== "rule:price") return "type a threshold";
  return d.held && d.side === "short" && priceDirection(d) === "above" && typed(d.entry) === null
    ? "type the Entry, or the price its rule watches for" : "type the price its rule watches for";
}

/** The draft as the request that saves it, or the first thing wrong with it, read down the form, and
 *  where to say so.
 *  @param today the New York trading day: an expiry before it has passed, and Opened is not after it */
export function contractBody(d: ContractDraft, today: string): { body: SpreadsBody } | { error: string; at: ContractSpot } {
  if (d.expiry.trim() === "") return { error: "type the expiry", at: "expiry" };
  if (d.expiry < today) return { error: "that expiry has passed", at: "expiry" };
  const opened = d.held ? d.opened.trim() : "";
  if (opened !== "" && opened > d.expiry) return { error: "Opened is after the expiry", at: "opened" };
  if (opened !== "" && opened > today) return { error: "Opened is after today's New York trading day", at: "opened" };
  const strike = typed(d.strike);
  if (strike === null || strike <= 0) return { error: "type the strike", at: "strike" };
  const step = strikeFault(d.strike, d.given);
  if (step) return { error: step.words, at: "strike" };

  let entry: number | null = null;
  if (d.held && d.entry.trim() !== "") {
    entry = typed(d.entry);
    if (entry === null) return { error: "the Entry is not a number", at: "entry" };
    if (entry < 0 || Object.is(entry, -0)) {
      return { error: `type the Entry as what was ${d.side === "short" ? "received" : "paid"}: the side signs it`, at: "entry" };
    }
  }
  const contracts = typed(d.contracts);
  if (d.held && (contracts === null || !Number.isInteger(contracts) || contracts < 1)) {
    return { error: "contracts is a whole number, 1 or more", at: "contracts" };
  }

  const rules = rulesOf(d);
  if (!d.held && rules.length === 0) return { error: "this contract is watched and has no rule: switch one on", at: "rules" };
  const monitors: SpreadsBody["spreads"][number]["monitors"] = [];
  const made = new Set<string>();
  for (const r of rules) {
    if (r.threshold.trim() === "") return { error: askFor(d, r.at), at: r.at };
    const threshold = typed(r.threshold);
    if (threshold === null) return { error: "the threshold is not a number", at: r.at };
    const fault = thresholdFault(r.compare, r.threshold);
    if (fault) return { error: fault, at: r.at };
    // what the service tells two rules apart by (#501): it would refuse the whole save for a copy
    const same = JSON.stringify([r.field, r.direction, r.compare, threshold]);
    if (made.has(same)) return { error: "the same rule is above: change this one or take it out", at: r.at };
    made.add(same);
    monitors.push({ option_type: d.option_type, strike, field: r.field, threshold, direction: r.direction, compare: r.compare });
  }

  const leg = { side: d.side, option_type: d.option_type, strike };
  const name = d.name.trim() || contractName(d.expiry, d.option_type, strike);
  if (!d.held) {
    return { body: { strike_date: d.expiry, spreads: [{ name, held: false, legs: [leg], monitors }] } };
  }
  return {
    body: {
      strike_date: d.expiry,
      spreads: [{
        name, held: true, legs: [leg],
        // a null has no sign to flip, and 0 is a real Entry of nothing whichever way it went
        entry: entry === null ? null : signed(d.side, entry),
        contracts: contracts!, opened_at: opened === "" ? null : opened, monitors,
      }],
    },
  };
}

/** Where `POST /spreads`'s refusal is said, read from its words — which are the older routes',
 *  word for word (`create-spread.ts`): a holding's name taken beside the name; a rule's — a threshold
 *  refused, an exact copy of one already there, or of another holding's (#501) — by the line of the
 *  rule it names, told apart by the rule it quotes where two lines watch one field; and anything else,
 *  an unknown contract or a rule no line can be told by, by the button. */
export function refusalSpot(text: string, d: ContractDraft): ContractSpot {
  if (/^position '.*' already exists/.test(text)) return "name";
  if (!/threshold|already exists|cannot watch/i.test(text)) return "form";
  const rules = rulesOf(d);
  const field = /\(US\.SPXW\w+, (\w+)\)/.exec(text)?.[1];
  const on = field === undefined ? rules : rules.filter((r) => r.field === field);
  const quoted = on.filter((r) => {
    const threshold = typed(r.threshold);
    if (threshold === null) return false;
    // as the service writes it (`ruleShort`): a Greek as the page does, and a price as its `value`
    const words = shortRule({ field: "option_delta", combo: false, compare: r.compare, direction: r.direction, threshold })
      .replace("Δ", fieldWords(r.field));
    return text.endsWith(`: ${words}`) || text.includes(`the rule ${words} on (`);
  });
  const [one] = quoted.length === 1 ? quoted : on;
  return one !== undefined && (quoted.length === 1 || on.length === 1) ? one.at : "form";
}

/** Where a refusal is said in the form as it is drawn NOW: at its own place, or by the button where that
 *  has gone since Save was pressed — a rule taken out, or a holding's box once "Watch it" is chosen — or
 *  nobody would hear it. The place itself is read from the draft that was sent (`refusalSpot`): read from
 *  this one, a rule taken out would be blamed on another line watching the same field. */
export function spotNow(at: ContractSpot, d: ContractDraft): ContractSpot {
  if (at === "opened" || at === "entry" || at === "contracts" || at === "name") return d.held ? at : "form";
  if (!at.startsWith("rule:") || at === "rule:price" || at === "rule:delta") return at;
  return d.rules.some((r) => at === `rule:${r.key}`) ? at : "form";
}

/** What a HELD contract's save does to the WATCH rules already on its (contract, field) (#501,
 *  `add.ts`'s `besideOf`): one set exactly as a rule it makes is attached to the holding, every other
 *  on what they watch kept beside them, in the words the spread form uses. A watched contract, or a holding with no rule, does
 *  nothing to them. Read from the `/monitors` the page has. */
export function contractKeeps(d: ContractDraft, monitors: Monitor[]): { kept: string[]; attached: string[] } {
  const b = besideOf(plannedRules(d), monitors);
  return { kept: b.kept.map(ruleWords), attached: b.attached.map(attachedWords) };
}

/** The rules a held contract makes, each whole where its threshold reads, else only its (contract, field). */
function plannedRules(d: ContractDraft): PlannedRule[] {
  const strike = typed(d.strike);
  if (!d.held || strike === null || strike <= 0 || d.expiry.length < 10) return [];
  const code = contractCode(d.expiry, d.option_type, strike);
  return rulesOf(d).map(({ field, direction, compare, threshold: text }) => {
    const threshold = typed(text);
    return threshold === null || thresholdFault(compare, text) ? { code, field } : { code, field, direction, compare, threshold };
  });
}

/** The rules a HELD contract's holding takes over besides its own (#408, `add.ts`'s `takesOver`): a
 *  watched spread holding the contract, another rule on it, all as the service adopts them — never
 *  one beside a rule of its own (#501). Null where the holdings are not read; none for a watched contract,
 *  or before the strike is typed. */
export function contractTakesOver(d: ContractDraft, monitors: Monitor[], holdings: HeldLegs[] | null): Monitor[] | null {
  const strike = typed(d.strike);
  if (!d.held || strike === null || strike <= 0 || d.expiry.length < 10) return [];
  const out = takesOver(d.expiry, [[{ option_type: d.option_type, strike }]], plannedRules(d), monitors, holdings);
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

/** What a save will make, said on its button: a holding and its rules (part G), never contracts. */
export function contractSaveWords(d: ContractDraft): string {
  const n = rulesOf(d).length;
  const rules = `${n} rule${n === 1 ? "" : "s"}`;
  if (!d.held) return `Watch it + ${rules}`;
  return n === 0 ? "Record holding" : `Record holding + ${rules}`;
}
