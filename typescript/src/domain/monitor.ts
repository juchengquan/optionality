/** The computational half of service/monitor.py: what a monitor is watching, how far that value
 *  has travelled toward its threshold, and whether it has breached. Ported for ADR 0009, phase 3.
 *
 *  Nothing here touches a database, a clock or OpenD. The sweeper that does arrives in phase 6,
 *  and the breach rule below is lifted out of the middle of its loop so it can be checked on its
 *  own — in the Python it is four lines inside sweep(), reachable only through a session.
 */
import { buildSpxCode } from "./contract.ts";
import type { ByCode } from "./quote.ts";

export interface MonitorLeg {
  sign: 1 | -1;
  option_type: "CALL" | "PUT";
  strike: number;
  /** how many of this contract one of the combo holds — the 2 of a 1×2 ratio, the middle of a
   *  butterfly (#351). A whole number, 1 or more; absent is 1, which is every row written before it.
   *  It multiplies the leg's signed figure and nothing else: the sign still says which way. */
  qty?: number;
}

export interface Monitor {
  id?: string;
  code: string;
  strike_date: string;
  option_type: string;
  strike: number;
  field: string;
  threshold: number;
  direction: string; // "above" | "below"
  compare: string; // "abs" | "signed"
  /** combo monitors carry legs; null or absent means single-leg */
  legs?: MonitorLeg[] | null;
}

export type { ByCode, Quote } from "./quote.ts";


/** greeks are linear, so signed sums are the greeks OF the combo's value; IV is not additive */
export const COMBO_GREEK_FIELDS = [
  "option_delta", "option_gamma", "option_theta", "option_vega",
] as const;

/** IV is intensive, not extensive: two legs at 20% are not a 40% combo, so a signed sum of them
 *  is a number with no meaning. Combos may not watch these fields, and a row predating that rule
 *  must still never produce a sum. */
export const NON_ADDITIVE_FIELDS: ReadonlySet<string> = new Set(["option_implied_volatility"]);

/** Every figure a rule may watch: each NUMBER a Quote carries, under the service's field names —
 *  moomoo's snapshot (`vendors/opend/snapshot.ts`), IB Gateway's mapping (`vendors/ibkr/fields.ts`),
 *  which names a subset of the same, and the derived mid. A Quote also carries text — `code`,
 *  `name`, `option_type`, `update_time` — and flags, and a rule on one of those read NaN on every
 *  sweep: never silent, so never quarantined, and never alarmed. Nor was a word nobody meant as a
 *  field: the bot read any trailing word it did not know as one, so `/watch … abs` watched "abs". */
export const WATCHABLE_FIELDS: readonly string[] = [
  "mid_price", "last_price", "bid_price", "ask_price", "open_price", "high_price", "low_price",
  "prev_close_price", "avg_price", "bid_vol", "ask_vol", "volume", "turnover", "turnover_rate",
  "amplitude", "bid_ask_ratio", "lot_size",
  "option_delta", "option_gamma", "option_theta", "option_vega", "option_rho",
  "option_implied_volatility", "option_premium", "option_open_interest", "option_strike_price",
  "option_contract_size", "option_contract_multiplier", "option_expiry_date_distance",
];

/** Reason a rule cannot watch this field at all, or null if it can. A combo's own further rule is
 *  `comboFieldError`. */
export function watchFieldError(field: string): string | null {
  if (WATCHABLE_FIELDS.includes(field)) return null;
  return `cannot watch ${field}: it is not a figure a quote carries`;
}

export function monitorLegCodes(monitor: Monitor): string[] {
  if (!monitor.legs || monitor.legs.length === 0) return [monitor.code];
  return monitor.legs.map((l) => buildSpxCode(monitor.strike_date, l.option_type, l.strike));
}

/** The Contracts a rule watches as a MULTISET: each leg's code as many times as its quantity, so a
 *  1×2 names its second contract twice (#351). What `positionsHolding` is asked with, so a rule is
 *  "all" of a holding only where it watches the structure the holding is. Its own code for a single
 *  contract. */
export function monitorContracts(monitor: Monitor): string[] {
  if (!monitor.legs || monitor.legs.length === 0) return [monitor.code];
  const codes = monitorLegCodes(monitor);
  return monitor.legs.flatMap((l, i) => Array<string>(l.qty ?? 1).fill(codes[i]!));
}

