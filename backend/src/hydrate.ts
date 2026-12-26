/** Stored rows into the shapes the domain works in (ADR 0009, phase 5).
 *
 *  The split is deliberate: a row holds `legs` as JSON text and `enabled` as 0 or 1, because that is
 *  what SQLite holds and what the Python wrote. The domain holds parsed legs and real booleans. One
 *  of the two has to be converted, and doing it here means no row type ever claims to be something
 *  it is not and no domain function ever parses JSON.
 *
 *  **A row is CHECKED on its way in, not cast** (#266). The conversion was a cast, so legs that
 *  parsed but were not legs — a leg with no sign, a side of "sold" — reached the maths, which swept
 *  them with a NaN where the sign should be, while the Python port's models refused the same row and
 *  quarantined it: two backends acting differently on one database file with every gate green. Now
 *  a row is refused HERE, before any figure is computed from it, and every caller that can meet one
 *  already hydrates inside a guard: the sweep quarantines a rule it cannot read and leaves out a
 *  holding (`engine/sweeper.ts`), and every reader of the book lists an unreadable holding apart,
 *  with this reader's words, rather than failing on it (#422). Legs that are not JSON at all are refused the same way, with JSON.parse's
 *  error as the cause.
 *
 *  What is checked is what the domain's TYPES say, and every stored value a reply, a figure or the sweep
 *  could not use, so that **no reader finds a fault in a row this passed** (#574). Each, refused later,
 *  failed the whole book or the whole watchlist for one row's sake (#422's review, #572): a strike date,
 *  an Opened or a stored time that is no such thing, an Entry, Exit, strike, threshold or contract count
 *  that is infinite or past `limits.ts`, a quantity past counting, a holding's legs that are null. So a
 *  row's columns are checked even where the domain's shape does not carry them (`created_at`, `exit`).
 *  Two of a rule's are deliberately not, `last_value` and `last_checked_at`: the sweep writes both again
 *  each time, so what is there is never worth switching a rule off for, and `GET /monitors` leaves the
 *  one it cannot send empty. Nor is a holding's `closed_on` or `qty_corrected_at` that is no date, which
 *  every reader copes with. A threshold of 0 is the domain's to refuse, and already is.
 *  The first fault in field order is the one named, in words the Python's `hydrate.py` repeats exactly,
 *  because `/positions/values`, `GET /positions` and the bot list an unreadable holding with them, and
 *  the routes that need its legs answer 422 with them (#422). Only a hand edit, a bad import or a
 *  damaged restore writes such a row; the write paths validate.
 */
import type { RuleShape } from "optionality/domain/alarm";
import { normalizeStrikeDate } from "optionality/domain/contract";
import type { Leg, Position, Side } from "optionality/domain/position";
import type { Monitor, MonitorLeg } from "optionality/domain/monitor";
import { finiteOrNull, fromSqliteJson } from "./db/values.ts";
import type { MonitorRow, PositionRow } from "./db/rows.ts";
import { readsAsATime } from "./db/time.ts";
import { MAX_CONTRACTS, MAX_FIGURE } from "./limits.ts";

/** A test of one stored value, and the words for what it must be. */
type Rule = readonly [test: (value: unknown) => boolean, must: string];

const TEXT: Rule = [(v) => typeof v === "string", "text"];
const TEXT_OR_NULL: Rule = [(v) => v === null || typeof v === "string", "text or null"];
const NUMBER: Rule = [(v) => typeof v === "number", "a number"];
const NUMBER_OR_NULL: Rule = [(v) => v === null || typeof v === "number", "a number or null"];
const WHOLE: Rule = [(v) => Number.isInteger(v), "a whole number"];
const SIGN: Rule = [(v) => v === 1 || v === -1, "1 or -1"];
const OPTION_TYPE: Rule = [(v) => v === "CALL" || v === "PUT", '"CALL" or "PUT"'];
const SIDE: Rule = [(v) => v === "short" || v === "long", '"short" or "long"'];
const QTY: Rule = [(v) => Number.isInteger(v) && (v as number) >= 1, "a whole number, 1 or more"];
/** ...and one a double still counts by ones: a quantity past it multiplied the figures into ones no
 *  reply can carry (#572). A second rule, after `QTY`, so 1.5 is still told it must be whole. */
