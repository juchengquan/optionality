/** The golden cases' INPUTS, written by hand (ADR 0014).
 *
 *  Outputs are never written here: `build.ts` computes them by calling the TypeScript, which is
 *  canonical, and `testdata/golden/*.json` is what that produces. A domain change therefore changes the
 *  expected outputs, `make check-cases` (and cases.test.ts) fail until they are regenerated, and
 *  the regenerated cases turn the Python red until it is ported.
 *
 *  Each case is positional arguments, exactly as the function takes them. The ones that look
 *  arbitrary are there on purpose: every `.5` is a rounding boundary where JavaScript and Python
 *  disagree, and the TypeScript itself rounds three ways (`Math.round` in exit and expiry, Python's
 *  half-to-even in thresholdFill, `toFixed` in round4).
 */
import type { AgentHolding, AgentRule, AlarmPolicy, AlarmState, RuleShape } from "../domain/alarm.ts";
import { buildSpxCode } from "../domain/contract.ts";
import type { ExitPolicy } from "../domain/exit.ts";
import type { Monitor } from "../domain/monitor.ts";
import type { ByCode, Position } from "../domain/position.ts";
import type { PacedSample, VolSample } from "../domain/vol.ts";

export interface CaseInput {
  fn: string;
  name: string;
  args: unknown[];
}

const EXP = "2026-11-20";
const code = (type: "CALL" | "PUT", strike: number) => buildSpxCode(EXP, type, strike);
const LP = code("PUT", 6450), SP = code("PUT", 6500), SC = code("CALL", 7100), LC = code("CALL", 7150);

/** US.SPY as the live gateway gave it on 2026-11-02, trimmed to the fields a Reference reads.
 *
 *  Kept whole-ish because the measurement is the point: the last trade and the previous close are
 *  the same number, which is what a stale last LOOKS like, and the mid is three points away from
 *  both (ADR 0018).
 */
const spy = {
  code: "US.SPY", name: "SPDR S&P 500 ETF Trust",
  bid_price: 758.7, ask_price: 758.76, mid_price: 758.73,
  last_price: 755.72, prev_close_price: 755.72,
};

/** an iron condor: long and short puts, short and long calls */
const condor: Position & { id: string } = {
  id: "p1", name: "1120_IC", strike_date: EXP, contracts: 2, entry: 3.0, strategy: "iron condor",
  opened_at: "2026-10-06",
  legs: [
    { side: "long", option_type: "PUT", strike: 6450 },
    { side: "short", option_type: "PUT", strike: 6500 },
    { side: "short", option_type: "CALL", strike: 7100 },
    { side: "long", option_type: "CALL", strike: 7150 },
  ],
};
/** the call spread and the put spread of the same condor, held as two Positions (ADR 0004) */
const callSpread: Position & { id: string } = {
  id: "p2", name: "1120_CS", strike_date: EXP, contracts: 1, entry: 1.4,
  legs: [{ side: "short", option_type: "CALL", strike: 7100 }, { side: "long", option_type: "CALL", strike: 7150 }],
};
const putSpread: Position & { id: string } = {
  id: "p3", name: "1120_PS", strike_date: EXP, contracts: 1, entry: 1.6,
  legs: [{ side: "short", option_type: "PUT", strike: 6500 }, { side: "long", option_type: "PUT", strike: 6450 }],
};
/** a lone long put, whose debit is recorded as a NEGATIVE entry */
const longPut: Position & { id: string } = {
  id: "p4", name: "1120_P6000", strike_date: EXP, contracts: 1, entry: -5.0,
  legs: [{ side: "long", option_type: "PUT", strike: 6000 }],
};
const noEntry: Position = { ...condor, entry: null };

const q = (mid: number, delta: number, extra: Record<string, unknown> = {}) => ({
  mid_price: mid, option_delta: delta, option_gamma: 0.001, option_theta: -0.4,
  option_vega: 2.5, option_implied_volatility: 18.5, option_contract_size: 100, ...extra,
});
const quotes: ByCode = {
  [LP]: q(1.5, -0.08), [SP]: q(3.0, -0.15, { option_vega: 3.1 }),
  [SC]: q(5.0, 0.18, { option_vega: 3.4 }), [LC]: q(2.0, 0.1),
  [code("PUT", 6000)]: q(8.0, -0.02),
};
const missingShortPut: ByCode = Object.fromEntries(Object.entries(quotes).filter(([c]) => c !== SP));
const unreadableVega: ByCode = { ...quotes, [SC]: { ...quotes[SC], option_vega: "n/a" } };

const combo: Monitor = {
  code: "1120_IC", strike_date: EXP, option_type: "CMB", strike: 0, field: "mid_price",
  threshold: 2.5, direction: "above", compare: "abs",
  legs: [
    { sign: 1, option_type: "PUT", strike: 6450 }, { sign: -1, option_type: "PUT", strike: 6500 },
    { sign: -1, option_type: "CALL", strike: 7100 }, { sign: 1, option_type: "CALL", strike: 7150 },
  ],
};
/** a quantity per leg (#351): the condor with its short put held twice over — a 1×2 put ratio
 *  beside a call spread — as a holding and as a rule, priced by the same quotes */
const ratio: Position & { id: string } = {
  ...condor, id: "p4", name: "1120_RATIO",
  legs: condor.legs.map((l) => (l.side === "short" && l.option_type === "PUT" ? { ...l, qty: 2 } : l)),
};
const ratioCombo: Monitor = {
  ...combo, code: "1120_RATIO",
  legs: combo.legs!.map((l) => (l.sign < 0 && l.option_type === "PUT" ? { ...l, qty: 2 } : l)),
};
const single: Monitor = {
  code: SC, strike_date: EXP, option_type: "CALL", strike: 7100, field: "option_delta",
  threshold: 0.3, direction: "above", compare: "abs",
};

/** a contract as moomoo answers it out of hours (#380) — the sides at 0, so no mid — and in the
 *  session; the greeks arrive either way */
const NO_BOOK = { bid_price: 0, ask_price: 0, option_delta: 0.08 };
const BOOK = { bid_price: 10.6, ask_price: 10.9, mid_price: 10.75, option_delta: 0.08 };

const policy: ExitPolicy = { takeFraction: 0.5, stopMultiple: 2, manageByDte: 21 };

/** The alarm decision's own fixtures (ADR 0017).
 *
 *  `now` and the stamps are fixed instants rather than offsets from today: the decision is
 *  entirely about the gap between two times, and a case computed from `new Date()` would be a
 *  different case every day.
 */
const NOW = new Date("2026-11-01T12:00:00Z");

/** Fixtures for domain/degraded.ts. Named with the prefix because `state` and `ago` are already
 *  taken by the alarm cases below and mean something else there. */
const degradedAgo = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const degradedState = (failures: number, since: Date | null, lastNoticeAt: Date | null) =>
  ({ failures, since, lastNoticeAt });
const degradedPolicy_ = { afterFailures: 5, repeatSeconds: 1800 };

/** Fixtures for domain/flapping.ts, which takes TIMESTAMPS rather than a count. */
const flapAgo = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const flapState = (secondsAgo: number[]) =>
  ({ failures: secondsAgo.map(flapAgo), lastNoticeAt: null, announced: false });
const flapPolicy = { windowSeconds: 900, afterFailures: 5, repeatSeconds: 1800 };
const flapNoRepeat = { windowSeconds: 900, afterFailures: 5, repeatSeconds: 0 };
const flapOff = { windowSeconds: 900, afterFailures: 0, repeatSeconds: 1800 };
const flapWide = { windowSeconds: 5400, afterFailures: 2, repeatSeconds: 1800 };
const degradedNoRepeat = { afterFailures: 5, repeatSeconds: 0 };
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);
const state = (triggered: boolean, lastAlarmAt: Date | null): AlarmState => ({ triggered, lastAlarmAt });
/** the service's own defaults: throttle a state change for 15 minutes, re-remind after an hour */
const alarms: AlarmPolicy = { cooldownSeconds: 900, repeatSeconds: 3600 };
const noRepeat: AlarmPolicy = { cooldownSeconds: 900, repeatSeconds: 0 };
/** `direction: "below"` — the wording changes on every branch, which is the point of casing it */
const falling: Monitor = { ...single, direction: "below", threshold: 0.3 };
/** The short form's fixtures (#388): one rule shape, varied a fact at a time. */
const shape = (over: Partial<RuleShape> = {}): RuleShape =>
  ({ field: "option_delta", combo: false, compare: "abs", direction: "above", threshold: 0.2, ...over });
/** a held credit's stop, as the add form posts it: the spread's signed mid at or below minus its cost */
const costStop = shape({ field: "mid_price", combo: true, compare: "signed", direction: "below", threshold: -9.44 });
/** a spread's price rule, as an agent's write leaves it (#456) */
const agentRule = (over: Partial<AgentRule> = {}): AgentRule => ({
  code: "1218-6800", field: "mid_price", combo: true, compare: "abs", direction: "above", threshold: 4.51,
  enabled: true, ...over,
});
/** a put spread an agent records (#458): its long leg given first, as an agent may give it */
const agentHolding = (over: Partial<AgentHolding> = {}): AgentHolding => ({
  name: "dec-condor", strike_date: "2026-12-18",
  legs: [{ side: "long", option_type: "PUT", strike: 6750 }, { side: "short", option_type: "PUT", strike: 6800 }],
  entry: 1.25, contracts: 2, opened_at: "2026-11-19", exit: null, closed_on: null, ...over,
});
/** the same holding, closed */
const agentClosed = agentHolding({ exit: 0.4, closed_on: "2026-11-18" });
/** the expiring rule the expiry notices name */
const expiring = shape({ threshold: 0.3 });

const sample = (observed_on: string, dte: number, iv: number[], vega: number[]): VolSample => ({
  observed_on, dte,
  legs_iv: Object.fromEntries([LP, SP, SC, LC].map((c, i) => [c, iv[i]!])),
  legs_vega: Object.fromEntries([LP, SP, SC, LC].map((c, i) => [c, vega[i]!])),
});
const chain = [
  sample("2026-10-06", 45, [20, 19, 12, 11.5], [2.0, 3.0, 3.2, 2.4]),
  sample("2026-10-07", 44, [20.5, 19.6, 12.4, 11.8], [2.0, 3.1, 3.3, 2.4]),
  sample("2026-10-08", 43, [19.8, 18.7, 11.9, 11.2], [1.9, 3.0, 3.2, 2.3]),
];
/** the same days with each close's Cost to close, as the vol route reads them (#333) */
const paced = chain.map((s, i): PacedSample =>
  ({ ...s, cost_to_close: [3.0, 3.05, 2.91][i]!, observed_at: `${s.observed_on} 20:00:00` }));
/** after every one of those days' hours: each row is that day's close */
const paceLater = new Date("2026-10-20T15:00:00Z");
/** the last row's own day, while its hours still run: 15:00 New York on 8 Oct */
const paceInHours = new Date("2026-10-08T19:00:00Z");
/** the last row with its readings' vegas netting to 2.8e-17, which display precision calls zero */
const cancelling = (s: PacedSample): PacedSample =>
  ({ ...s, legs_vega: { [LP]: 0.2, [SP]: 0.1, [SC]: 0.3, [LC]: 0.2 } });

const at = (iso: string) => new Date(iso);
/** A day's vol readings for `takesSample`: both maps, or one withheld. */
const WHOLE = { legs_iv: '{"a":14.5}', legs_vega: '{"a":4.25}', cost_to_close: 3.05 };
const NO_VEGA = { legs_iv: '{"a":14.5}', legs_vega: null, cost_to_close: 3.05 };
const NO_IV = { legs_iv: null, legs_vega: '{"a":4.25}', cost_to_close: 3.05 };
/** a sweep with no two-sided quote for a leg — moomoo's 0/0 out of hours — that still read the vol */
const NO_COST = { legs_iv: '{"a":14.5}', legs_vega: '{"a":4.25}', cost_to_close: null };
/** A stored day's row for 9 November 2026 (EST), by when it was observed. */
const PROVISIONAL = { ...WHOLE, observed_at: "2026-11-09 05:05:00.000000" }; // 00:05, before the open
const IN_HOURS = { ...WHOLE, observed_at: "2026-11-09 16:00:00.000000" }; // 11:00
const POST_CLOSE = { ...WHOLE, observed_at: "2026-11-10 01:30:00.000000" }; // 20:30
const LEGACY = { ...WHOLE, observed_at: null }; // written before observed_at existed
/** A holding's rows across a week's end (#380), as `closeSample` reads them: Thursday's and
 *  Friday's closes, observed at 16:14 New York (EST), and Saturday's row filled after New York's
 *  midnight with no price — moomoo's 0/0 — and its vol. */
const THU_CLOSE = { observed_on: "2026-11-12", observed_at: "2026-11-12 21:14:58.100000", cost_to_close: 4.4 };
const FRI_CLOSE = { observed_on: "2026-11-13", observed_at: "2026-11-13 21:14:59.561000", cost_to_close: 3.05 };
const SAT_FILL = { observed_on: "2026-11-14", observed_at: "2026-11-14 05:00:12.407000", cost_to_close: null };
/** a later day's reading taken after the close (20:30 New York), and a fill before the open */
const SAT_EVENING = { observed_on: "2026-11-14", observed_at: "2026-11-15 01:30:00.000000", cost_to_close: 3.4 };
const FRI_EVENING = { observed_on: "2026-11-13", observed_at: "2026-11-14 01:30:00.000000", cost_to_close: 3.2 };
const THU_EARLY = { observed_on: "2026-11-12", observed_at: "2026-11-12 10:00:00.000000", cost_to_close: 3.6 };
/** the rows the service priced overnight before #416: Sunday 20:15:07 New York, the first sweep of
 *  Monday's GTH, and Monday 00:00; and a Curb price, Friday 16:40 */
const SUN_GTH = { observed_on: "2026-11-15", observed_at: "2026-11-16 01:15:07.004000", cost_to_close: 3.4 };
const MON_GTH = { observed_on: "2026-11-16", observed_at: "2026-11-16 05:00:06.363000", cost_to_close: 3.05 };
const FRI_CURB = { observed_on: "2026-11-13", observed_at: "2026-11-13 21:40:00.000000", cost_to_close: 3.0 };