/** Reason this field cannot be a combo's monitored field, or null if it can. */
export function comboFieldError(field: string): string | null {
  if (NON_ADDITIVE_FIELDS.has(field)) {
    return `combos cannot watch ${field}: it is not additive across legs`;
  }
  return null;
}

/** Signed sum of one field over a combo's legs; null if ANY leg is missing — no partial sums. */
export function comboFieldSum(monitor: Monitor, byCode: ByCode, field: string): number | null {
  if (comboFieldError(field)) return null; // guard for legacy rows: never fabricate a summed IV
  const legs = monitor.legs ?? [];
  const codes = monitorLegCodes(monitor);
  if (legs.length !== codes.length) throw new Error("a code per leg");
  let total = 0;
  for (const [i, leg] of legs.entries()) {
    const value = reading(byCode[codes[i]!]?.[field]);
    if (value === null) return null;
    total += leg.sign * (leg.qty ?? 1) * value;
  }
  return Number.isFinite(total) ? total : null;
}

/** A quote field as a figure, or null where it is none. NOT-A-NUMBER is no figure: `Number()` of
 *  text is NaN, and a NaN compares false with everything — so a rule on it was never breached,
 *  never silent and never quarantined, and sat on the watchlist doing nothing for ever. Missing,
 *  it is counted as silence and quarantined after `QUARANTINE_AFTER_SILENT_SWEEPS` like any other
 *  figure that does not arrive. Infinity likewise: no market quotes one; and a flag, which `Number`
 *  reads as 1 or 0. */
function reading(value: unknown): number | null {
  // a flag is not a figure either, though `Number(true)` is 1: `suspension` would read as one
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function monitorValue(monitor: Monitor, byCode: ByCode): number | null {
  if (!monitor.legs || monitor.legs.length === 0) {
    return reading(byCode[monitor.code]?.[monitor.field]);
  }
  return comboFieldSum(monitor, byCode, monitor.field);
}

/** Python's round() to a whole number: half to even, decided on the stored double. */
function pyRoundToInt(value: number): number {
  const floor = Math.floor(value);
  // exact for anything under 2^52, which a percentage is; and a non-tie needs no even rule
  if (value - floor !== 0.5) return Math.round(value);
  return floor % 2 === 0 ? floor : floor + 1;
}

/** How far a value has travelled toward its threshold, 0-100.
 *
 *  Null where the journey has no honest baseline to fill from — a signed negative threshold the
 *  value must cross from the other side. A figure that sometimes lies is worse than none, the
 *  same reasoning that makes a partly priced combo report nothing rather than a part sum.
 */
export function thresholdFill(
  value: number | null | undefined, threshold: number | null | undefined,
  direction: string, compare: string,
): number | null {
  // `not threshold` in the Python, so a threshold of 0 is excluded as well as a missing one —
  // nothing can be a fraction of zero
  if (value === null || value === undefined || !threshold) return null;
  const metric = compare === "abs" ? Math.abs(value) : value;
  if (metric < 0 || threshold < 0) return null;
  let ratio: number;
  if (direction === "above") ratio = metric / threshold;
  else if (metric > 0) ratio = threshold / metric;
  else return null;
  const scaled = ratio * 100;
  // A NaN reading is not a fill. `monitorValue` runs a quote field through `Number()`, which
  // answers NaN for text, and the NaN then reached the bar's width as "NaN%" and the Python's
  // `round()` as a ValueError. No figure is the honest answer, and it is the one both languages
  // can give (review 2026-11-01). Infinity still clamps, as it always did.
  if (Number.isNaN(scaled)) return null;
  if (!Number.isFinite(scaled)) return scaled > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, pyRoundToInt(scaled)));
}

/** Why a threshold cannot be compared that way, or null — the FAULT, not the sentence.
 *
 *  Both halves follow from the alarm flipping truthfully AT the threshold, with no value hysteresis
 *  (CLAUDE.md): a non-positive absolute threshold would be breached by everything, and a signed
 *  threshold of zero is a band of zero width that a value can sit exactly on.
 *
 *  It answers with the fault rather than a message because three surfaces word it three ways — the
 *  API long, the PATCH route short, the bot longer still because it is read without the form that
 *  produced it. Before this the RULE was written out three times as well, twice under the same name
 *  `thresholdError` with its two arguments in opposite orders. The wordings stay at the edges; the
 *  rule lives here, beside `isBreached`, which is the predicate it protects.
 */