const COUNTABLE: Rule = [(v) => (v as number) <= Number.MAX_SAFE_INTEGER, `at most ${Number.MAX_SAFE_INTEGER}`];
/** Text the domain reads as a date, `2026-12-18` or `20261218`. */
export function readsAsADate(v: unknown): boolean {
  if (typeof v !== "string") return false;
  try {
    normalizeStrikeDate(v);
    return true;
  } catch {
    return false;
  }
}
/** An expiry. Checked here because a holding or a rule whose expiry is no date cannot be valued, priced
 *  or counted down — and refused anywhere later it failed the whole book (#422's review) or every rule's
 *  price (#574) with "invalid strike_date". */
const EXPIRY: Rule = [readsAsADate, "a date"];
/** A holding's Opened and its Entry, held to the same for the same reason (#572): each asked after its
 *  type, so a value of the wrong type is still told which it must be. */
const DATE_OR_NULL: Rule = [(v) => v === null || readsAsADate(v), "a date or null"];
const FINITE_OR_NULL: Rule = [(v) => v === null || Number.isFinite(v), "a finite number or null"];
/** A figure no larger, either side of zero, than `limits.ts` lets one be typed (#574). The comparison
 *  refuses an infinity by itself; asked after the type, so text is still told it must be a number. */
const within = (most: number): Rule =>
  [(v) => v === null || ((v as number) >= -most && (v as number) <= most), `between -${most} and ${most}`];
const FIGURE = within(MAX_FIGURE);
const COUNT = within(MAX_CONTRACTS);
/** A stored time, for the replies that say it and the sweep that reckons from it (#574). */
const TIME: Rule = [readsAsATime, "a time"];
const TIME_OR_NULL: Rule = [(v) => v === null || readsAsATime(v), "a time or null"];

/** Reads one row's values, refusing the first that is not what its rule says. */
function reader(kind: string, name: unknown) {
  const label = typeof name === "string" ? `${kind} ${name}` : `a ${kind}`;
  const refuse = (path: string, must: string): never => {
    throw new Error(`${label} cannot be read: ${path} must be ${must}`);
  };
  // more than one rule is asked in order, and the first that the value breaks is the one named
  const take = <T>(path: string, value: unknown, ...rules: Rule[]): T => {
    for (const [test, must] of rules) if (!test(value)) refuse(path, must);
    return value as T;
  };
  const list = (path: string, value: unknown): unknown[] =>
    Array.isArray(value) ? value : refuse(path, "a list");
  const fields = (path: string, value: unknown): Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : refuse(path, "an object");
  // JSON.parse's own words are V8's, which no other parser repeats; its error stays as the cause.
  // A NUMBER is what SQLite hands back for legs of '5' (the column's affinity is NUMERIC), and it is
  // read as the number it is; anything else that is not text is refused here, rather than by what
  // JSON.parse happens to make of `String(bytes)`
  const json = (path: string, value: unknown): unknown => {
    if (typeof value === "number") return Number.isFinite(value) ? value : refuse(path, "JSON");
    if (value !== null && typeof value !== "string") return refuse(path, "JSON");
    try {
      return fromSqliteJson<unknown>(value);
    } catch (err) {
      throw new Error(`${label} cannot be read: ${path} must be JSON`, { cause: err });
    }
  };
  return { take, list, fields, json };
}