export const INPUTS: Record<string, CaseInput[]> = {
  contract: [
    { fn: "normalizeStrikeDate", name: "dashed stays dashed", args: ["2026-11-20"] },
    { fn: "normalizeStrikeDate", name: "compact becomes dashed", args: ["20261120"] },
    { fn: "normalizeStrikeDate", name: "an impossible date is refused", args: ["2026-13-45"] },
    { fn: "normalizeStrikeDate", name: "a date with a time after it", args: ["2026-11-20T00:00"] },
    // JavaScript's \d is 0-9 alone; Python's matches every Unicode decimal digit. These hold the
    // port to the TypeScript's refusal (found porting the Python backend's request schemas).
    { fn: "normalizeStrikeDate", name: "Arabic-Indic digits are not a date", args: ["\u0662\u0660\u0662\u0666-\u0661\u0662-\u0661\u0668"] },
    { fn: "normalizeStrikeDate", name: "full-width digits are not a date", args: ["\uff12\uff10\uff12\uff16\uff11\uff12\uff11\uff18"] },
    { fn: "buildSpxCode", name: "a put", args: ["2026-11-20", "PUT", 6500] },
    { fn: "buildSpxCode", name: "a call from a compact date", args: ["20261120", "CALL", 7100] },
    { fn: "buildSpxCode", name: "an end-of-month expiry", args: ["2026-12-31", "PUT", 6000] },
    { fn: "buildSpxCode", name: "an impossible date is refused", args: ["2026-02-30", "PUT", 6000] },
    { fn: "compactStrikeDate", name: "dashed", args: ["2026-11-20"] },
    { fn: "compactStrikeDate", name: "compact", args: ["20261120"] },
    { fn: "compactStrikeDate", name: "an impossible date is refused", args: ["2026-02-30"] },
    { fn: "parseSpxCode", name: "a put", args: ["US.SPXW261120P6500000"] },
    { fn: "parseSpxCode", name: "a call", args: ["US.SPXW261016C7100000"] },
    { fn: "parseSpxCode", name: "a code from somewhere else", args: ["US.WEIRD123"] },
    { fn: "parseSpxCode", name: "a combo's own name", args: ["sep-condor"] },
    { fn: "parseSpxCode", name: "a day that does not exist", args: ["US.SPXW260230P6500000"] },
    { fn: "parseSpxCode", name: "a strike with a leading zero", args: ["US.SPXW261120P06500000"] },
    // anchoring: the TypeScript matches the WHOLE string, and a port that searches inside one
    // would read a code out of surrounding text — which these two are what catch
    { fn: "parseSpxCode", name: "a code with something before it", args: ["XUS.SPXW261120P6500000"] },
    { fn: "parseSpxCode", name: "a code with something after it", args: ["US.SPXW261120P6500000X"] },
    { fn: "parseSpxCode", name: "a code with non-ASCII digits", args: ["US.SPXW\u0662\u0666\u0661\u0661\u0662\u0660P6500000"] },
    { fn: "shortSpxCode", name: "a call", args: ["US.SPXW260918C8100000"] },
    { fn: "shortSpxCode", name: "a name it cannot read", args: ["sep-condor"] },
    { fn: "contractName", name: "an SPXW call, whatever the provider calls it",
      args: ["US.SPXW261030C8100000", "SPXW 261030 8100.00C"] },
    { fn: "contractName", name: "an SPXW put",
      args: ["US.SPXW261218P6800000", "SPXW 261218 6800.00P"] },
    { fn: "contractName", name: "a combo, by its own name", args: ["1218-6800", "1218-6800"] },
    { fn: "contractName", name: "a code from elsewhere, by the provider's name",
      args: ["US.AAPL", "Apple"] },
    { fn: "contractName", name: "a code nearly SPXW is not shortened",
      args: ["US.SPXW261030C8100", "SPXW 261030 8100.00C"] },
    { fn: "expandSpxShort", name: "as the bot prints it", args: ["20260918 C8100"] },
    { fn: "expandSpxShort", name: "as the bot printed it before 2026-11-17", args: ["260918 C8100"] },
    { fn: "expandSpxShort", name: "a year the code's two digits cannot carry", args: ["19260918 C8100"] },
    { fn: "expandSpxShort", name: "a whole year on a day that does not exist", args: ["20260230C8100"] },
    { fn: "expandSpxShort", name: "as a person types it", args: ["260918c8100"] },
    { fn: "expandSpxShort", name: "not the short form at all", args: ["sep-condor"] },
    { fn: "expandSpxShort", name: "a day that does not exist", args: ["260230C8100"] },
    { fn: "expandSpxShort", name: "a short form inside other text", args: ["x260918C8100"] },
    { fn: "expandSpxShort", name: "non-ASCII digits are not a short form", args: ["\u0662\u0666\u0660\u0669\u0661\u0668 C8100"] },
    // what JavaScript's \s strips and Python's does not, and the reverse: a no-break space and a
    // byte-order mark are whitespace to JavaScript; a file separator is whitespace only to Python
    { fn: "expandSpxShort", name: "a no-break space is whitespace", args: ["260918\u00a0C8100"] },
    { fn: "expandSpxShort", name: "a byte-order mark is whitespace", args: ["\ufeff260918 C8100"] },
    { fn: "expandSpxShort", name: "a file separator is not whitespace", args: ["260918\u001cC8100"] },
  ],
  expiry: [
    { fn: "marketDate", name: "one minute before New York's midnight", args: [at("2026-10-17T03:59:00Z")] },
    { fn: "marketDate", name: "New York's midnight", args: [at("2026-10-17T04:00:00Z")] },
    { fn: "marketDate", name: "the morning the clocks go back", args: [at("2026-11-01T05:30:00Z")] },
    { fn: "daysToExpiry", name: "34 days out", args: [EXP, at("2026-10-17T14:00:00Z")] },
    { fn: "daysToExpiry", name: "late evening in New York is still that day", args: [EXP, at("2026-10-18T03:30:00Z")] },
    { fn: "daysToExpiry", name: "expiry day is zero", args: [EXP, at("2026-11-20T15:00:00Z")] },
    { fn: "daysToExpiry", name: "after expiry is negative", args: [EXP, at("2026-11-23T15:00:00Z")] },
    // the hours a day's sample may be taken in: each boundary from both sides, to the millisecond,
    // because the Python reads a microsecond clock and has to land where JavaScript's does
    { fn: "inSampleHours", name: "a millisecond before 09:30", args: [at("2026-11-09T14:29:59.999Z")] },
    { fn: "inSampleHours", name: "09:30 exactly", args: [at("2026-11-09T14:30:00.000Z")] },
    // 16:15 is the options' close, a quarter hour after the stocks', so 16:00 is still inside
    { fn: "inSampleHours", name: "16:00, the stocks' close", args: [at("2026-11-09T21:00:00.000Z")] },
    { fn: "inSampleHours", name: "16:15 exactly", args: [at("2026-11-09T21:15:00.000Z")] },
    { fn: "inSampleHours", name: "a millisecond after 16:15", args: [at("2026-11-09T21:15:00.001Z")] },
    // every calendar day, because the vol chain needs a row for each: these carry the last close
    { fn: "inSampleHours", name: "Saturday noon", args: [at("2026-11-07T17:00:00Z")] },
    { fn: "inSampleHours", name: "Sunday evening, when Global Trading Hours have begun",
      args: [at("2026-11-09T01:30:00Z")] },
    { fn: "inSampleHours", name: "Thanksgiving noon, a holiday with no calendar to say so",
      args: [at("2026-11-26T17:00:00Z")] },
    { fn: "inSampleHours", name: "a half-day after its 13:00 close", args: [at("2026-11-27T19:00:00Z")] },
    // each 2026 clock change, on an instant a fixed offset would get wrong
    { fn: "inSampleHours", name: "09:30 EDT, the Monday after the clocks went forward",
      args: [at("2026-03-09T13:30:00Z")] },
    { fn: "inSampleHours", name: "16:30 EDT, the Friday before the clocks went back",
      args: [at("2026-10-30T20:30:00Z")] },
    { fn: "inSampleHours", name: "09:00 EST, the Monday after the clocks went back",
      args: [at("2026-11-02T14:00:00Z")] },
    // an overnight mark: New York is still on Monday evening while UTC has reached Tuesday
    { fn: "inSampleHours", name: "Monday 23:30 in New York, Tuesday in UTC",
      args: [at("2026-11-10T04:30:00Z")] },
    // what a sweep does with the day's row, branch by branch: Monday 9 November 2026, EST
    { fn: "takesSample", name: "no row, before the open", args: [at("2026-11-09T05:05:00Z"), null, WHOLE] },
    { fn: "takesSample", name: "no row, in the hours", args: [at("2026-11-09T16:00:00Z"), null, WHOLE] },
    { fn: "takesSample", name: "no row, after the close, from a sweep missing a map",
      args: [at("2026-11-10T01:30:00Z"), null, NO_VEGA] },
    { fn: "takesSample", name: "a provisional row, before the open", args: [at("2026-11-09T06:00:00Z"), PROVISIONAL, WHOLE] },
    { fn: "takesSample", name: "a legacy row, before the open", args: [at("2026-11-09T06:00:00Z"), LEGACY, WHOLE] },
    { fn: "takesSample", name: "a provisional row in the hours is restamped, as a weekend's is",
      args: [at("2026-11-09T16:00:00Z"), PROVISIONAL, WHOLE] },
    { fn: "takesSample", name: "a settled row in the hours", args: [at("2026-11-09T16:00:00Z"), IN_HOURS, WHOLE] },
    { fn: "takesSample", name: "a legacy row in the hours", args: [at("2026-11-09T16:00:00Z"), LEGACY, WHOLE] },
    { fn: "takesSample", name: "a provisional row after the close is replaced: a missed session",
      args: [at("2026-11-10T01:30:00Z"), PROVISIONAL, WHOLE] },
    { fn: "takesSample", name: "a complete provisional row is not traded for readings without a vega",
      args: [at("2026-11-10T01:30:00Z"), PROVISIONAL, NO_VEGA] },
    { fn: "takesSample", name: "an incomplete provisional row is replaced whatever the readings",
      args: [at("2026-11-10T01:30:00Z"), { ...PROVISIONAL, ...NO_VEGA }, NO_IV] },
    { fn: "takesSample", name: "a row settled in the hours, after the close", args: [at("2026-11-10T01:30:00Z"), IN_HOURS, WHOLE] },
    { fn: "takesSample", name: "a row settled after the close, up to midnight",
      args: [at("2026-11-10T04:59:59Z"), POST_CLOSE, WHOLE] },
    { fn: "takesSample", name: "a legacy row, after the close", args: [at("2026-11-10T01:30:00Z"), LEGACY, WHOLE] },
    { fn: "takesSample", name: "a settled row without its vega, completed after the close",
      args: [at("2026-11-10T01:30:00Z"), { ...IN_HOURS, ...NO_VEGA }, WHOLE] },
    { fn: "takesSample", name: "a legacy row without its IV, completed after the close",
      args: [at("2026-11-10T01:30:00Z"), { ...LEGACY, ...NO_IV }, WHOLE] },
    { fn: "takesSample", name: "a sweep that would trade one missing map for another",
      args: [at("2026-11-10T01:30:00Z"), { ...IN_HOURS, ...NO_VEGA }, NO_IV] },
    { fn: "takesSample", name: "a millisecond after 16:15, over a settled row",
      args: [at("2026-11-09T21:15:00.001Z"), IN_HOURS, WHOLE] },
    // an empty Cost to close (#380): it fills a day, and never replaces a stored cost at any hour
    { fn: "takesSample", name: "no row, a sweep with no cost still fills the day for its vol",
      args: [at("2026-11-10T01:30:00Z"), null, NO_COST] },
    { fn: "takesSample", name: "an empty cost never replaces a settled cost in the hours",
      args: [at("2026-11-09T16:00:00Z"), IN_HOURS, NO_COST] },
    { fn: "takesSample", name: "an empty cost never replaces a provisional cost in the hours",
      args: [at("2026-11-09T16:00:00Z"), PROVISIONAL, NO_COST] },
    { fn: "takesSample", name: "an empty cost never replaces a provisional cost after the close",
      args: [at("2026-11-10T01:30:00Z"), PROVISIONAL, NO_COST] },
    { fn: "takesSample", name: "an empty cost never completes a row that has a cost",
      args: [at("2026-11-10T01:30:00Z"), { ...IN_HOURS, ...NO_VEGA }, NO_COST] },
    { fn: "takesSample", name: "a costless fill in the hours is restamped, as a weekend's is",
      args: [at("2026-11-09T16:00:00Z"), { ...PROVISIONAL, ...NO_COST }, NO_COST] },
    { fn: "takesSample", name: "a costless row is given its cost in the hours",
      args: [at("2026-11-09T16:00:00Z"), { ...IN_HOURS, ...NO_COST }, WHOLE] },
    { fn: "takesSample", name: "a costless settled row is completed after the close by a whole reading",
      args: [at("2026-11-10T01:30:00Z"), { ...IN_HOURS, ...NO_COST }, WHOLE] },
    { fn: "takesSample", name: "and is not rewritten by another costless one",
      args: [at("2026-11-10T01:30:00Z"), { ...IN_HOURS, ...NO_COST }, NO_COST] },
    // provisional is read on New York's clock: under EDT, 13:29:59Z is before the open, 13:30Z is it
    { fn: "takesSample", name: "observed at 09:29:59 EDT is provisional",
      args: [at("2026-10-01T15:00:00Z"), { ...WHOLE, observed_at: "2026-10-01 13:29:59.000000" }, WHOLE] },
    { fn: "takesSample", name: "observed at 09:30 EDT is settled",
      args: [at("2026-10-01T15:00:00Z"), { ...WHOLE, observed_at: "2026-10-01 13:30:00.000000" }, WHOLE] },
    // what a chart of the samples marks a stored row as: each boundary from both sides, as stored
    { fn: "sampleTiming", name: "a row from before observed_at existed", args: [null] },
    { fn: "sampleTiming", name: "observed just after midnight, a fill", args: ["2026-11-09 05:05:00.000000"] },
    { fn: "sampleTiming", name: "observed a millisecond before 09:30", args: ["2026-11-09 14:29:59.999000"] },
    { fn: "sampleTiming", name: "observed at 09:30 exactly", args: ["2026-11-09 14:30:00.000000"] },
    { fn: "sampleTiming", name: "observed at 16:15 exactly", args: ["2026-11-09 21:15:00.000000"] },
    { fn: "sampleTiming", name: "observed a millisecond after 16:15", args: ["2026-11-09 21:15:00.001000"] },
    { fn: "sampleTiming", name: "observed at 23:30 in New York, Tuesday in UTC",
      args: ["2026-11-10 04:30:00.000000"] },
    { fn: "sampleTiming", name: "observed at 09:29:59 EDT", args: ["2026-10-01 13:29:59.000000"] },
    { fn: "sampleTiming", name: "observed at 09:30 EDT", args: ["2026-10-01 13:30:00.000000"] },
    // a sub-millisecond stamp: the database spells microseconds, an instant holds milliseconds
    { fn: "sampleTiming", name: "observed 16:15:00.000999, truncated to the millisecond",
      args: ["2026-11-09 21:15:00.000999"] },
    // a stamp it cannot read is a row nobody timed: a corrupt row costs its own figure (#295)
    { fn: "sampleTiming", name: "an instant spelled with a T and a Z", args: ["2026-11-09T21:00:00Z"] },
    { fn: "sampleTiming", name: "the stored spelling with a Z after it", args: ["2026-11-09 21:00:00.000000Z"] },
    { fn: "sampleTiming", name: "no time at all", args: ["not a time"] },
    { fn: "sampleTiming", name: "a day that does not exist", args: ["2026-02-30 15:00:00.000000"] },
    { fn: "sampleTiming", name: "24:00, which a JavaScript Date reads as the next midnight",
      args: ["2026-11-09 24:00:00.000000"] },
    { fn: "sampleTiming", name: "a two-digit year, which Date.UTC reads as the 1900s", args: ["0050-11-09 21:00:00"] },
    { fn: "sampleTiming", name: "no fraction", args: ["2026-11-09 21:00:00"] },
    // New York's session (#380): the sample hours' edges, Monday to Friday only
    { fn: "inSession", name: "a millisecond before 09:30 on a Monday", args: [at("2026-11-09T14:29:59.999Z")] },
    { fn: "inSession", name: "09:30 exactly on a Monday", args: [at("2026-11-09T14:30:00.000Z")] },
    { fn: "inSession", name: "16:15 exactly on a Monday", args: [at("2026-11-09T21:15:00.000Z")] },
    { fn: "inSession", name: "a millisecond after 16:15 on a Monday", args: [at("2026-11-09T21:15:00.001Z")] },
    { fn: "inSession", name: "Friday 16:00, before the options' close", args: [at("2026-11-13T21:00:00Z")] },
    { fn: "inSession", name: "Saturday noon, in the sample hours and out of session",
      args: [at("2026-11-07T17:00:00Z")] },
    { fn: "inSession", name: "Sunday noon", args: [at("2026-11-08T17:00:00Z")] },
    { fn: "inSession", name: "Friday 23:30 in New York, Saturday in UTC", args: [at("2026-11-14T04:30:00Z")] },
    { fn: "inSession", name: "Sunday 19:30 in New York, Monday in UTC", args: [at("2026-11-09T00:30:00Z")] },
    { fn: "inSession", name: "09:30 EDT, the Monday after the clocks went forward", args: [at("2026-03-09T13:30:00Z")] },
    { fn: "inSession", name: "Thanksgiving noon, a holiday nothing detects", args: [at("2026-11-26T17:00:00Z")] },
    // the row a holding is valued from outside the session (#380, F6)
    { fn: "closeSample", name: "the latest close with a cost, past a costless weekend row",
      args: [[THU_CLOSE, FRI_CLOSE, SAT_FILL]] },
    { fn: "closeSample", name: "the latest by its day, whatever order the rows come in",
      args: [[SAT_FILL, FRI_CLOSE, THU_CLOSE]] },
    { fn: "closeSample", name: "an earlier close before a later reading after the close",
      args: [[FRI_CLOSE, SAT_EVENING]] },
    { fn: "closeSample", name: "no row of any other timing, where no close has a cost (#416)",
      args: [[THU_EARLY, FRI_EVENING, SAT_FILL]] },
    { fn: "closeSample", name: "a row with no stamp is no close (#416)",
      args: [[FRI_CLOSE, { ...SAT_FILL, observed_at: null, cost_to_close: 2.9 }]] },
    { fn: "closeSample", name: "a row with no stamp alone values nothing (#416)",
      args: [[{ ...SAT_FILL, observed_at: null, cost_to_close: 2.9 }]] },
    { fn: "closeSample", name: "an overnight (GTH) price is never the close, though it is the latest (#416)",
      args: [[FRI_CLOSE, SUN_GTH, MON_GTH]] },
    { fn: "closeSample", name: "overnight prices alone value nothing (#416)", args: [[SUN_GTH, MON_GTH]] },
    { fn: "closeSample", name: "a Curb price is never the close (#416)", args: [[THU_CLOSE, FRI_CURB]] },
    { fn: "closeSample", name: "a costed Saturday noon row is no close, and loses to Friday's",
      args: [[FRI_CLOSE, { ...SAT_FILL, observed_at: "2026-11-14 17:00:00.000000", cost_to_close: 3.1 }]] },
    { fn: "closeSample", name: "a costed Saturday noon row is never a close, even alone",
      args: [[THU_EARLY, { ...SAT_FILL, observed_at: "2026-11-14 17:00:00.000000", cost_to_close: 3.1 }]] },
    { fn: "closeSample", name: "no row with a cost", args: [[SAT_FILL]] },
    // what that row is said to be: a close only by the session closeSample asks (#387)
    { fn: "valuedTiming", name: "Friday's close", args: [FRI_CLOSE.observed_at] },
    { fn: "valuedTiming", name: "a Saturday noon row is no close", args: ["2026-11-14 17:00:00.000000"] },
    { fn: "valuedTiming", name: "a Sunday row at 16:15 exactly", args: ["2026-11-15 21:15:00.000000"] },
    { fn: "valuedTiming", name: "Thanksgiving noon, a holiday nothing detects", args: ["2026-11-26 17:00:00.000000"] },
    { fn: "valuedTiming", name: "a reading after Friday's close", args: [FRI_EVENING.observed_at] },
    { fn: "valuedTiming", name: "a Saturday fill just after midnight is the weekend's", args: [SAT_FILL.observed_at] },
    { fn: "valuedTiming", name: "Saturday 20:00 is the weekend's, not after a close", args: ["2026-11-15 01:00:00.000000"] },
    { fn: "valuedTiming", name: "the last millisecond of Sunday", args: ["2026-11-16 04:59:59.999000"] },
    { fn: "valuedTiming", name: "Monday's first millisecond, before the open", args: ["2026-11-16 05:00:00.000000"] },
    { fn: "valuedTiming", name: "no stamp", args: [null] },
    { fn: "valuedTiming", name: "a stamp it cannot read", args: ["2026-11-14T17:00:00Z"] },
    { fn: "closeSample", name: "no rows", args: [[]] },
    // whether a whole weekday session has closed since a day: what bounds the manage-by wait
    { fn: "sessionClosedSince", name: "the same Monday, before its close", args: ["2026-11-09", at("2026-11-09T21:15:00.000Z")] },
    { fn: "sessionClosedSince", name: "the same Monday, a millisecond after its close",
      args: ["2026-11-09", at("2026-11-09T21:15:00.001Z")] },
    { fn: "sessionClosedSince", name: "since Saturday, by Monday noon", args: ["2026-11-14", at("2026-11-16T17:00:00Z")] },
    { fn: "sessionClosedSince", name: "since Saturday, by Monday after the close", args: ["2026-11-14", at("2026-11-16T22:00:00Z")] },
    { fn: "sessionClosedSince", name: "since Friday, by Saturday midnight", args: ["2026-11-13", at("2026-11-14T05:00:15Z")] },
    { fn: "sessionClosedSince", name: "a day still to come", args: ["2026-11-20", at("2026-11-16T22:00:00Z")] },
    // ...counting only the sessions that opened after the holding was recorded
    { fn: "sessionClosedSince", name: "recorded that Monday evening, by Tuesday midnight: no session yet",
      args: ["2026-11-16", at("2026-11-17T05:00:15Z"), at("2026-11-16T23:30:00Z")] },
    { fn: "sessionClosedSince", name: "recorded that Monday evening, by Tuesday after the close",
      args: ["2026-11-16", at("2026-11-17T21:15:00.001Z"), at("2026-11-16T23:30:00Z")] },
    { fn: "sessionClosedSince", name: "recorded that Monday at its open, by its close",
      args: ["2026-11-16", at("2026-11-16T21:15:00.001Z"), at("2026-11-16T14:30:00Z")] },
    { fn: "sessionClosedSince", name: "recorded that Monday a minute after its open, by its close",
      args: ["2026-11-16", at("2026-11-16T21:15:00.001Z"), at("2026-11-16T14:31:00Z")] },
    { fn: "sessionClosedSince", name: "recorded Friday evening, by Monday noon",
      args: ["2026-11-13", at("2026-11-16T17:00:00Z"), at("2026-11-13T23:00:00Z")] },
    { fn: "sessionClosedSince", name: "recorded long before the day, which governs",
      args: ["2026-11-16", at("2026-11-16T21:15:00.001Z"), at("2026-11-02T14:30:00Z")] },
    { fn: "sessionClosedSince", name: "no record of when", args: ["2026-11-09", at("2026-11-09T21:15:00.001Z"), null] },
    { fn: "valuesFromClose", name: "in the session, live whatever is stored",
      args: [at("2026-11-13T21:15:00.000Z"), false, [THU_CLOSE, FRI_CLOSE]] },
    { fn: "valuesFromClose", name: "a millisecond after the close, in the Curb, unquoted: the close",
      args: [at("2026-11-13T21:15:00.001Z"), false, [THU_CLOSE, FRI_CLOSE]] },
    { fn: "valuesFromClose", name: "in the Curb, quoted: live (#416)",
      args: [at("2026-11-13T21:40:00Z"), true, [THU_CLOSE, FRI_CLOSE]] },
    { fn: "valuesFromClose", name: "Friday 17:30, quoted: the close, nothing trades",
      args: [at("2026-11-13T22:30:00Z"), true, [THU_CLOSE, FRI_CLOSE]] },
    { fn: "valuesFromClose", name: "Saturday noon, Friday's close past Saturday's costless row",
      args: [at("2026-11-14T17:00:00Z"), true, [THU_CLOSE, FRI_CLOSE, SAT_FILL]] },
    { fn: "valuesFromClose", name: "Sunday 20:15, overnight, quoted: live (#416)",
      args: [at("2026-11-16T01:15:00Z"), true, [FRI_CLOSE, SAT_FILL]] },
    { fn: "valuesFromClose", name: "Monday 00:00, overnight, a leg unquoted: Friday's close, never a GTH row (#416)",
      args: [at("2026-11-16T05:00:00Z"), false, [FRI_CLOSE, SAT_FILL, SUN_GTH]] },
    { fn: "valuesFromClose", name: "Monday 09:27, between GTH and the open, quoted: Friday's close",
      args: [at("2026-11-16T14:27:00Z"), true, [FRI_CLOSE, SAT_FILL]] },
    { fn: "valuesFromClose", name: "out of session with no row that has a cost, live",
      args: [at("2026-11-14T17:00:00Z"), false, [SAT_FILL]] },
    // which of SPX options' sessions the clock is in (#416): Cboe's hours, New York's clock
    { fn: "marketPhase", name: "Monday 09:24:59.999, GTH's last moment", args: [at("2026-11-09T14:24:59.999Z")] },
    { fn: "marketPhase", name: "Monday 09:25, GTH's end", args: [at("2026-11-09T14:25:00.000Z")] },
    { fn: "marketPhase", name: "Monday 09:29:59.999", args: [at("2026-11-09T14:29:59.999Z")] },
    { fn: "marketPhase", name: "Monday 09:30, the open", args: [at("2026-11-09T14:30:00.000Z")] },
    { fn: "marketPhase", name: "Monday 16:15, the options' close", args: [at("2026-11-09T21:15:00.000Z")] },
    { fn: "marketPhase", name: "a millisecond after 16:15, the Curb", args: [at("2026-11-09T21:15:00.001Z")] },
    { fn: "marketPhase", name: "the Curb's last moment", args: [at("2026-11-09T21:59:59.999Z")] },
    { fn: "marketPhase", name: "Monday 17:00, the Curb's end", args: [at("2026-11-09T22:00:00.000Z")] },
    { fn: "marketPhase", name: "Monday 20:14:59.999", args: [at("2026-11-10T01:14:59.999Z")] },
    { fn: "marketPhase", name: "Monday 20:15, Tuesday's GTH", args: [at("2026-11-10T01:15:00.000Z")] },
    { fn: "marketPhase", name: "Friday 20:15, no GTH into a Saturday", args: [at("2026-11-14T01:15:00.000Z")] },
    { fn: "marketPhase", name: "Saturday noon", args: [at("2026-11-14T17:00:00.000Z")] },
    { fn: "marketPhase", name: "Sunday 16:40, no Curb on a Sunday", args: [at("2026-11-15T21:40:00.000Z")] },
    { fn: "marketPhase", name: "Sunday 20:14:59.999", args: [at("2026-11-16T01:14:59.999Z")] },
    { fn: "marketPhase", name: "Sunday 20:15 starts Monday's trade date", args: [at("2026-11-16T01:15:00.000Z")] },
    { fn: "marketPhase", name: "Monday 00:00, in GTH", args: [at("2026-11-16T05:00:00.000Z")] },
    { fn: "marketPhase", name: "Sunday 20:15 EDT, the night the clocks went forward", args: [at("2026-03-09T00:15:00.000Z")] },
    { fn: "marketPhase", name: "Sunday 20:15 EST, the night the clocks went back", args: [at("2026-11-02T01:15:00.000Z")] },
    // the price a day's sample may store (#416): a regular session's only
    { fn: "sampledPrice", name: "a regular session's price", args: [at("2026-11-13T21:14:59Z"), 3.05] },
    { fn: "sampledPrice", name: "Sunday 20:15, GTH", args: [at("2026-11-16T01:15:07Z"), 3.4] },
    { fn: "sampledPrice", name: "Monday 00:00, GTH", args: [at("2026-11-16T05:00:06Z"), 3.05] },
    { fn: "sampledPrice", name: "Friday 16:40, the Curb", args: [at("2026-11-13T21:40:00Z"), 3] },
    { fn: "sampledPrice", name: "Saturday noon", args: [at("2026-11-14T17:00:00Z"), 3.1] },
    { fn: "sampledPrice", name: "no price in the session", args: [at("2026-11-13T20:00:00Z"), null] },
    // whether a stored row's price is a regular session's (#416)
    { fn: "takenInSession", name: "Friday's close", args: [FRI_CLOSE.observed_at] },
    { fn: "takenInSession", name: "Sunday 20:15, GTH", args: [SUN_GTH.observed_at] },
    { fn: "takenInSession", name: "Friday 16:40, the Curb", args: [FRI_CURB.observed_at] },
    { fn: "takenInSession", name: "Saturday noon", args: ["2026-11-14 17:00:00.000000"] },
    { fn: "takenInSession", name: "no stamp", args: [null] },
    { fn: "takenInSession", name: "a stamp it cannot read", args: ["2026-11-13T21:14:59Z"] },
  ],
  timefmt: [
    { fn: "displayTime", name: "in Singapore", args: [at("2026-10-17T05:26:06Z"), "Asia/Singapore"] },
    // the zone left off, which no case did until now. "" is not UTC: it means the RUNNING
    // machine's zone, and both suites pin TZ for exactly that reason — the library's vitest config
    // sets TZ=UTC so a date test reads the same anywhere
    { fn: "displayTime", name: "no zone given, so the machine's own",
      args: [at("2026-10-17T05:26:06Z")] },
    { fn: "displayTimeShort", name: "no zone given, so the machine's own",
      args: [at("2026-10-17T05:26:06Z")] },
    { fn: "displayTime", name: "in New York, daylight time", args: [at("2026-10-17T05:26:06Z"), "America/New_York"] },
    { fn: "displayTime", name: "in New York, standard time", args: [at("2026-11-17T05:26:06Z"), "America/New_York"] },
    { fn: "displayTime", name: "in UTC", args: [at("2026-10-17T05:26:06Z"), "UTC"] },
    { fn: "displayTime", name: "nothing to show", args: [null, "Asia/Singapore"] },
    { fn: "displayTimeShort", name: "short, in Singapore", args: [at("2026-10-17T05:26:06Z"), "Asia/Singapore"] },
    // The zones where ICU and tzdata name the zone the SAME way, so the port can be held to them
    // exactly. Every other zone is in testdata/zone-abbreviations.json and cannot be a case here:
    // this is the one function whose output legitimately differs, and no tolerance belongs in a
    // mechanism built on having none. Singapore above was the only row for a year, and it agrees —
    // so the port could have drifted anywhere outside it.
    { fn: "displayTimeShort", name: "short, in New York, standard time", args: [at("2026-01-15T12:00:00Z"), "America/New_York"] },
    { fn: "displayTimeShort", name: "short, in New York, daylight time", args: [at("2026-07-15T12:00:00Z"), "America/New_York"] },
    { fn: "displayTimeShort", name: "short, in UTC", args: [at("2026-01-15T12:00:00Z"), "UTC"] },
    // a 45-minute offset, which is what holds the four-digit +0545 spelling rather than +05
    { fn: "displayTimeShort", name: "short, on a three-quarter-hour offset", args: [at("2026-01-15T12:00:00Z"), "Asia/Kathmandu"] },
    // London in WINTER only: ICU has GMT and lacks BST, so the same zone agrees in January and
    // diverges in July — the July instant is in the table, not here
    { fn: "displayTimeShort", name: "short, in London, where only winter agrees", args: [at("2026-01-15T12:00:00Z"), "Europe/London"] },
    { fn: "displayTimeShort", name: "short, nothing to show", args: [null, "Asia/Singapore"] },
    // the weekday is the zone's day: 23:00 UTC on a Sunday is Monday in Singapore
    { fn: "displayTimeShort", name: "short, the zone's weekday and not UTC's", args: [at("2026-11-15T23:00:00Z"), "Asia/Singapore"] },
    { fn: "displayDate", name: "a market day", args: ["2026-11-13"] },
    { fn: "displayDate", name: "the first of a month", args: ["2026-01-02"] },
    { fn: "displayDate", name: "already written whole", args: ["20261113"] },
    { fn: "displayDate", name: "a stamp, not a date", args: ["2026-11-13 16:14"] },
    { fn: "displayDate", name: "nothing", args: [""] },
    { fn: "displayDate", name: "non-ASCII digits are not a date", args: ["\u0662\u0660\u0662\u0666-\u0661\u0661-\u0661\u0663"] },
    { fn: "marketTimeToDisplay", name: "moomoo's naive Eastern time", args: ["2026-10-16 15:59:58", "Asia/Singapore"] },
    { fn: "marketTimeToDisplay", name: "with a fraction", args: ["2026-10-16 15:59:58.125", "Asia/Singapore"] },
    { fn: "marketTimeToDisplay", name: "the hour that happens twice", args: ["2026-11-01 01:30:00", "UTC"] },
    { fn: "marketTimeToDisplay", name: "non-ASCII digits are not a market time", args: ["\u0662\u0660\u0662\u0666-10-16 15:59:58", "UTC"] },
    { fn: "marketTimeToDisplay", name: "not a time comes back untouched", args: ["N/A", "Asia/Singapore"] },
    { fn: "marketTimeToDisplay", name: "an impossible time comes back untouched", args: ["2026-13-45 99:99:99", "UTC"] },
    // a value that already carries an offset is NOT a naive market time, so the pattern declines it
    // and it comes back whole. That is what makes a second conversion a no-op, and it was worth
    // casing because the comment on `displayRecords` claimed the opposite for months (ADR 0017).
    { fn: "marketTimeToDisplay", name: "an already-converted value comes back untouched",
      args: ["2026-08-10 08:15:00+08:00", "Asia/Singapore"] },
  ],
  quote: [
    // --- stamping a batch for display, and judging one at creation (ADR 0017) ---
    // moomoo's update_time arrives naive US-Eastern and means LAST TRADE; fetched_at is freshness
    { fn: "displayRecords", name: "the last trade is converted and the fetch is stamped",
      args: [[{ code: "US.SPXW261120C7100000", mid_price: 5.1, update_time: "2026-11-19 09:47:23" }],
             "Asia/Singapore", new Date("2026-11-19T13:47:30Z")] },
    { fn: "displayRecords", name: "a record with no last trade is still stamped",
      args: [[{ code: "US.SPXW261120C7100000", mid_price: 5.1 }], "Asia/Singapore",
             new Date("2026-11-19T13:47:30Z")] },
    { fn: "displayRecords", name: "several records, keyed by code",
      args: [[{ code: "A", mid_price: 1 }, { code: "B", mid_price: 2 }], "America/New_York",
             new Date("2026-11-19T13:47:30Z")] },
    // the sweep has never fetched: a null instant must not become "now" or an invalid date
    { fn: "displayRecords", name: "no fetch time at all",
      args: [[{ code: "A", mid_price: 1 }], "Asia/Singapore", null] },
    { fn: "displayRecords", name: "nothing came back", args: [[], "Asia/Singapore", new Date("2026-11-19T13:47:30Z")] },

    { fn: "verifyVerdict", name: "every code priced, so nothing is wrong",
      args: [["A", "B"], { records: [{ code: "A" }, { code: "B" }], unknown: [] }] },
    { fn: "verifyVerdict", name: "a code the provider does not know",
      args: [["A", "B"], { records: [{ code: "A" }], unknown: ["B"] }] },
    { fn: "verifyVerdict", name: "two unknown codes, named in the order asked",
      args: [["A", "B"], { records: [], unknown: ["A", "B"] }] },
    // a code that is neither priced NOR named unknown: the provider contradicted itself, and a
    // gate this strict takes the pessimistic reading
    { fn: "verifyVerdict", name: "silently missing counts as not existing",
      args: [["A", "B"], { records: [{ code: "A" }], unknown: [] }] },
    { fn: "verifyVerdict", name: "unknown wins over missing when both apply",
      args: [["A", "B"], { records: [], unknown: ["B"] }] },
    { fn: "verifyVerdict", name: "nothing asked for is nothing wrong",
      args: [[], { records: [], unknown: [] }] },

    // --- a quote's mid, the one rule every vendor derives it by, in both languages (#380) ---
    { fn: "midPrice", name: "the midpoint of a two-sided quote", args: [3.5, 4.1] },
    // a worthless wing is offered at 0.05, and that is a quote
    { fn: "midPrice", name: "a bid of zero is a real bid", args: [0, 0.05] },
    // moomoo out of hours: 0/0 is no book, not a price of 0 — the book read 0.00 every evening
    { fn: "midPrice", name: "bid 0 / ask 0 is no price", args: [0, 0] },
    { fn: "midPrice", name: "an ask of zero is no offer, whatever the bid", args: [4.4, 0] },
    { fn: "midPrice", name: "an ask below zero is a sentinel", args: [0, -1] },
    { fn: "midPrice", name: "a bid below zero is a sentinel", args: [-1, 4.1] },
    { fn: "midPrice", name: "one side only", args: [null, 4.1] },
    { fn: "midPrice", name: "a side that is a string", args: ["3.5", 4.1] },
    // a bool is a number to Python's isinstance and not to typeof: the port must refuse it too
    { fn: "midPrice", name: "a side that is a boolean", args: [3.5, true] },
    { fn: "midPrice", name: "an infinite ask", args: [3.5, Infinity] },
    { fn: "midPrice", name: "a bid that is not a number", args: [NaN, 4.1] },
    // --- a structure's natural bid and ask: the worst fill each way (#452, ADR 0027) ---
    { fn: "naturalPrice", name: "a put credit spread: opened at the ask, closed at the bid",
      args: [[{ code: "US.SPXW261218P6800000", sign: -1 }, { code: "US.SPXW261218P6750000", sign: 1 }], {
        "US.SPXW261218P6800000": { bid_price: 10.5, ask_price: 11 },
        "US.SPXW261218P6750000": { bid_price: 8.25, ask_price: 8.75 },
      }] },
    { fn: "naturalPrice", name: "a call debit spread, positive both ways",
      args: [[{ code: "US.SPXW261218C7300000", sign: 1 }, { code: "US.SPXW261218C7350000", sign: -1 }], {
        "US.SPXW261218C7300000": { bid_price: 2.7, ask_price: 2.8 },
        "US.SPXW261218C7350000": { bid_price: 1.7, ask_price: 1.8 },
      }] },
    { fn: "naturalPrice", name: "a leg counted as many times as its quantity",
      args: [[{ code: "US.SPXW261218C7300000", sign: 1 }, { code: "US.SPXW261218C7350000", sign: -1, qty: 2 }], {
        "US.SPXW261218C7300000": { bid_price: 2.7, ask_price: 2.8 },
        "US.SPXW261218C7350000": { bid_price: 1.7, ask_price: 1.8 },
      }] },
    { fn: "naturalPrice", name: "a worthless wing bid 0 is still two-sided",
      args: [[{ code: "US.SPXW261218P6400000", sign: -1 }, { code: "US.SPXW261218P5000000", sign: 1 }], {
        "US.SPXW261218P6400000": { bid_price: 4.4, ask_price: 4.6 },
        "US.SPXW261218P5000000": { bid_price: 0, ask_price: 0.05 },
      }] },
    { fn: "naturalPrice", name: "one leg 0/0 out of hours: no natural price at all",
      args: [[{ code: "US.SPXW261218P6800000", sign: -1 }, { code: "US.SPXW261218P6750000", sign: 1 }], {
        "US.SPXW261218P6800000": { bid_price: 10.5, ask_price: 11 },
        "US.SPXW261218P6750000": { bid_price: 0, ask_price: 0 },
      }] },
    { fn: "naturalPrice", name: "a leg missing from the batch",
      args: [[{ code: "US.SPXW261218P6800000", sign: -1 }, { code: "US.SPXW261218P6750000", sign: 1 }], {
        "US.SPXW261218P6800000": { bid_price: 10.5, ask_price: 11 },
      }] },
    { fn: "naturalPrice", name: "a side that is text is no side",
      args: [[{ code: "US.SPXW261218P6800000", sign: 1 }], { "US.SPXW261218P6800000": { bid_price: "10.5", ask_price: 11 } }] },
    { fn: "naturalPrice", name: "no legs: nothing to fill", args: [[], {}] },
    { fn: "naturalPrice", name: "float noise is summed as it falls, not rounded",
      args: [[{ code: "US.SPXW261218C7300000", sign: 1 }, { code: "US.SPXW261218C7350000", sign: -1 }], {
        "US.SPXW261218C7300000": { bid_price: 0.3, ask_price: 0.4 },
        "US.SPXW261218C7350000": { bid_price: 0.1, ask_price: 0.2 },
      }] },

    // --- the derived SPX said stale outside the regular session (#416) ---
    { fn: "sessionSpx", name: "in the session, as derived", args: [at("2026-11-13T20:00:00Z"), { price: 7561.68, reason: null }] },
    { fn: "sessionSpx", name: "overnight, the last close's level", args: [at("2026-11-16T01:15:00Z"), { price: 7561.68, reason: null }] },
    { fn: "sessionSpx", name: "in the Curb, the close's level", args: [at("2026-11-13T21:40:00Z"), { price: 7561.68, reason: null }] },
    { fn: "sessionSpx", name: "closed, the last close's level", args: [at("2026-11-14T17:00:00Z"), { price: 7561.68, reason: null }] },
    { fn: "sessionSpx", name: "no price keeps its own reason",
      args: [at("2026-11-16T01:15:00Z"), { price: null, reason: "no SPX option in the batch to derive it from" }] },

    // --- SPX's price from the options' premiums (#288, ADR 0024): 2026-11-10's session figures ---
    { fn: "derivedSpx", name: "a call: (strike + last) / (1 + premium)",
      args: [[{ code: "US.SPXW261113C7475000", last_price: 79.2, option_premium: 0.547 }]] },
    { fn: "derivedSpx", name: "a put: (strike - last) / (1 - premium)",
      args: [[{ code: "US.SPXW261218P7525000", last_price: 160.24, option_premium: 2 }]] },
    { fn: "derivedSpx", name: "a negative premium is taken as it comes",
      args: [[{ code: "US.SPXW261113P7625000", last_price: 111.9, option_premium: -0.266 }]] },
    { fn: "derivedSpx", name: "the median of three, in any order",
      args: [[
        { code: "US.SPXW261218P7525000", last_price: 160.24, option_premium: 2 },
        { code: "US.SPXW261204C7500000", last_price: 120, option_premium: 1.5 },
        { code: "US.SPXW261113C7475000", last_price: 79.2, option_premium: 0.547 },
      ]] },
    { fn: "derivedSpx", name: "two: the middle pair averaged before rounding",
      args: [[
        { code: "US.SPXW261113C7475000", last_price: 79.2, option_premium: 0.547 },
        { code: "US.SPXW261218P7525000", last_price: 160.24, option_premium: 2 },
      ]] },
    // the check found the same error for a last 13 hours old as for one a minute old
    { fn: "derivedSpx", name: "a stale last stays in",
      args: [[{ code: "US.SPXW261113C7475000", last_price: 79.2, option_premium: 0.547,
                update_time: "2026-11-09 20:15:00" }]] },
    { fn: "derivedSpx", name: "the mid is never inverted",
      args: [[{ code: "US.SPXW261113C7475000", last_price: 79.2, option_premium: 0.547, mid_price: 81.4 }]] },
    { fn: "derivedSpx", name: "what cannot be inverted is left out",
      args: [[
        { code: "US.SPXW261113C7475000", last_price: 79.2, option_premium: 0.547 },
        { code: "US..SPX", last_price: 7600, option_premium: 0 },
        { code: "US.SPXW261113C7500000", last_price: 60 },
        { code: "US.SPXW261113C7575000", last_price: 0, option_premium: 0.9 },
        { code: "US.SPXW261113C7600000", last_price: "12.5", option_premium: 0.9 },
        { code: "US.SPXW261113C7625000", last_price: 10, option_premium: true },
        { code: "US.SPXW261113P7500000", last_price: 10, option_premium: 100 },
      ]] },
    { fn: "derivedSpx", name: "no SPX option in the batch", args: [[]] },
    // String() would read an array holding a code as that code; a code that is not a string is none
    { fn: "derivedSpx", name: "a code that is not a string is no option",
      args: [[{ code: ["US.SPXW261113C7475000"], last_price: 79.2, option_premium: 0.547 }]] },
    // IB Gateway serves no premium at all
    { fn: "derivedSpx", name: "a missing premium",
      args: [[{ code: "US.SPXW261113C7475000", last_price: 79.2 },
              { code: "US.SPXW261218P7525000", last_price: 160.24, option_premium: null }]] },
    { fn: "derivedSpx", name: "a premium with no last trade",
      args: [[{ code: "US.SPXW261113C7475000", last_price: null, option_premium: 0.547 }]] },

    // --- a short strike's distance from SPX, in points and in σ (#297): IV is a percentage ---
    { fn: "sigmaDistance", name: "points over SPX × IV × √(DTE/365)", args: [250, 7000, 20, 36.5] },
    { fn: "sigmaDistance", name: "a strike already passed is negative", args: [-250, 7000, 20, 36.5] },
    { fn: "sigmaDistance", name: "a half rounds as toFixed does", args: [500.5, 6900.5, 18.5, 37] },
    { fn: "sigmaDistance", name: "no IV", args: [250, 7000, 0, 36] },
    { fn: "sigmaDistance", name: "a negative IV", args: [250, 7000, -3, 36] },
    { fn: "sigmaDistance", name: "an IV that is not a number", args: [250, 7000, NaN, 36] },
    { fn: "sigmaDistance", name: "the expiry day: no time left to measure", args: [250, 7000, 20, 0] },
    { fn: "sigmaDistance", name: "past expiry", args: [250, 7000, 20, -1] },
    { fn: "sigmaDistance", name: "no SPX", args: [250, 0, 20, 36] },
    { fn: "sigmaDistance", name: "a vanishing IV whose answer is not finite", args: [250, 7000, 1e-320, 36] },
    // --- one σ of SPX to expiry, in points: the price map's band (#298) ---
    { fn: "oneSigma", name: "SPX × IV × √(DTE/365)", args: [7000, 20, 36.5] },
    { fn: "oneSigma", name: "a half rounds as toFixed does", args: [6900.5, 18.5, 37] },
    { fn: "oneSigma", name: "no IV", args: [7000, 0, 36] },
    { fn: "oneSigma", name: "a negative IV", args: [7000, -3, 36] },
    { fn: "oneSigma", name: "an IV that is not a number", args: [7000, NaN, 36] },
    { fn: "oneSigma", name: "the expiry day: no time left", args: [7000, 20, 0] },
    { fn: "oneSigma", name: "past expiry", args: [7000, 20, -1] },
    { fn: "oneSigma", name: "no SPX", args: [0, 20, 36] },
    { fn: "oneSigma", name: "an answer that is not finite", args: [1e308, 1e308, 36] },
    { fn: "strikeDistances", name: "a put reached from above, a call from below",
      args: [["US.SPXW261218P6400000", "US.SPXW261218C7300000"], {
        "US.SPXW261218P6400000": { option_delta: -0.21, option_implied_volatility: 18.5 },
        "US.SPXW261218C7300000": { option_delta: 0.33, option_implied_volatility: 12 },
      }, 6900.5, 37] },
    { fn: "strikeDistances", name: "past the strike, negative",
      args: [["US.SPXW261218C7300000"],
        { "US.SPXW261218C7300000": { option_delta: 0.52, option_implied_volatility: 12 } }, 7310.25, 37] },
    { fn: "strikeDistances", name: "no SPX: strikes and deltas, no distances",
      args: [["US.SPXW261218P6400000"],
        { "US.SPXW261218P6400000": { option_delta: -0.21, option_implied_volatility: 18.5 } }, null, 37] },
    { fn: "strikeDistances", name: "an IV or a delta that is not a number is none",
      args: [["US.SPXW261218P6400000"],
        { "US.SPXW261218P6400000": { option_delta: true, option_implied_volatility: "18.5" } }, 6900.5, 37] },
    { fn: "strikeDistances", name: "a leg missing from the batch", args: [["US.SPXW261218P6400000"], {}, 6900.5, 37] },
    { fn: "strikeDistances", name: "the expiry day", args: [["US.SPXW261218P6400000"],
      { "US.SPXW261218P6400000": { option_delta: -0.21, option_implied_volatility: 18.5 } }, 6900.5, 0] },
    { fn: "strikeDistances", name: "a code that names no SPX option is left out",
      args: [["US..SPX", "US.SPXW261218P6400000"], {}, 6900.5, 37] },
    // the points round to -0, and σ from -0 is a negative zero that toFixed serves as +0
    { fn: "strikeDistances", name: "SPX a hair past the strike: a zero sigma is a positive zero",
      args: [["US.SPXW261218C7300000"], { "US.SPXW261218C7300000": { option_implied_volatility: 12 } }, 7300.004, 37] },
    { fn: "strikeDistances", name: "float noise in the points is rounded away",
      args: [["US.SPXW261218P6400000"], {}, 6900.1 + 0.2, 37] },

    { fn: "round4", name: "four places", args: [1.23456] },
    { fn: "round4", name: "a decimal half that is not one in binary", args: [1.00005] },
    { fn: "round4", name: "2.675", args: [2.675] },
    { fn: "round4", name: "negative", args: [-0.12345] },
    { fn: "round4", name: "float noise", args: [0.1 + 0.2] },
    // exactly half in binary, the only place toFixed (ties up) and Python's round (ties even) part
    { fn: "round4", name: "an exact binary half rounds up", args: [0.03125] },
    { fn: "round4", name: "an exact binary half, negative, rounds away from zero", args: [-0.03125] },

    // --- a probe that THREW, which is not the same refusal as one that answered (ADR 0018) ---
    { fn: "unverifiableVerdict", name: "a dropped connection speaks in errno",
      args: ["snapshot API failed: connect ECONNREFUSED 127.0.0.1:11111"] },
    // the gateway is UP and has declined the security; the old wording called this an outage
    { fn: "unverifiableVerdict", name: "a Provider that answered and declined the security",
      args: ["snapshot API failed: US stock indices are not supported"] },
    { fn: "unverifiableVerdict", name: "a Provider that said nothing at all", args: [""] },
  ],
  reference: [
    // --- which field is true, measured against the live gateway on 2026-11-02 (ADR 0018) ---
    // The scale's three cases went with the column (ADR 0019): a scaled stand-in is a simulation
    // rather than a reading, and `round4` is still exercised by the float-noise case below.
    // SPY's last trade was a session old while its own book was current: 755.72 against 758.73
    { fn: "referenceFigure", name: "the mid leads, because the last trade can be a session old",
      args: [spy] },
    { fn: "referenceFigure", name: "no two-sided quote falls back to the last trade",
      args: [{ ...spy, mid_price: undefined }] },
    // an empty book quotes 0/0 and `(0 + 0) / 2` is a mid, and 0 prints as a price
    { fn: "referenceFigure", name: "a zero mid is not a price, so the last trade is read",
      args: [{ ...spy, bid_price: 0, ask_price: 0, mid_price: 0 }] },
    { fn: "referenceFigure", name: "neither field arrived, so there is no figure",
      args: [{ code: "US.SPY", name: "SPDR S&P 500 ETF Trust" }] },
    { fn: "referenceFigure", name: "no quote at all — a Reference the batch could not price",
      args: [null] },
    // moomoo is a wire format with no published schema, so a field can arrive as a string
    { fn: "referenceFigure", name: "a figure that is not a number", args: [{ mid_price: "758.73" }] },
    { fn: "referenceFigure", name: "an infinite figure", args: [{ mid_price: Infinity }] },
    { fn: "referenceFigure", name: "a negative figure is not a price", args: [{ mid_price: -1, last_price: 2 }] },
    // noise round4 removes, so a figure left unrounded fails the case rather than passing it by luck
    { fn: "referenceFigure", name: "float noise never reaches the page", args: [{ mid_price: 20.15 + 1e-12 }] },
    { fn: "referenceFigure", name: "the change is a fraction of the close",
      args: [{ mid_price: 758.73, prev_close_price: 755.72 }] },
    { fn: "referenceFigure", name: "a day down", args: [{ mid_price: 750, prev_close_price: 755.72 }] },
    { fn: "referenceFigure", name: "no close is no change, not a change from nothing",
      args: [{ mid_price: 758.73 }] },
    { fn: "referenceFigure", name: "a zero close would be divided by", args: [{ mid_price: 758.73, prev_close_price: 0 }] },
    // the change is measured from the field the figure came from: a mid against the close beside a
    // last-trade figure is a pair of numbers that cannot both be true
    { fn: "referenceFigure", name: "the fallback's change is the last trade against the close",
      args: [{ last_price: 750, prev_close_price: 755.72 }] },
    // the only shape where the two fields disagree about which is true: a mid that is PRESENT and
    // is not a price. A change computed from it reads -100% beside a figure that moved a point.
    { fn: "referenceFigure", name: "a present-but-zero mid is ignored on both sides at once",
      args: [{ mid_price: 0, last_price: 750, prev_close_price: 755.72 }] },
    // --- a close that stands where no price came (#492): IB Gateway's SPX stream outside the
    // regular session sends its previous close and nothing else (measured 2026-11-30). The close
    // here is invented, as `index-overnight-close-only`'s is.
    { fn: "referenceFigure", name: "an index's close stands where no price came, with no move",
      args: [{ code: "SPX", delayed: false, last_known: false, prev_close_price: 7412.63 }, true] },
    { fn: "referenceFigure", name: "a close alone is no figure where it is not asked to stand",
      args: [{ code: "SPX", delayed: false, last_known: false, prev_close_price: 7412.63 }, false] },
    { fn: "referenceFigure", name: "a last price wins over a close that would stand",
      args: [{ code: "SPX", last_price: 7420.5, prev_close_price: 7412.63 }, true] },
    { fn: "referenceFigure", name: "a zero close does not stand", args: [{ prev_close_price: 0 }, true] },
    { fn: "referenceFigure", name: "a close that is not a number does not stand",
      args: [{ prev_close_price: "7412.63" }, true] },
    { fn: "referenceFigure", name: "a close that stands is rounded",
      args: [{ prev_close_price: 20.15 + 1e-12 }, true] },
    { fn: "referenceFigure", name: "no quote at all is nothing, close or no close", args: [null, true] },
  ],
  position: [
    { fn: "scopedLegs", name: "the calls of a condor", args: [condor, "calls"] },
    { fn: "scopedLegs", name: "the puts of a condor", args: [condor, "puts"] },
    { fn: "scopedLegs", name: "no scope is every leg", args: [condor, null] },
    { fn: "positionLegCodes", name: "a condor's codes", args: [condor] },
    { fn: "legReadings", name: "vega per leg", args: [condor, quotes, "option_vega"] },
    { fn: "legReadings", name: "a leg unpriced is no map", args: [condor, missingShortPut, "option_vega"] },
    { fn: "legReadings", name: "a reading that is not a number is no map (#109)", args: [condor, unreadableVega, "option_vega"] },
    { fn: "costToClose", name: "a condor", args: [condor, quotes] },
    { fn: "costToClose", name: "its calls", args: [condor, quotes, "calls"] },
    { fn: "costToClose", name: "its puts", args: [condor, quotes, "puts"] },
    { fn: "costToClose", name: "a leg unpriced is no figure", args: [condor, missingShortPut] },
    { fn: "costToClose", name: "a long put", args: [longPut, quotes] },
    { fn: "positionGreek", name: "delta, exposure-signed", args: [condor, quotes, "option_delta"] },
    { fn: "positionGreek", name: "theta", args: [condor, quotes, "option_theta"] },
    { fn: "positionGreek", name: "vega of the puts", args: [condor, quotes, "option_vega", "puts"] },
    { fn: "costToCloseOf", name: "the short put alone (#105)", args: [[condor], quotes, [SP]] },
    { fn: "costToCloseOf", name: "a wing across two holdings", args: [[callSpread, putSpread], quotes, [SC, SP]] },
    { fn: "costToCloseOf", name: "nothing named is held", args: [[condor], quotes, [code("PUT", 6000)]] },
    { fn: "costToCloseOf", name: "a named contract unpriced", args: [[condor], missingShortPut, [SP, SC]] },
    // one named contract held, one held by nobody: the single leg's value is not an answer to
    // "what would this cost" (2026-10-20). Priced, so the unpriced guard is not what refuses it.
    {
      fn: "costToCloseOf", name: "one named contract is held, the other by nobody",
      args: [[condor], quotes, [SC, code("CALL", 7200)]],
    },
    // and held twice, which was being counted twice rather than refused
    {
      fn: "costToCloseOf", name: "a named contract held twice",
      args: [[condor, putSpread], quotes, [SP]],
    },
    { fn: "costToClose", name: "a quantity multiplies its leg (#351)", args: [ratio, quotes] },
    { fn: "positionGreek", name: "a quantity multiplies its leg's greek (#351)", args: [ratio, quotes, "option_delta"] },
    { fn: "costToCloseOf", name: "a contract held twice over, in one holding (#351)", args: [[ratio], quotes, [SP]] },
    { fn: "positionsHolding", name: "a ratio named with its quantities is the whole of it (#351)",
      args: [[ratio], [LP, SP, SP, SC, LC]] },
    { fn: "positionsHolding", name: "a 1×1 over a held ratio is part of it (#351)",
      args: [[ratio], [LP, SP, SC, LC]] },
    { fn: "positionsHolding", name: "a ratio over a held 1×1 is part of it (#351)",
      args: [[condor], [LP, SP, SP, SC, LC]] },
    { fn: "positionPnl", name: "a ratio (#351)", args: [ratio, quotes] },
    { fn: "contractSize", name: "from the quotes", args: [quotes] },
    { fn: "contractSize", name: "no quotes", args: [{}] },
    { fn: "positionPnl", name: "a condor", args: [condor, quotes] },
    { fn: "positionPnl", name: "a long put's debit", args: [longPut, quotes] },
    { fn: "positionPnl", name: "no entry is no P&L", args: [noEntry, quotes] },
    { fn: "positionPnl", name: "a leg unpriced is no P&L", args: [condor, missingShortPut] },
    // a given Cost to close at a given size: a holding valued from its latest close (#380)
    { fn: "pnlAt", name: "a condor at a stored cost", args: [condor, 3.05, 100] },
    { fn: "pnlAt", name: "a long put's debit at a stored cost", args: [longPut, -6.5, 100] },
    { fn: "pnlAt", name: "no size is no P&L, never an assumed 100", args: [condor, 3.05, null] },
    { fn: "pnlAt", name: "no cost is no P&L", args: [condor, null, 100] },
    { fn: "pnlAt", name: "no entry is no P&L", args: [noEntry, 3.05, 100] },
    { fn: "pnlAt", name: "an exact half-cent rounds to the even cent, as Python rounds", args: [longPut, -5.125, 1] },
    { fn: "realizedPoints", name: "a condor closed for less than it took in", args: [condor, 0.4] },
    { fn: "realizedPoints", name: "closed for more than it took in", args: [condor, 9.75] },
    { fn: "realizedPoints", name: "expired worth nothing", args: [condor, 0] },
    { fn: "realizedPoints", name: "no exit is no result", args: [condor, null] },
    { fn: "realizedPoints", name: "no entry is no result", args: [noEntry, 0.4] },
    // Exit is signed like Cost to close: selling a long PAYS you, so its Exit is negative
    { fn: "realizedPoints", name: "a long put sold for more than it cost", args: [longPut, -7.0] },
    { fn: "realizedPoints", name: "a long put sold for less than it cost", args: [longPut, -3.0] },
    { fn: "combinedCostToClose", name: "two spreads", args: [[callSpread, putSpread], quotes] },
    { fn: "combinedEntry", name: "two spreads", args: [[callSpread, putSpread]] },
    { fn: "combinedEntry", name: "one without an entry", args: [[callSpread, noEntry]] },
    { fn: "combinedPnl", name: "two spreads", args: [[callSpread, putSpread], quotes] },
    { fn: "combinedGreek", name: "delta of two spreads", args: [[callSpread, putSpread], quotes, "option_delta"] },
    { fn: "positionsHolding", name: "a whole condor", args: [[condor], [LP, SP, SC, LC]] },
    { fn: "positionsHolding", name: "part of a condor", args: [[condor], [SP]] },
    { fn: "positionsHolding", name: "two spreads together", args: [[callSpread, putSpread], [LP, SP, SC, LC]] },
    { fn: "positionsHolding", name: "a contract held twice is ambiguous", args: [[condor, putSpread], [SP]] },
    { fn: "positionsHolding", name: "nothing held", args: [[condor], [code("PUT", 6000)]] },
    // the adjacent spread: one leg shared with a held spread, one strike nobody holds. Counting
    // legs made this "all" and put the held spread's entry, P&L and schedule on its row
    // (2026-10-20). No case here exercised the scope decision's shape, only its arithmetic.
    {
      fn: "positionsHolding", name: "one leg shared, one strike unheld",
      args: [[callSpread], [LC, code("CALL", 7200)]],
    },
    // and the other side of the same question: naming MORE than is held still covers what is
    // held, because every held leg is watched
    {
      fn: "positionsHolding", name: "more named than is held",
      args: [[callSpread], [SC, LC, code("CALL", 7200)]],
    },
    // whether anything held includes them: a fact about contracts, with no ambiguous case — so a
    // contract held twice, which positionsHolding declines to link, is held all the same
    { fn: "holdsAnyOf", name: "a held contract", args: [[condor], [SP]] },
    { fn: "holdsAnyOf", name: "a contract held twice, as on a roll day", args: [[condor, putSpread], [SP]] },
    { fn: "holdsAnyOf", name: "one leg of a combo held is enough", args: [[callSpread], [LC, code("CALL", 7200)]] },
    { fn: "holdsAnyOf", name: "nothing held", args: [[condor], [code("PUT", 6000), code("CALL", 7200)]] },
    { fn: "holdsAnyOf", name: "the same strike on another expiry is another contract",
      args: [[condor], [buildSpxCode("2026-12-18", "PUT", 6500)]] },
    { fn: "holdsAnyOf", name: "no holdings", args: [[], [SP]] },
    { fn: "holdsAnyOf", name: "no contracts", args: [[condor], []] },
  ],
  flapping: [
    // A provider that keeps dropping and recovering, which no consecutive count can see. Written
    // after an hour of exactly that went unnoticed on 2026-11-08 (domain/flapping.ts).
    { fn: "flappingVerdict", name: "nothing has failed",
      args: [flapState([]), flapPolicy, NOW] },
    { fn: "flappingVerdict", name: "below the threshold, however spread out",
      args: [flapState([60, 200, 400, 800]), flapPolicy, NOW] },
    { fn: "flappingVerdict", name: "at the threshold, which is where it speaks",
      args: [flapState([60, 200, 400, 600, 800]), flapPolicy, NOW] },
    { fn: "flappingVerdict", name: "older than the window, so not news",
      args: [flapState([901, 1200, 2000, 3000, 4000]), flapPolicy, NOW] },
    { fn: "flappingVerdict", name: "exactly at the window's edge counts",
      args: [flapState([900, 100, 200, 300, 400]), flapPolicy, NOW] },
    // the measured shape: a failure roughly every 90 seconds while the agent churned
    { fn: "flappingVerdict", name: "the outage it was written for",
      args: [flapState([90, 180, 270, 360, 450, 540, 630, 720, 810, 900]), flapPolicy, NOW] },
    // and it never speaks over the sustained notice
    { fn: "flappingVerdict", name: "quiet while a sustained outage is already announced",
      args: [{ ...flapState([60, 120, 180, 240, 300]), announced: true }, flapPolicy, NOW] },
    { fn: "flappingVerdict", name: "repeats once the cadence has passed",
      args: [{ ...flapState([60, 120, 180, 240, 300, 360]), lastNoticeAt: flapAgo(1801) },
        flapPolicy, NOW] },
    { fn: "flappingVerdict", name: "and says nothing before it has",
      args: [{ ...flapState([60, 120, 180, 240, 300, 360]), lastNoticeAt: flapAgo(1799) },
        flapPolicy, NOW] },
    { fn: "flappingVerdict", name: "a zero cadence never reminds",
      args: [{ ...flapState([60, 120, 180, 240, 300, 360]), lastNoticeAt: flapAgo(99999) },
        flapNoRepeat, NOW] },
    { fn: "flappingVerdict", name: "a zero threshold is off",
      args: [flapState([10, 20, 30, 40, 50, 60]), flapOff, NOW] },
    { fn: "flappingVerdict", name: "a window said in hours and minutes",
      args: [flapState([10, 20]), flapWide, NOW] },
  ],
  cadence: [
    // The sweep's interval as the page sets it (#442, ADR 0025): the presets, and a knob counted in
    // sweeps kept as the TIME it was sized for at the .env interval, rounded up to a whole sweep.
    ...[5, 10, 15, 30, 60, 0, 4, 7, 20, 120, 5.5, -5, "5", null, true].map((x) => (
      { fn: "isSweepPreset", name: `is ${JSON.stringify(x)} a preset`, args: [x] })),
    { fn: "sweepsFor", name: "the count, at the interval it was sized at", args: [5, 15, 15] },
    { fn: "sweepsFor", name: "five failures at 15s are fifteen at 5s", args: [5, 15, 5] },
    { fn: "sweepsFor", name: "ten silent sweeps at 15s are thirty at 5s", args: [10, 15, 5] },
    { fn: "sweepsFor", name: "7.5 sweeps are 8", args: [5, 15, 10] },
    { fn: "sweepsFor", name: "1.25 sweeps are 2 at 60s, never 1", args: [5, 15, 60] },
    { fn: "sweepsFor", name: "2.5 sweeps are 3", args: [10, 15, 60] },
    { fn: "sweepsFor", name: "exactly one sweep is one", args: [4, 15, 60] },
    { fn: "sweepsFor", name: "exactly two is two", args: [4, 15, 30] },
    { fn: "sweepsFor", name: "a second past two is three", args: [4, 16, 30] },
    { fn: "sweepsFor", name: "a count of 0 stays off", args: [0, 15, 5] },
    { fn: "sweepsFor", name: "a count that was on stays at least one", args: [1, 1, 60] },
  ],
  degraded: [
    // What the owner is told when the service cannot see the market, and how often. The reminder
    // exists because on 2026-11-08 OpenD exited, 646 sweeps failed over 2h42m, and the only
    // message arrived in the first minute (domain/degraded.ts).
    // below, at, and past the threshold
    { fn: "degradedVerdict", name: "under the threshold says nothing",
      args: [degradedState(4, null, null), degradedPolicy_, "the Provider did not answer", NOW] },
    { fn: "degradedVerdict", name: "exactly at the threshold speaks",
      args: [degradedState(5, null, null), degradedPolicy_, "the Provider did not answer", NOW] },
    { fn: "degradedVerdict", name: "the reason is the caller's, naming no vendor",
      args: [degradedState(5, null, null), degradedPolicy_, "a sweep stuck for 90s", NOW] },

    // the reminder, measured from the last notice rather than the first failure
    { fn: "degradedVerdict", name: "repeats once the cadence has passed, with how long",
      args: [degradedState(646, degradedAgo(9720), degradedAgo(1801)), degradedPolicy_,
        "the Provider did not answer", NOW] },
    { fn: "degradedVerdict", name: "and says nothing before it has",
      args: [degradedState(400, degradedAgo(9720), degradedAgo(1799)), degradedPolicy_,
        "the Provider did not answer", NOW] },
    { fn: "degradedVerdict", name: "a zero cadence never reminds",
      args: [degradedState(646, degradedAgo(9720), degradedAgo(99999)), degradedNoRepeat,
        "the Provider did not answer", NOW] },
    { fn: "degradedVerdict", name: "past the threshold with nothing sent says the FIRST wording",
      args: [degradedState(646, degradedAgo(9720), null), degradedPolicy_,
        "the Provider did not answer", NOW] },

    // how long it has been broken
    { fn: "degradedVerdict", name: "minutes under an hour",
      args: [degradedState(50, degradedAgo(420), degradedAgo(1801)), degradedPolicy_, "x", NOW] },
    { fn: "degradedVerdict", name: "hours and minutes above one",
      args: [degradedState(50, degradedAgo(11100), degradedAgo(1801)), degradedPolicy_, "x", NOW] },
    { fn: "degradedVerdict", name: "under a minute is said in words",
      args: [degradedState(50, degradedAgo(30), degradedAgo(1801)), degradedPolicy_, "x", NOW] },
    { fn: "degradedVerdict", name: "an unknown start omits the duration",
      args: [degradedState(646, null, degradedAgo(1801)), degradedPolicy_, "x", NOW] },

    // told, then the threshold moved with the interval (#442's review): the reminder is the clock's
    { fn: "degradedVerdict", name: "once told, it reminds by the clock below the threshold in force",
      args: [degradedState(3, degradedAgo(2400), degradedAgo(1801)), degradedPolicy_, "x", NOW] },
    { fn: "degradedVerdict", name: "and below it, untold, still says nothing",
      args: [degradedState(3, degradedAgo(2400), null), degradedPolicy_, "x", NOW] },

    // and coming back — said when the owner was TOLD, whatever the count (#442's review)
    { fn: "recoveredNotice", name: "says how long it was out",
      args: [degradedState(646, degradedAgo(9720), degradedAgo(60)), NOW] },
    { fn: "recoveredNotice", name: "stays quiet when nothing was ever announced",
      args: [degradedState(4, degradedAgo(60), null), NOW] },
    { fn: "recoveredNotice", name: "an unknown start omits the duration",
      args: [degradedState(646, null, degradedAgo(60)), NOW] },
    { fn: "recoveredNotice", name: "told, it recovers below the threshold in force",
      args: [degradedState(3, degradedAgo(120), degradedAgo(60)), NOW] },
    { fn: "recoveredNotice", name: "untold, it stays quiet above the threshold in force",
      args: [degradedState(12, degradedAgo(60), null), NOW] },
  ],
  alarm: [
    // the four transitions, each with the sentence it sends
    { fn: "alarmTransition", name: "a first breach crosses and says so",
      args: [single, 0.42, "1120_7100", state(false, null), alarms, NOW] },
    { fn: "alarmTransition", name: "falling below fell rather than crossed",
      args: [falling, 0.21, "1120_7100", state(false, null), alarms, NOW] },
    { fn: "alarmTransition", name: "coming back is the other word again",
      args: [single, 0.12, "1120_7100", state(true, ago(4000)), alarms, NOW] },
    { fn: "alarmTransition", name: "coming back above, for a falling rule",
      args: [falling, 0.44, "1120_7100", state(true, ago(4000)), alarms, NOW] },

    // the flag moves whether or not the owner hears about it
    { fn: "alarmTransition", name: "inside the cooldown the flag is written and nothing is said",
      args: [single, 0.42, "1120_7100", state(false, ago(10)), alarms, NOW] },
    { fn: "alarmTransition", name: "exactly at the cooldown is no longer inside it",
      args: [single, 0.42, "1120_7100", state(false, ago(900)), alarms, NOW] },

    // a breach that persists
    { fn: "alarmTransition", name: "a persisting breach re-reminds once the cadence has passed",
      args: [single, 0.42, "1120_7100", state(true, ago(3601)), alarms, NOW] },
    { fn: "alarmTransition", name: "and says nothing before it has",
      args: [single, 0.42, "1120_7100", state(true, ago(3599)), alarms, NOW] },
    { fn: "alarmTransition", name: "a zero cadence never reminds",
      args: [single, 0.42, "1120_7100", state(true, ago(999999)), noRepeat, NOW] },
    { fn: "alarmTransition", name: "an unbreached rule that was not triggered says nothing at all",
      args: [single, 0.12, "1120_7100", state(false, ago(10)), alarms, NOW] },

    // never alarmed is long ago, not never: the first breach the cooldown swallowed leaves a flag
    // and no stamp, and reading that as "too soon" would silence the rule for ever
    { fn: "alarmTransition", name: "never alarmed counts as long ago",
      args: [single, 0.42, "1120_7100", state(true, null), alarms, NOW] },

    // the figure is to its field's places — a delta's three — rounded as toFixed rounds
    { fn: "alarmTransition", name: "the figure is to its field's places, rounded as JavaScript rounds",
      args: [single, 0.3125, "1120_7100", state(false, null), alarms, NOW] },
    // 0.0625 is an EXACT binary half at the third decimal, so the two languages part company
    // inside the sentence: toFixed gives 0.063 and Python's round gives 0.062.
    { fn: "alarmTransition", name: "an exact binary half in the figure rounds away from zero",
      args: [falling, 0.0625, "1120_7100", state(false, null), alarms, NOW] },

    // exactly at the threshold is breached: the bell flips at the threshold, no hysteresis
    { fn: "alarmTransition", name: "exactly at the threshold is a breach",
      args: [single, 0.3, "1120_7100", state(false, null), alarms, NOW] },

    // A NEGATIVE reading under `compare: "abs"` — the ordinary shape of a short put's delta. The
    // rule is written as the size it compares, `|Δ|`, so the relation is true of a negative figure
    // as it stands and the figure is printed as served, matching the dashboard (#388). Until then
    // the comparison was MIRRORED to stay true beside a raw field (review 2026-11-01).
    { fn: "alarmTransition", name: "a negative reading crosses as its size",
      args: [single, -0.42, "1120_P6500", state(false, null), alarms, NOW] },
    { fn: "alarmTransition", name: "and reminds in the same words",
      args: [single, -0.42, "1120_P6500", state(true, ago(3601)), alarms, NOW] },
    { fn: "alarmTransition", name: "and its size comes back below",
      args: [single, -0.12, "1120_P6500", state(true, ago(3601)), alarms, NOW] },
    // a below-rule: "alarm when the magnitude has decayed"
    { fn: "alarmTransition", name: "a decayed magnitude reads true under a below-rule",
      args: [{ ...single, threshold: 0.05, direction: "below" }, -0.03, "1120_P6500",
             state(false, null), alarms, NOW] },
    { fn: "alarmTransition", name: "a reading of exactly zero",
      args: [{ ...single, threshold: 0.05, direction: "below" }, 0, "1120_P6500",
             state(false, null), alarms, NOW] },
    // an INTEGER threshold, which `mid_price >= 5` is: written to the field's places either way, so
    // JavaScript's 5 and Python's 5.0 cannot part company here (review 2026-11-01)
    { fn: "alarmTransition", name: "an integer threshold is written to its places",
      args: [{ ...single, field: "mid_price", threshold: 5 }, 6.5, "1120_IC",
             state(false, null), alarms, NOW] },
    { fn: "alarmTransition", name: "and beside a negative figure likewise",
      args: [{ ...single, field: "mid_price", threshold: 5 }, -6.5, "1120_IC",
             state(false, null), alarms, NOW] },
    // signed: no bars, and a negative threshold is legal and keeps its sign
    { fn: "alarmTransition", name: "a signed rule keeps its signs",
      args: [{ ...single, threshold: -0.1, direction: "below", compare: "signed" }, -0.42,
             "1120_P6500", state(false, null), alarms, NOW] },
    // a held credit's stop is said as the cost to close crossing up, and recovering down (#388)
    { fn: "alarmTransition", name: "a held credit's stop is the cost to close crossing up",
      args: [{ ...combo, compare: "signed", direction: "below", threshold: -9.44 }, -9.6, "1120_IC",
             state(false, null), alarms, NOW] },
    { fn: "alarmTransition", name: "and back below its cost",
      args: [{ ...combo, compare: "signed", direction: "below", threshold: -9.44 }, -3.05, "1120_IC",
             state(true, ago(4000)), alarms, NOW] },

    // the short form (#388), which the dashboard writes too and is held to through this file
    { fn: "ruleShape", name: "a single contract", args: [single] },
    { fn: "ruleShape", name: "a combo, by its legs", args: [combo] },
    { fn: "ruleShape", name: "empty legs are a single contract", args: [{ ...single, legs: [] }] },
    { fn: "ruleShort", name: "a magnitude in bars", args: [shape()] },
    { fn: "ruleShort", name: "a signed figure without", args: [shape({ compare: "signed" })] },
    { fn: "ruleShort", name: "a below rule", args: [shape({ direction: "below" })] },
    { fn: "ruleShort", name: "a spread's price is value", args: [shape({ field: "mid_price", combo: true, threshold: 4.51 })] },
    { fn: "ruleShort", name: "a spread's delta is Δ, as a contract's", args: [shape({ combo: true })] },
    { fn: "ruleShort", name: "a contract's price is value too", args: [shape({ field: "mid_price", threshold: 30 })] },
    { fn: "ruleShort", name: "gamma, to the places it was typed", args: [shape({ field: "option_gamma", threshold: 0.0012 })] },
    { fn: "ruleShort", name: "theta", args: [shape({ field: "option_theta", compare: "signed", direction: "below", threshold: -1.5 })] },
    { fn: "ruleShort", name: "vega is nu", args: [shape({ field: "option_vega", combo: true, threshold: 3 })] },
    { fn: "ruleShort", name: "IV", args: [shape({ field: "option_implied_volatility", threshold: 25 })] },
    { fn: "ruleShort", name: "an unknown field as it is stored", args: [shape({ field: "bid_price", threshold: 1 })] },
    { fn: "ruleShort", name: "a threshold typed to three places keeps them", args: [shape({ threshold: 0.125 })] },
    { fn: "ruleShort", name: "a held credit's stop is the cost to close", args: [costStop] },
    { fn: "ruleShort", name: "a below rule on a positive spread value is no cost",
      args: [{ ...costStop, threshold: 1.5 }] },
    { fn: "ruleShort", name: "a negative signed threshold has the real minus",
      args: [shape({ compare: "signed", direction: "below", threshold: -0.1 })] },
    // a stored threshold that is no figure: the rule is still named, by everything else it says (#574)
    { fn: "ruleShort", name: "a threshold that is no number is a dash", args: [shape({ threshold: NaN })] },
    { fn: "ruleShort", name: "and an infinite one", args: [shape({ direction: "below", threshold: Infinity })] },
    { fn: "ruleShort", name: "whose sign says nothing, so it is no cost to close",
      args: [{ ...costStop, threshold: -Infinity }] },
    { fn: "ruleShort", name: "a threshold past 1e21 is written as an exponent, never 301 digits", args: [shape({ threshold: 1e300 })] },
    { fn: "figureShort", name: "and a figure, with the real minus", args: [shape(), -1e21] },
    { fn: "figureShort", name: "a figure that is no number is a dash", args: [shape(), NaN] },
    { fn: "figureShort", name: "and an infinite one", args: [costStop, -Infinity] },
    { fn: "figureShort", name: "a figure beside a threshold that is none keeps its field's places",
      args: [shape({ threshold: NaN }), 0.087] },
    { fn: "figureShort", name: "a negative delta as served, real minus", args: [shape(), -0.087] },
    { fn: "figureShort", name: "a price to the cent", args: [shape({ field: "mid_price", combo: true }), 2.1] },
    { fn: "figureShort", name: "a gamma to four places", args: [shape({ field: "option_gamma" }), 0.00123] },
    { fn: "figureShort", name: "an exact binary half rounds as JavaScript rounds", args: [shape(), 0.0625] },
    { fn: "figureShort", name: "a cost to close is the cost", args: [costStop, -3.05] },
    { fn: "figureShort", name: "a negative that rounds to zero keeps its sign", args: [shape(), -0.0004] },
    { fn: "distanceShort", name: "an above rule points up", args: [shape(), 0.113] },
    { fn: "distanceShort", name: "a below rule points down", args: [shape({ direction: "below" }), 0.113] },
    { fn: "distanceShort", name: "at the threshold", args: [shape(), 0] },
    { fn: "distanceShort", name: "at the threshold, below", args: [shape({ direction: "below" }), 0] },
    { fn: "distanceShort", name: "past an above rule", args: [shape(), -0.05] },
    { fn: "distanceShort", name: "past a below rule", args: [shape({ direction: "below" }), -0.05] },
    { fn: "distanceShort", name: "a cost to close rises to its stop", args: [costStop, 6.39] },
    { fn: "distanceShort", name: "a price to the cent", args: [shape({ field: "mid_price", combo: true }), 2.41] },
    // a threshold typed finer than its field's places sets the figure's and the distance's, and a
    // distance that rounds away is never written as zero (review of #388)
    { fn: "figureShort", name: "a mid to the places its threshold was typed with",
      args: [shape({ field: "mid_price", threshold: 4.505 }), 4.506] },
    { fn: "distanceShort", name: "past a threshold typed to the tenth of a cent",
      args: [shape({ field: "mid_price", threshold: 4.505 }), -0.001] },
    { fn: "figureShort", name: "a gamma to its threshold's five places",
      args: [shape({ field: "option_gamma", threshold: 0.00015 }), 0.0001] },
    { fn: "distanceShort", name: "a gamma's distance to its threshold's five places",
      args: [shape({ field: "option_gamma", threshold: 0.00015 }), 0.00005] },
    { fn: "distanceShort", name: "a distance that rounds to zero is under the last place, not zero",
      args: [shape({ threshold: 0.3 }), 0.0000001] },
    { fn: "distanceShort", name: "and past it likewise", args: [shape({ threshold: 0.3 }), -0.0004] },

    // an agent's write, said to the owner's phone (#456, ADR 0028): a rule added, muted, unmuted,
    // moved, renamed, several of those at once, and nothing at all
    { fn: "agentNotice", name: "a spread's rule added", args: [null, agentRule({ code: "1218-6750", threshold: 3 })] },
    { fn: "agentNotice", name: "a contract's rule added, named as the page writes it",
      args: [null, agentRule({ code: "US.SPXW261218P6800000", field: "option_delta", combo: false, threshold: 0.2 })] },
    { fn: "agentNotice", name: "a rule muted",
      args: [agentRule({ code: "US.SPXW261218P6800000", field: "option_delta", combo: false, threshold: 0.2 }),
        agentRule({ code: "US.SPXW261218P6800000", field: "option_delta", combo: false, threshold: 0.2, enabled: false })] },
    { fn: "agentNotice", name: "a rule unmuted",
      args: [agentRule({ enabled: false }), agentRule()] },
    { fn: "agentNotice", name: "a threshold moved, the subject said once", args: [agentRule(), agentRule({ threshold: 4.8 })] },
    { fn: "agentNotice", name: "a direction turned", args: [agentRule(), agentRule({ direction: "below" })] },
    { fn: "agentNotice", name: "a compare changed says the new subject", args: [agentRule(), agentRule({ compare: "signed" })] },
    { fn: "agentNotice", name: "a held credit's stop said as its cost to close",
      args: [agentRule(), agentRule({ compare: "signed", direction: "below", threshold: -9.44 })] },
    { fn: "agentNotice", name: "a spread renamed", args: [agentRule(), agentRule({ code: "dec-puts" })] },
    { fn: "agentNotice", name: "muted and moved in one edit",
      args: [agentRule(), agentRule({ threshold: 4.8, enabled: false })] },
    { fn: "agentNotice", name: "an edit that changed nothing", args: [agentRule(), agentRule()] },
    // a rule added that the route linked to holdings names them, sorted by name (review of #457)
    { fn: "agentNotice", name: "a rule added on a holding names it",
      args: [null, agentRule({ code: "US.SPXW261218P7100000", field: "option_delta", combo: false, threshold: 0.2, holdings: ["1016_IC"] })] },
    { fn: "agentNotice", name: "a rule added on several holdings names each, sorted",
      args: [null, agentRule({ holdings: ["nov-puts", "dec-condor", "Dec-B"] })] },
    { fn: "agentNotice", name: "a rule added on no holding names none", args: [null, agentRule({ holdings: [] })] },

    // an agent's write to the book (#458, ADR 0029): a holding recorded, the rules it took over, and a
    // close corrected — only what changed said
    { fn: "agentHoldingNotice", name: "a put spread recorded, its short leg first", args: [null, agentHolding()] },
    { fn: "agentHoldingNotice", name: "a ratio recorded at a debit typed finer, one contract",
      args: [null, agentHolding({
        legs: [{ side: "short", option_type: "CALL", strike: 7300, qty: 2 }, { side: "long", option_type: "CALL", strike: 7350 }],
        contracts: 1, entry: -0.125,
      })] },
    { fn: "agentHoldingNotice", name: "a holding with no entry and no open day says neither",
      args: [null, agentHolding({ entry: null, opened_at: null })] },
    { fn: "agentHoldingNotice", name: "a holding recorded names the rule it took over",
      args: [null, agentHolding(), [agentRule()]] },
    { fn: "agentHoldingNotice", name: "and several, sorted",
      args: [null, agentHolding(), [
        agentRule({ code: "US.SPXW261218P6800000", field: "option_delta", combo: false, threshold: 0.2 }),
        agentRule(), agentRule({ code: "1218-6750", threshold: 3 }),
      ]] },
    { fn: "agentHoldingNotice", name: "a close's exit and day corrected",
      args: [agentClosed, { ...agentClosed, exit: 0.35, closed_on: "2026-11-19" }] },
    { fn: "agentHoldingNotice", name: "a close's exit corrected to a long's sale", args: [agentClosed, { ...agentClosed, exit: -1.5 }] },
    { fn: "agentHoldingNotice", name: "a close's day corrected alone", args: [agentClosed, { ...agentClosed, closed_on: "2026-11-17" }] },
    { fn: "agentHoldingNotice", name: "a blank exit filled in", args: [{ ...agentClosed, exit: null }, agentClosed] },
    { fn: "agentHoldingNotice", name: "a correction that changed nothing", args: [agentClosed, agentClosed] },
    { fn: "agentHoldingNotice", name: "a holding's contracts corrected",
      args: [agentHolding(), agentHolding({ contracts: 3 })] },
    { fn: "agentHoldingNotice", name: "a stored count that is none, corrected",
      args: [agentHolding({ contracts: null }), agentHolding({ contracts: 3 })] },
    { fn: "agentHoldingNotice", name: "a leg's quantity corrected",
      args: [agentHolding(), agentHolding({ legs: [{ side: "long", option_type: "PUT", strike: 6750, qty: 3 }, { side: "short", option_type: "PUT", strike: 6800 }] })] },
    { fn: "agentHoldingNotice", name: "a leg's quantity corrected down, its short leg named with a real minus",
      args: [agentHolding({ legs: [{ side: "long", option_type: "PUT", strike: 6750 }, { side: "short", option_type: "PUT", strike: 6800, qty: 2 }] }), agentHolding()] },
    { fn: "agentHoldingNotice", name: "a count and a leg corrected together, in one line",
      args: [agentHolding(), agentHolding({ contracts: 4, legs: [{ side: "long", option_type: "PUT", strike: 6750, qty: 2 }, { side: "short", option_type: "PUT", strike: 6800 }] })] },
    // a message Telegram took only when it was tried again (#576): when it was meant for, first
    { fn: "lateNotice", name: "a message tried again says when it was meant for",
      args: ["🤖 agent muted 1218-6800 |value| ≥ 4.51", at("2026-12-26T14:14:59Z"), "Asia/Singapore"] },
    { fn: "lateNotice", name: "a message of several lines, meant for midnight",
      args: ["one\ntwo %s", at("2026-12-26T16:00:00Z"), "Asia/Singapore"] },
    { fn: "lateNotice", name: "in New York", args: ["one", at("2026-12-26T14:14:59Z"), "America/New_York"] },
    // a holding at its Target (#578): the prices to two places, the share a whole percent
    { fn: "targetNotice", name: "a condor under its target",
      args: [{ name: "FEB_CONDOR", target: 4.2, entry: 8.4, cost: 4.15, dte: 34 }] },
    { fn: "targetNotice", name: "exactly at it on its last day, prices that tie rounded away from zero",
      args: [{ name: "FEB_CONDOR", target: 3.4375, entry: 6.875, cost: 3.4375, dte: 0 }] },
    { fn: "targetNotice", name: "a share of 62.5% rounds up, as Math.round does",
      args: [{ name: "FEB_CONDOR", target: 4, entry: 8, cost: 3, dte: 34 }] },
    { fn: "targetNotice", name: "a cost below zero takes the real minus",
      args: [{ name: "FEB_CONDOR", target: 4.2, entry: 8.4, cost: -0.05, dte: 34 }] },
    { fn: "targetNotice", name: "a cost a hair below zero is written as none, without a minus",
      args: [{ name: "FEB_CONDOR", target: 4.2, entry: 8.4, cost: -0.003, dte: 34 }] },
    { fn: "targetNotice", name: "a share past what a double holds is a dash",
      args: [{ name: "FEB_CONDOR", target: 0, entry: 5e-324, cost: -1, dte: 34 }] },
    { fn: "alarmTransition", name: "a breach past a finely typed threshold says by how much",
      args: [{ ...single, field: "mid_price", threshold: 4.505 }, 4.506, "1120_7100", state(false, null), alarms, NOW] },
    { fn: "alarmTransition", name: "a gamma back below a five-place threshold",
      args: [{ ...single, field: "option_gamma", threshold: 0.00015 }, 0.0001, "1120_7100", state(true, ago(4000)), alarms, NOW] },
    { fn: "alarmTransition", name: "a hair below its threshold is not at it",
      args: [single, 0.2999999, "1120_7100", state(true, ago(4000)), alarms, NOW] },
    // a spread at 4.60 / 0.40, whose 4.20 is held as 4.199999999999999 (#580)
    { fn: "alarmTransition", name: "exactly at the threshold but for its sum's float noise is a breach",
      args: [{ ...single, field: "mid_price", threshold: 4.2 }, 0.4 - 4.6, "1120_7100", state(false, null), alarms, NOW] },
    { fn: "alarmTransition", name: "and no recovery for a rule already ringing",
      args: [{ ...single, field: "mid_price", threshold: 4.2 }, 0.4 - 4.6, "1120_7100", state(true, ago(600)), alarms, NOW] },
  ],
  /** JavaScript's own rules, which the Python reimplements by hand (ADR 0017).
   *
   *  Every one of these was a docstring claim until now. The five that were measured to diverge on
   *  2026-11-01 are marked; the rest are here because a port that gets `Number("")` wrong would be
   *  wrong everywhere a quote field is empty, and nothing said so.
   */
  js: [
    // Math.round ties toward +Infinity; Python's round ties to even
    { fn: "mathRound", name: "a half rounds up", args: [12.5] },
    { fn: "mathRound", name: "a negative half rounds toward zero, not away", args: [-2.5] },
    { fn: "mathRound", name: "minus a half is negative zero", args: [-0.5] },
    { fn: "mathRound", name: "the largest double below a half rounds down", args: [0.49999999999999994] },
    { fn: "mathRound", name: "NaN stays NaN", args: [NaN] },
    { fn: "mathRound", name: "Infinity stays Infinity", args: [Infinity] },

    // toFixed rounds the EXACT binary value and ties away from zero
    { fn: "toFixed", name: "an exact binary half goes away from zero", args: [0.03125, 4] },
    { fn: "toFixed", name: "a decimal half is below its own value in binary", args: [1.0005, 3] },
    { fn: "toFixed", name: "three decimals of an exact binary half", args: [0.0625, 3] },
    { fn: "toFixed", name: "a negative exact half", args: [-0.03125, 4] },
    { fn: "toFixed", name: "no decimals at all", args: [2.5, 0] },
    { fn: "toFixed", name: "NaN survives", args: [NaN, 2] },
    // `(-0).toFixed(2)` is "0.00", so the number back is +0; a negative that rounds to zero is
    // "-0.00", which is -0: two zeros a plain JSON comparison cannot tell apart (#297's review)
    { fn: "toFixed", name: "a negative zero comes back positive", args: [-0, 2] },
    { fn: "toFixed", name: "a negative that rounds to zero keeps its sign", args: [-0.004, 2] },
    // ten decimals of a large double: `quantize` raised past the default context precision, which
    // the >= 1e21 guard covered only while digits <= 7 — true of every call site in the package,
    // so it was correct because its callers were disciplined (review 2026-11-01)
    { fn: "toFixed", name: "ten decimals of a very large value", args: [1e18, 10] },
    { fn: "toFixed", name: "eight decimals at the edge of the guard", args: [1e20, 8] },
    { fn: "toFixed", name: "above the guard it is returned whole", args: [1e21, 2] },
    { fn: "toFixed", name: "a digit count below zero is refused", args: [1.5, -1] },
    { fn: "toFixed", name: "and one above a hundred", args: [1.5, 101] },

    // Number() on what a quote field can hold
    { fn: "number", name: "the empty string is zero, not an error", args: [""] },
    { fn: "number", name: "whitespace is trimmed", args: ["  12.5  "] },
    { fn: "number", name: "a tab and a newline are whitespace too", args: ["\t-3\n"] },
    { fn: "number", name: "null is zero", args: [null] },           // DIVERGED: the port said NaN
    { fn: "number", name: "a bool is one or zero", args: [true] },
    { fn: "number", name: "a hex literal", args: ["0x10"] },        // DIVERGED: the port said NaN
    { fn: "number", name: "a binary literal", args: ["0b101"] },
    { fn: "number", name: "an octal literal", args: ["0o17"] },
    { fn: "number", name: "an exponent", args: ["1.5e3"] },
    { fn: "number", name: "a leading plus", args: ["+7"] },
    { fn: "number", name: "the word Infinity", args: ["Infinity"] },
    { fn: "number", name: "and negative Infinity", args: ["-Infinity"] },
    { fn: "number", name: "trailing rubbish is not a number", args: ["12abc"] },
    { fn: "number", name: "an empty array is zero", args: [[]] },   // DIVERGED: the port said NaN
    { fn: "number", name: "a one-element array is that element", args: [[5]] },
    { fn: "number", name: "a longer array is not a number", args: [[1, 2]] },
    { fn: "number", name: "an object is not a number", args: [{}] },
    { fn: "number", name: "a signed hex literal is not a number", args: ["-0x10"] },
    // the four the port got wrong, each measured against real JavaScript (review 2026-11-01)
    { fn: "number", name: "a nested array is its own join, so one element deep is that element",
      args: [[[5]]] },
    { fn: "number", name: "and an empty nested array is zero", args: [[[]]] },
    { fn: "number", name: "a nested array of two is not a number", args: [[1, [2]]] },
    // \d matches every Unicode decimal digit, and Python's float() accepts them
    { fn: "number", name: "an Arabic-Indic digit is not a number", args: ["\u0661\u0662\u0663"] },
    // int() tolerates separators, a sign and inner whitespace; StringNumericLiteral does not
    { fn: "number", name: "a hex literal with a separator is not a number", args: ["0x1_0"] },
    { fn: "number", name: "a hex literal with an inner sign is not a number", args: ["0x+10"] },
    { fn: "number", name: "a binary literal with a separator is not a number", args: ["0b1_1"] },

    // truthiness
    { fn: "truthy", name: "zero is falsy", args: [0] },
    { fn: "truthy", name: "the string zero is not", args: ["0"] },
    { fn: "truthy", name: "the empty string is falsy", args: [""] },
    { fn: "truthy", name: "null is falsy", args: [null] },
    { fn: "truthy", name: "NaN is falsy", args: [NaN] },
    { fn: "truthy", name: "an empty array is TRUTHY", args: [[]] },  // DIVERGED: the port said false
    { fn: "truthy", name: "an empty object is truthy too", args: [{}] },
    { fn: "truthy", name: "a negative number is truthy", args: [-1] },
  ],
  /** What the sweep decides about a rule it cannot evaluate, and one that has expired (ADR 0017). */
  lifecycle: [
    // the reason a figure did not arrive, in the words the notice uses
    { fn: "silenceReason", name: "a leg with no quote at all", args: [combo, new Set([SP, SC, LC])] },
    { fn: "silenceReason", name: "two legs missing, named in sorted order",
      args: [combo, new Set([SC, LC])] },
    // the put is EARLIER in the combo's legs and LATER in sorted order, so this is the case that
    // tells the two apart — a sweep's notice must not depend on how the structure was entered
    { fn: "silenceReason", name: "sorted, not in the order the legs were entered",
      args: [combo, new Set([SP, LC])] },
    { fn: "silenceReason", name: "every leg priced, so the field itself is missing",
      args: [combo, new Set([LP, SP, SC, LC])] },
    { fn: "silenceReason", name: "a single contract with no quote", args: [single, new Set()] },
    // sent, and still no figure: text where a number belongs is said to be one, never missing
    { fn: "silenceReason", name: "a field sent as text is not a number, not missing",
      args: [{ ...single, field: "option_type" }, new Set([single.code]),
        { [single.code]: { code: single.code, option_type: "CALL" } }] },
    { fn: "silenceReason", name: "a field the quote does not carry is still missing",
      args: [single, new Set([single.code]), { [single.code]: { code: single.code } }] },
    { fn: "silenceVerdict", name: "a field sent as a flag is quarantined as not a number",
      args: [{ ...single, field: "suspension" }, new Set([single.code]), 0, 1,
        { [single.code]: { code: single.code, suspension: false } }] },

    // the run of silence, and where it ends
    { fn: "silenceVerdict", name: "a first silent sweep only counts",
      args: [single, new Set(), 0, 3] },
    { fn: "silenceVerdict", name: "one short of the limit still only counts",
      args: [single, new Set(), 1, 3] },
    { fn: "silenceVerdict", name: "reaching the limit quarantines and says so",
      args: [single, new Set(), 2, 3] },
    { fn: "silenceVerdict", name: "a limit of one quarantines on the first sweep",
      args: [single, new Set(), 0, 1] },
    // 0 only logs: quarantine is OBSERVED, never declared, and what a provider serves depends on
    // the account rather than on its code
    { fn: "silenceVerdict", name: "a limit of zero never quarantines, however long the run",
      args: [single, new Set(), 99, 0] },
    { fn: "silenceVerdict", name: "the count is forgotten rather than held at the limit",
      args: [single, new Set(), 5, 3] },

    // the hold (#380): a price rule whose legs came back with no two-sided quote is neither
    // evaluated nor counted — moomoo quotes every option 0/0 out of hours, and IB Gateway no sides
    { fn: "holdsWithoutQuote", name: "every leg back with no book",
      args: [combo, Object.fromEntries([LP, SP, SC, LC].map((c) => [c, NO_BOOK]))] },
    { fn: "holdsWithoutQuote", name: "one leg quoted and the rest not, as at the open",
      args: [combo, { [LP]: BOOK, [SP]: NO_BOOK, [SC]: NO_BOOK, [LC]: NO_BOOK }] },
    { fn: "holdsWithoutQuote", name: "a single contract with no book",
      args: [{ ...single, field: "mid_price", threshold: 5 }, { [SC]: NO_BOOK }] },
    { fn: "holdsWithoutQuote", name: "a leg that never came back is silence, not a hold",
      args: [combo, { [LP]: NO_BOOK, [SP]: NO_BOOK, [SC]: NO_BOOK }] },
    { fn: "holdsWithoutQuote", name: "a rule on another field is never held",
      args: [single, { [SC]: NO_BOOK }] },
    { fn: "holdsWithoutQuote", name: "a rule with its price is not held",
      args: [combo, Object.fromEntries([LP, SP, SC, LC].map((c) => [c, BOOK]))] },

    // what becomes of a monitor whose expiry has passed
    { fn: "expiryVerdict", name: "not expired yet, so nothing happens",
      args: [{ code: "1120_7100", strike_date: "2026-11-20", enabled: true, rule: expiring }, "2026-11-19", 7] },
    { fn: "expiryVerdict", name: "expiry day itself is not past",
      args: [{ code: "1120_7100", strike_date: "2026-11-20", enabled: true, rule: expiring }, "2026-11-20", 7] },
    { fn: "expiryVerdict", name: "the day after expiry mutes with a notice",
      args: [{ code: "1120_7100", strike_date: "2026-11-20", enabled: true, rule: expiring }, "2026-11-21", 7] },
    { fn: "expiryVerdict", name: "already muted, so the mute is not announced twice",
      args: [{ code: "1120_7100", strike_date: "2026-11-20", enabled: false, rule: expiring }, "2026-11-21", 7] },
    { fn: "expiryVerdict", name: "past the retention window it is removed, quietly if already muted",
      args: [{ code: "1120_7100", strike_date: "2026-11-20", enabled: false, rule: expiring }, "2026-11-28", 7] },
    // retention 0: it never got the muted notice, so the removal is what says anything at all
    { fn: "expiryVerdict", name: "zero retention removes the day after, and says so",
      args: [{ code: "1120_7100", strike_date: "2026-11-20", enabled: true, rule: expiring }, "2026-11-21", 0] },
    { fn: "expiryVerdict", name: "the retention boundary itself is not past",
      args: [{ code: "1120_7100", strike_date: "2026-11-20", enabled: false, rule: expiring }, "2026-11-27", 7] },

    // the other two faults a sweep quarantines for. `silenceVerdict` above counts sweeps because a
    // figure may yet arrive; these two are facts already stated, so one sweep settles them.
    { fn: "unreadableNotice", name: "a row that cannot be hydrated at all", args: ["1120_IC"] },

    { fn: "unknownContractVerdict", name: "a single contract the provider does not carry",
      args: [single, new Set([SC])] },
    { fn: "unknownContractVerdict", name: "nothing unknown, so the rule stands",
      args: [single, new Set([LP])] },
    { fn: "unknownContractVerdict", name: "one delisted leg takes the whole combo",
      args: [combo, new Set([SP])] },
    // the put is EARLIER in the combo's legs and LATER in sorted order, the case that tells the two
    // apart: a notice must not depend on how the structure was entered (silenceReason's rule)
    { fn: "unknownContractVerdict", name: "named in sorted order, not the order entered",
      args: [combo, new Set([SP, LC])] },
    { fn: "unknownContractVerdict", name: "every leg gone", args: [combo, new Set([LP, SP, SC, LC])] },
    // an unknown set naming codes this rule does not watch says nothing about this rule: the batch
    // is the whole watchlist's, so most of what it refuses belongs to somebody else
    { fn: "unknownContractVerdict", name: "another rule's unknown contract is not this rule's fault",
      args: [single, new Set([LP, SP, LC])] },

    { fn: "addDays", name: "across a month end", args: ["2026-11-28", 7] },
    { fn: "addDays", name: "backwards across a month end", args: ["2026-12-03", -7] },
    { fn: "addDays", name: "across a leap day", args: ["2028-02-28", 2] },
  ],
  monitor: [
    { fn: "monitorLegCodes", name: "a combo", args: [combo] },
    { fn: "monitorLegCodes", name: "a single contract", args: [single] },
    { fn: "monitorContracts", name: "a single contract", args: [single] },
    { fn: "monitorContracts", name: "a combo", args: [combo] },
    { fn: "monitorContracts", name: "a ratio, its quantity as repeats (#351)", args: [ratioCombo] },
    { fn: "comboFieldError", name: "IV is never summed", args: ["option_implied_volatility"] },
    { fn: "comboFieldError", name: "mid is", args: ["mid_price"] },
    { fn: "watchFieldError", name: "a greek is watchable", args: ["option_delta"] },
    { fn: "watchFieldError", name: "the derived mid is watchable", args: ["mid_price"] },
    { fn: "watchFieldError", name: "a quote's text is not a figure", args: ["option_type"] },
    { fn: "watchFieldError", name: "nor a word the bot did not know", args: ["abs"] },
    { fn: "watchFieldError", name: "nor a field's name in another case", args: ["Option_Delta"] },
    { fn: "comboFieldSum", name: "a condor's mids", args: [combo, quotes, "mid_price"] },
    { fn: "comboFieldSum", name: "no partial sums", args: [combo, missingShortPut, "mid_price"] },
    // a row that predates the rule, where every leg reports an IV: the condor's signs cancel to 0,
    // which is a figure, and the guard answers no figure at all. The library's port had no guard and
    // answered 0 for this, held by no case until the backend's watchlist port asked (2026-11-09)
    { fn: "comboFieldSum", name: "never an implied volatility, whatever the legs report",
      args: [combo, quotes, "option_implied_volatility"] },
    { fn: "monitorValue", name: "a single contract", args: [single, quotes] },
    { fn: "monitorValue", name: "a combo", args: [combo, quotes] },
    { fn: "monitorValue", name: "unpriced", args: [single, {}] },
    // text read as a figure is NaN, which compared false with everything: no figure at all instead
    { fn: "monitorValue", name: "a text field is no figure",
      args: [{ ...single, field: "option_type" }, { [single.code]: { code: single.code, option_type: "CALL" } }] },
    { fn: "monitorValue", name: "a flag is no figure, though JavaScript reads true as 1",
      args: [{ ...single, field: "suspension" }, { [single.code]: { code: single.code, suspension: true } }] },
    { fn: "monitorValue", name: "a numeric string is a figure",
      args: [single, { [single.code]: { code: single.code, option_delta: "0.25" } }] },
    { fn: "comboFieldSum", name: "a leg reading text is no sum",
      args: [combo, Object.fromEntries(Object.entries(quotes).map(([c, q], i) =>
        [c, i === 0 ? { ...q, mid_price: "n/a" } : q])), "mid_price"] },
    { fn: "comboFieldSum", name: "a quantity multiplies its leg (#351)", args: [ratioCombo, quotes, "option_delta"] },
    { fn: "monitorValue", name: "a ratio (#351)", args: [ratioCombo, quotes] },
    { fn: "thresholdFill", name: "halfway above", args: [0.15, 0.3, "above", "abs"] },
    // a garbage quote field makes monitorValue NaN (js.number), and a NaN fill reached the bar's
    // width as "NaN%" here and a ValueError there. No figure is the answer both can give.
    { fn: "thresholdFill", name: "a NaN reading is no figure, not a fill",
      args: [NaN, 0.3, "above", "abs"] },
    { fn: "thresholdFill", name: "a NaN threshold is no figure either",
      args: [1, NaN, "above", "abs"] },
    // a denormal threshold divides to infinity, which still clamps as it always did
    { fn: "thresholdFill", name: "a threshold too small to divide by clamps full",
      args: [1, 5e-324, "above", "signed"] },
    { fn: "thresholdFill", name: "12.5 rounds to even", args: [0.125, 1, "above", "abs"] },
    { fn: "thresholdFill", name: "13.5 rounds to even", args: [0.135, 1, "above", "abs"] },
    { fn: "thresholdFill", name: "past the threshold is full", args: [0.5, 0.3, "above", "abs"] },
    { fn: "thresholdFill", name: "below", args: [4, 2, "below", "abs"] },
    { fn: "thresholdFill", name: "below at zero", args: [0, 2, "below", "abs"] },
    { fn: "thresholdFill", name: "abs of a negative", args: [-0.15, 0.3, "above", "abs"] },
    { fn: "thresholdFill", name: "signed and negative", args: [-0.15, 0.3, "above", "signed"] },
    { fn: "thresholdFill", name: "no value", args: [null, 0.3, "above", "abs"] },
    { fn: "thresholdFault", name: "abs needs a positive threshold", args: ["abs", 0] },
    { fn: "thresholdFault", name: "signed may be negative", args: ["signed", -1.5] },
    { fn: "thresholdFault", name: "signed may not be zero", args: ["signed", 0] },
    { fn: "isBreached", name: "exactly at the threshold, above", args: [0.3, 0.3, "above", "abs"] },
    { fn: "isBreached", name: "just under, above", args: [0.2999, 0.3, "above", "abs"] },
    { fn: "isBreached", name: "exactly at the threshold, below", args: [2, 2, "below", "abs"] },
    { fn: "isBreached", name: "abs ignores the sign", args: [-0.31, 0.3, "above", "abs"] },
    { fn: "isBreached", name: "signed below a negative threshold", args: [-2.1, -2, "below", "signed"] },
    // a figure is a sum of mids, and the sum's float noise is not a distance from the threshold (#580):
    // 4.60 - 0.40 is 4.199999999999999, and 10.55 - 6.35 is 4.200000000000001
    ...(["isBreached", "thresholdDistance"] as const).flatMap((fn) => [
      { fn, name: "exactly at it, the noise under it, above", args: [4.6 - 0.4, 4.2, "above", "abs"] },
      { fn, name: "exactly at it, the noise under it, above, of a figure below zero",
        args: [0.4 - 4.6, 4.2, "above", "abs"] },
      { fn, name: "exactly at it, the noise over it, below", args: [10.55 - 6.35, 4.2, "below", "abs"] },
      { fn, name: "exactly at it, the noise under it, signed above", args: [4.6 - 0.4, 4.2, "above", "signed"] },
      { fn, name: "exactly at it, the noise over it, signed below", args: [0.4 - 4.6, -4.2, "below", "signed"] },
      { fn, name: "exactly at it, the noise past it, above", args: [10.55 - 6.35, 4.2, "above", "abs"] },
      { fn, name: "exactly at it, the noise past it, below", args: [4.6 - 0.4, 4.2, "below", "abs"] },
      { fn, name: "a contract's mid of 0.60 and 0.70 against 0.65", args: [(0.6 + 0.7) / 2, 0.65, "above", "abs"] },
      { fn, name: "half a cent short, above", args: [4.195, 4.2, "above", "abs"] },
      { fn, name: "half a cent short, below", args: [4.205, 4.2, "below", "abs"] },
      { fn, name: "half a cent short, signed above", args: [4.195, 4.2, "above", "signed"] },
      { fn, name: "half a cent short, signed below", args: [-4.195, -4.2, "below", "signed"] },
      { fn, name: "a gamma just short of a five-place threshold", args: [0.0001499, 0.00015, "above", "abs"] },
      { fn, name: "one part in the eighth place short", args: [0.59999999, 0.6, "above", "abs"] },
      // a threshold smaller than the noise dropped elsewhere is measured by its own size
      { fn, name: "short of a threshold below the eighth place", args: [0.9e-9, 1e-9, "above", "abs"] },
      { fn, name: "nothing at all against a threshold below the eighth place", args: [0, 1e-9, "above", "abs"] },
      { fn, name: "nothing at all against a signed one", args: [0, -1e-9, "below", "signed"] },
      { fn, name: "at a threshold below the eighth place", args: [1e-9, 1e-9, "above", "abs"] },
      { fn, name: "nothing at all against the smallest number there is", args: [0, 5e-324, "above", "abs"] },
      { fn, name: "one contract short of a million", args: [999_999, 1_000_000, "above", "abs"] },
      { fn, name: "one short of the largest whole number a double counts to",
        args: [9_007_199_254_740_990, 9_007_199_254_740_991, "above", "abs"] },
      { fn, name: "an infinite figure", args: [Infinity, 4.2, "above", "abs"] },
      { fn, name: "an infinite figure the other way", args: [-Infinity, 4.2, "above", "signed"] },
      { fn, name: "an infinite figure at an infinite threshold", args: [Infinity, Infinity, "above", "abs"] },
      { fn, name: "a zero below zero at a threshold of zero", args: [-0, 0, "below", "signed"] },
    ]),
    { fn: "isBreached", name: "a NaN reading breaches nothing", args: [NaN, 4.2, "below", "abs"] },
    { fn: "isBreached", name: "nor does anything a NaN threshold", args: [4.2, NaN, "below", "abs"] },
    // isBreached said as a number: at or below zero exactly when it breaches, at the threshold too
    { fn: "thresholdDistance", name: "room left, above", args: [2, 6.01, "above", "abs"] },
    { fn: "thresholdDistance", name: "room left, below", args: [4, 2, "below", "abs"] },
    { fn: "thresholdDistance", name: "zero exactly at the threshold, above", args: [0.3, 0.3, "above", "abs"] },
    { fn: "thresholdDistance", name: "zero exactly at the threshold, below", args: [2, 2, "below", "abs"] },
    { fn: "thresholdDistance", name: "negative past the threshold", args: [0.31, 0.3, "above", "abs"] },
    { fn: "thresholdDistance", name: "abs measures the magnitude", args: [-0.15, 0.3, "above", "abs"] },
    { fn: "thresholdDistance", name: "signed measures the raw value", args: [-0.15, 0.3, "above", "signed"] },
    { fn: "thresholdDistance", name: "signed below a negative threshold",
      args: [-2.1, -2, "below", "signed"] },
    { fn: "thresholdDistance", name: "anything not below is above", args: [2, 6, "sideways", "abs"] },
    { fn: "thresholdDistance", name: "no value", args: [null, 0.3, "above", "abs"] },
    { fn: "thresholdDistance", name: "a NaN reading is no distance", args: [NaN, 0.3, "above", "abs"] },
    { fn: "thresholdDistance", name: "nor is a NaN threshold", args: [1, NaN, "above", "abs"] },
  ],
  exit: [
    { fn: "dteAtOpen", name: "45 DTE", args: [EXP, "2026-10-06"] },
    { fn: "dteAtOpen", name: "compact dates", args: ["20261120", "20261006"] },
    { fn: "onPace", name: "halfway in time", args: [3, 45, 22] },
    { fn: "onPace", name: "on the day it was opened", args: [3, 45, 45] },
    { fn: "onPace", name: "later than it was opened is no figure", args: [3, 45, 46] },
    { fn: "onPace", name: "no entry", args: [null, 45, 22] },
    { fn: "exitLevels", name: "a credit, calm", args: [3, 45, 30, policy, 1.9] },
    // the OPTIONAL argument left off, which no case did until now: a default is only compared
    // where a case omits it, and `costToClose` defaults to null — the figure a holding has before
    // its first sweep
    { fn: "exitLevels", name: "no cost to close yet, so the argument is left off",
      args: [3, 45, 30, policy] },
    { fn: "exitLevels", name: "a credit at its stop", args: [3, 45, 30, policy, 6] },
    { fn: "exitLevels", name: "a credit at its target", args: [3, 45, 30, policy, 1.5] },
    // a cost is a sum of mids, and the sum's float noise is not a distance from the level (#578):
    // 10.55 - 6.35 is 4.200000000000001, and 17.15 - 0.35 is 16.799999999999997
    { fn: "exitLevels", name: "exactly at the target, the sum's float noise above it",
      args: [8.4, 45, 30, policy, 10.55 - 6.35] },
    { fn: "exitLevels", name: "exactly at the stop, the sum's float noise under it",
      args: [8.4, 45, 30, policy, 17.15 - 0.35] },
    { fn: "exitLevels", name: "half a cent short of the target", args: [8.4, 45, 30, policy, 4.205] },
    { fn: "exitLevels", name: "half a cent short of the stop", args: [8.4, 45, 30, policy, 16.795] },
    // an Entry worked out from a total is stored to four places, so its half has a fifth, and four
    // places would call these reached
    { fn: "exitLevels", name: "short of a target with a fifth decimal", args: [8.3999, 45, 30, policy, 4.2] },
    { fn: "exitLevels", name: "short of a stop with a fifth decimal",
      args: [8.4001, 45, 30, { ...policy, stopMultiple: 1.5 }, 12.6001] },
    { fn: "exitLevels", name: "a debit has no target or stop", args: [-5, 45, 30, policy, 8] },
    { fn: "exitLevels", name: "target DTE 12.5 rounds up, as Math.round does", args: [3, 50, 30, policy, null] },
    { fn: "exitLevels", name: "manage-by is inclusive", args: [3, 45, 21, policy, 2] },
    { fn: "exitLevels", name: "never declared opened", args: [3, null, 30, policy, 2] },
    { fn: "captured", name: "a credit, a third of it kept", args: [3, 2] },
    { fn: "captured", name: "a credit at its target", args: [3, 1.5] },
    { fn: "captured", name: "closing would cost more than was taken in", args: [3, 6] },
    { fn: "captured", name: "unrounded", args: [6.4, 3.25] },
    { fn: "captured", name: "a debit has no credit to keep", args: [-5, 8] },
    { fn: "captured", name: "nor has a zero entry", args: [0, 1] },
    { fn: "captured", name: "no entry", args: [null, 1.9] },
    { fn: "captured", name: "no cost to close yet", args: [3, null] },
    { fn: "captured", name: "a NaN cost to close is no share", args: [3, NaN] },
    // an Entry has no lower limit, and a share of one this small is past what a double holds (#574)
    { fn: "captured", name: "nor is one past what a double holds", args: [5e-324, 1] },
    { fn: "captured", name: "nor one past it the other way", args: [5e-324, -1] },
  ],
  // --- the payoff at expiry (#291): legs, an Entry and a count, and no market data at all ---
  payoff: [
    { fn: "payoffAtExpiry", name: "a short put spread",
      args: [putSpread.legs, 1.6, 1] },
    { fn: "payoffAtExpiry", name: "a short call spread, two contracts",
      args: [callSpread.legs, 1.4, 2] },
    { fn: "payoffAtExpiry", name: "a four-leg condor, its legs in any order", args: [condor.legs, 3.0, 2] },
    // a debit is a NEGATIVE entry (ADR 0013): bought for 10, worth the width at most
    { fn: "payoffAtExpiry", name: "a long put spread",
      args: [[{ side: "long", option_type: "PUT", strike: 6500 }, { side: "short", option_type: "PUT", strike: 6450 }], -10, 1] },
    // what the add form's preview is for: the put spread's sides swapped, so the credit can never
    // be lost — its lowest P&L is POSITIVE
    { fn: "payoffAtExpiry", name: "a wrong-sign leg: a credit taken on a spread that was bought",
      args: [[{ side: "long", option_type: "PUT", strike: 6500 }, { side: "short", option_type: "PUT", strike: 6450 }], 1.6, 1] },
    // the call spread's long leg entered as short: no floor at all
    { fn: "payoffAtExpiry", name: "a wrong-sign leg: both calls short",
      args: [[{ side: "short", option_type: "CALL", strike: 7100 }, { side: "short", option_type: "CALL", strike: 7150 }], 1.4, 1] },
    { fn: "payoffAtExpiry", name: "a long call has no ceiling", args: [[{ side: "long", option_type: "CALL", strike: 7100 }], -20, 1] },
    // SPX stops at zero, so a short put's worst is its strike less the credit
    { fn: "payoffAtExpiry", name: "a short put's loss stops at an index of zero",
      args: [[{ side: "short", option_type: "PUT", strike: 6500 }], 30, 1] },
    { fn: "payoffAtExpiry", name: "an iron butterfly's shared strike, once",
      args: [[{ side: "short", option_type: "CALL", strike: 6900 }, { side: "short", option_type: "PUT", strike: 6900 },
              { side: "long", option_type: "CALL", strike: 6950 }, { side: "long", option_type: "PUT", strike: 6850 }], 30, 1] },
    { fn: "payoffAtExpiry", name: "float noise in the entry, rounded to four places",
      args: [[{ side: "short", option_type: "PUT", strike: 6512.5 }, { side: "long", option_type: "PUT", strike: 6455 }], 0.1 + 0.2, 3] },
    // a leg named twice is held twice: two short puts against one long, crossing between strikes
    { fn: "payoffAtExpiry", name: "a ratio spread, its breakeven between two strikes",
      args: [[{ side: "short", option_type: "PUT", strike: 6500 }, { side: "short", option_type: "PUT", strike: 6500 },
              { side: "long", option_type: "PUT", strike: 6450 }], 1.37, 1] },
    // the same ratio said as a quantity rather than a repeated leg (#351): the same curve
    { fn: "payoffAtExpiry", name: "a ratio spread, its short leg's quantity 2",
      args: [[{ side: "short", option_type: "PUT", strike: 6500, qty: 2 }, { side: "long", option_type: "PUT", strike: 6450 }], 1.37, 1] },
    { fn: "payoffAtExpiry", name: "a call butterfly, 1×2×1",
      args: [[{ side: "long", option_type: "CALL", strike: 7000 }, { side: "short", option_type: "CALL", strike: 7050, qty: 2 },
              { side: "long", option_type: "CALL", strike: 7100 }], -1.25, 2] },
    // a breakeven exactly on a strike is found once, not twice
    { fn: "payoffAtExpiry", name: "a breakeven exactly on a strike",
      args: [[{ side: "short", option_type: "CALL", strike: 7100 }, { side: "long", option_type: "CALL", strike: 7101 }], 1, 1] },
  ],
  vol: [
    { fn: "volAttribution", name: "three days from the day it was opened", args: [chain, condor] },
    { fn: "volAttribution", name: "no sample from the day it was opened", args: [chain.slice(1), condor] },
    { fn: "volAttribution", name: "a market day missing", args: [[chain[0], chain[2]], condor] },
    { fn: "volAttribution", name: "a day without vega", args: [[chain[0], { ...chain[1]!, legs_vega: null }], condor] },
    { fn: "volAttribution", name: "a quantity weighs its leg's move (#351)", args: [chain, ratio] },
    { fn: "paceExplained", name: "the gap at the last close, split", args: [paced, condor, paceLater] },
    { fn: "paceExplained", name: "a quantity weighs its leg's vega (#351)", args: [paced, ratio, paceLater] },
    { fn: "paceExplained", name: "the last row in hours while they run", args: [paced, condor, paceInHours] },
    { fn: "paceExplained", name: "a last row priced before the open (GTH) is skipped: the split at the close before (#416)",
      args: [[paced[0], paced[1], { ...paced[2]!, observed_at: "2026-10-08 04:05:00" }], condor, paceLater] },
    { fn: "paceExplained", name: "a last row priced after the close (GTH) is skipped (#416)",
      args: [[paced[0], paced[1], { ...paced[2]!, observed_at: "2026-10-09 00:30:00" }], condor, paceLater] },
    { fn: "paceExplained", name: "a last row with no observed time is skipped (#416)",
      args: [[paced[0], paced[1], { ...paced[2]!, observed_at: null }], condor, paceLater] },
    { fn: "paceExplained", name: "only the day it was opened", args: [paced.slice(0, 1), condor, paceLater] },
    { fn: "paceExplained", name: "a last row priced in the Curb is skipped (#416)",
      args: [[paced[0], paced[1], { ...paced[2]!, observed_at: "2026-10-08 20:40:00" }], condor, paceLater] },
    { fn: "paceExplained", name: "the only price read overnight: no gap, and why (#416)",
      args: [[{ ...paced[0]!, observed_at: "2026-10-07 00:30:00" }], condor, paceLater] },
    { fn: "paceExplained", name: "samples that begin after the open: what would cover the gap",
      args: [paced.slice(1), condor, paceLater] },
    { fn: "paceExplained", name: "a day missing, named", args: [[paced[0], paced[2]], condor, paceLater] },
    { fn: "paceExplained", name: "a day without IV, named",
      args: [[paced[0], { ...paced[1]!, legs_iv: null }], condor, paceLater] },
    { fn: "paceExplained", name: "nothing recorded", args: [[], condor, paceLater] },
    { fn: "paceExplained", name: "Opened never declared", args: [paced, { ...condor, opened_at: null }, paceLater] },
    // a day kept only for its vol readings (#380) is skipped: Thu 4.40, Fri 3.05, Sat with no cost
    // is split at Friday, the vol part to Friday too
    { fn: "paceExplained", name: "a last day with no Cost to close is skipped, the split at the last close",
      args: [[{ ...paced[0]!, cost_to_close: 4.4 }, { ...paced[1]!, cost_to_close: 3.05 },
        { ...paced[2]!, cost_to_close: null }], condor, paceLater] },
    { fn: "paceExplained", name: "a costless day between two closes is not the end of the split",
      args: [[paced[0], { ...paced[1]!, cost_to_close: null }, paced[2]], condor, paceLater] },
    { fn: "paceExplained", name: "no Cost to close on any day",
      args: [paced.map((p) => ({ ...p, cost_to_close: null })), condor, paceLater] },
    { fn: "paceExplained", name: "no Entry, so no On-pace and no gap", args: [paced, { ...condor, entry: null }, paceLater] },
    { fn: "paceExplained", name: "no On-pace at a DTE beyond the open's",
      args: [[{ ...paced[0]!, dte: 46 }], condor, paceLater] },
    { fn: "paceExplained", name: "a net vega of zero covers nothing",
      args: [paced.slice(0, 2).map((s) => ({ ...s, legs_vega: Object.fromEntries(Object.keys(s.legs_vega!).map((c) => [c, 2])) })), condor, paceLater] },
    { fn: "paceExplained", name: "a net vega below display precision covers nothing",
      args: [paced.slice(0, 2).map(cancelling), condor, paceLater] },
    { fn: "paceExplained", name: "a leg's vega missing at the last close",
      args: [[paced[0], { ...paced[1]!, legs_vega: { [LP]: 2, [SP]: 3.1 } }], condor, paceLater] },
  ],
};