export type ThresholdFault = "abs-not-positive" | "signed-zero";

export function thresholdFault(compare: string, threshold: number): ThresholdFault | null {
  if (compare === "abs" && threshold <= 0) return "abs-not-positive";
  if (compare === "signed" && threshold === 0) return "signed-zero";
  return null;
}

/** How far off a threshold a figure may be held and still be AT it (#580): half of the eighth decimal
 *  place, where `exitLevels` compares a cost with its Levels. The deepest spread there is, ten of each of
 *  eight legs, carries some seventy times less float noise, and a mid's own step is millions of times
 *  more. Only a spread's TURNOVER can carry more noise than this, its legs in tens of millions with
 *  cents, and such a rule can still miss an exact hit. */
const NOISE = 5e-9;
/** And never more than this share of the threshold itself, so one as small as 0.000000001 is still
 *  told from nothing at all, which eight places alone would call equal to it. */
const NOISE_SHARE = 1e-6;

/** The figure as the rule compares it — its magnitude under abs, as it stands under signed — and the
 *  threshold itself where the two differ by float noise alone. A spread's figure is a sum of mids, and
 *  a mid a sum too: 4.60 − 0.40 is held as 4.199999999999999, and it is AT 4.20. The one place that
 *  noise is dropped, so `isBreached` and `thresholdDistance` cannot answer apart, and nothing that reads
 *  them needs a tolerance of its own. Not a value band: it is far under any step a price takes, and far
 *  finer than any Greek is shown or typed to. */
function compared(value: number, threshold: number, compare: string): number {
  const metric = compare === "signed" ? value : Math.abs(value);
  const noise = Math.min(NOISE, Math.abs(threshold) * NOISE_SHARE);
  return Math.abs(metric - threshold) <= noise ? threshold : metric;
}

/** Whether a value has breached its threshold.
 *
 *  abs mode compares magnitude; signed compares the raw value (negative thresholds legal). The
 *  flag flips truthfully AT the exact threshold, whatever float noise the figure carries
 *  (`compared`) — message flapping is prevented by the per-monitor alarm cooldown, never by a
 *  value band.
 */
export function isBreached(
  value: number, threshold: number, direction: string, compare: string,
): boolean {
  const metric = compared(value, threshold, compare);
  // anything that is not "below" is above, matching the Python's `direction != "below"`
  return direction === "below" ? metric <= threshold : metric >= threshold;
}

/** How far the watched figure still has to move to breach, in the field's own units — what a
 *  rule's sentence says after "now": "value ≥ 6.01 — now 2.00, 4.01 away" (ADR 0023).
 *
 *  `isBreached` said as a number, read exactly as it reads the figure: magnitude under abs, the
 *  raw value under signed, and anything not "below" taken as above. So the distance is at or below
 *  zero EXACTLY when `isBreached` is true — at the threshold itself too, where it is 0, never a sliver
 *  of float noise nor −0, and the bell rings — and past the threshold it is negative by how far past.
 *  Anywhere else it is the plain difference, unrounded. A client never compares it to anything but zero
 *  to say which side it is on, and needs no second definition of a breach.
 *
 *  Null where there is no figure to measure: no reading, or a NaN one (a quote field that is not a
 *  number, through `monitorValue`), or a NaN threshold. No figure is the honest answer, as it is
 *  for `thresholdFill`, and it keeps the invariant: `isBreached` is false for a NaN too. Null as well
 *  for an infinite figure at the same infinite threshold, which is breached: no door takes such a
 *  threshold, and `monitorValue` gives no such figure.
 */
export function thresholdDistance(
  value: number | null | undefined, threshold: number, direction: string, compare: string,
): number | null {
  if (value === null || value === undefined) return null;
  const metric = compared(value, threshold, compare);
  const distance = direction === "below" ? metric - threshold : threshold - metric;
  return Number.isNaN(distance) ? null : distance;
}