export function toMonitor(row: MonitorRow): Monitor & { id: string } {
  const { take, list, fields, json } = reader("monitor", row.code);
  const monitor = {
    id: take<string>("id", row.id, TEXT),
    code: take<string>("code", row.code, TEXT),
    strike_date: take<string>("strike_date", row.strike_date, TEXT, EXPIRY),
    option_type: take<string>("option_type", row.option_type, TEXT),
    strike: take<number>("strike", row.strike, NUMBER, FIGURE),
    field: take<string>("field", row.field, TEXT),
    threshold: take<number>("threshold", row.threshold, NUMBER, FIGURE),
    direction: take<string>("direction", row.direction, TEXT),
    compare: take<string>("compare", row.compare, TEXT),
  };
  const stored = json("legs", row.legs);
  const legs = stored === null ? null : list("legs", stored).map((value, i): MonitorLeg => {
    const leg = fields(`legs[${i}]`, value);
    return {
      sign: take<1 | -1>(`legs[${i}].sign`, leg.sign, SIGN),
      option_type: take<"CALL" | "PUT">(`legs[${i}].option_type`, leg.option_type, OPTION_TYPE),
      strike: take<number>(`legs[${i}].strike`, leg.strike, NUMBER, FIGURE),
      // absent is 1, every leg written before #351; present, it multiplies the maths and must be one
      ...(leg.qty === undefined ? {} : { qty: take<number>(`legs[${i}].qty`, leg.qty, QTY, COUNTABLE) }),
    };
  });
  // the columns the domain does not hold, last, so a row with two faults is still told the one it always was
  take("created_at", row.created_at, TIME);
  take("last_alarm_at", row.last_alarm_at, TIME_OR_NULL);
  take("scope", row.scope, TEXT_OR_NULL);
  return { ...monitor, legs };
}

export function toPosition(row: PositionRow): Position & { id: string } {
  const { take, list, fields, json } = reader("position", row.name);
  const position = {
    id: take<string>("id", row.id, TEXT),
    name: take<string>("name", row.name, TEXT),
    strategy: take<string | null>("strategy", row.strategy, TEXT_OR_NULL),
    opened_at: take<string | null>("opened_at", row.opened_at, TEXT_OR_NULL, DATE_OR_NULL),
    strike_date: take<string>("strike_date", row.strike_date, EXPIRY),
    contracts: take<number>("contracts", row.contracts, WHOLE, COUNT),
    entry: take<number | null>("entry", row.entry, NUMBER_OR_NULL, FINITE_OR_NULL, FIGURE),
  };
  const legs = list("legs", json("legs", row.legs)).map((value, i): Leg => {
    const leg = fields(`legs[${i}]`, value);
    return {
      side: take<Side>(`legs[${i}].side`, leg.side, SIDE),
      option_type: take<"CALL" | "PUT">(`legs[${i}].option_type`, leg.option_type, OPTION_TYPE),
      strike: take<number>(`legs[${i}].strike`, leg.strike, NUMBER, FIGURE),
      ...(leg.qty === undefined ? {} : { qty: take<number>(`legs[${i}].qty`, leg.qty, QTY, COUNTABLE) }),
    };
  });
  // ...as in `toMonitor`
  take("created_at", row.created_at, TIME);
  take("exit", row.exit, NUMBER_OR_NULL, FINITE_OR_NULL, FIGURE);
  take("closed_on", row.closed_on, TEXT_OR_NULL);
  return { ...position, legs };
}

/** A stored rule's shape, for the words that name it: read off the row and never refused, because a
 *  damaged rule has to be named too, by whoever lists it and by the sweep that switches it off (#574).
 *  A threshold that is no number is NaN, which `ruleShort` writes as a dash. */
export function storedShape(
  row: Pick<MonitorRow, "field" | "compare" | "direction" | "threshold" | "legs">,
): RuleShape {
  return {
    field: row.field, combo: row.legs !== null, compare: row.compare, direction: row.direction,
    threshold: finiteOrNull(row.threshold) ?? NaN,
  };
}

/** Whether a stored holding reads as one (`toPosition`), for a caller that refuses rather than lists. */
export function canBeRead(row: PositionRow): boolean {
  try {
    toPosition(row);
    return true;
  } catch {
    return false;
  }
}
