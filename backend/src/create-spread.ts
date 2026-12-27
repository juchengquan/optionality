/** Adding spreads in one step: each one's holding, when held, and the Monitors it starts with —
 *  all of it, or none of it (#293, ADR 0023).
 *
 *  The old dashboard made a condor in four requests, a rule and a holding per spread, and a refusal
 *  half way left half a condor behind. Here one request carries the lot, and nothing is written
 *  until everything has passed. The order is create-monitor.ts's, for its reason — everything free
 *  comes before the one step that leaves the machine:
 *
 *    1. what the request says about itself: more legs in all than one probe may ask for
 *       (`MAX_PROBE_LEGS`), a spread that would record nothing, a watched spread carrying a
 *       holding's figures, a rule on a leg the spread does not have, a threshold the rule
 *       refuses, a combo field that does not add up, a name or a rule given twice;
 *    2. the database: a holding of that name, a combo name already meaning other legs, an exact copy
 *       of a rule already there — or, for a HELD spread, an exact copy of a WATCH rule, which it
 *       attaches rather than copies (#501);
 *    3. ONE probe of every leg of every spread, deduplicated — strict as POST /positions and
 *       POST /monitors are, so one Contract the Provider refuses refuses the whole request;
 *    4. one transaction: the holdings, then the Monitors, each linked to what holds its Contracts,
 *       then any older rule the new holdings now cover is adopted, as POST /positions does.
 *
 *  It deletes nothing (#501, ADR 0032, retiring #322's replacement): a held spread's rules are made
 *  BESIDE any rule already on what it watches, a watch rule staying a watch rule, unadopted, and
 *  surviving the holding's close.
 *
 *  It never trades. The only call that leaves the machine is the bounded market-data probe the
 *  two older routes already make (CLAUDE.md's invariants).
 *
 *  Faults are values, with the status they answer as: this has one door, and the wording of every
 *  refusal the older routes share is theirs, word for word, so a form reads the same sentence
 *  whichever route refused it.
 */
import type { DatabaseSync } from "node:sqlite";

import { buildSpxCode } from "optionality/domain/contract";
import { comboFieldError, thresholdFault, watchFieldError } from "optionality/domain/monitor";
import { positionsHolding } from "optionality/domain/position";
import { type QuoteFetcher, verifyContracts } from "optionality/quotes";
import { atomic } from "./db/open.ts";
import {
  findPositionByName, findSameRule, insertMonitor, insertPosition, linkMonitorToPositions,
  positionsForMonitor, updateMonitorFields,
} from "./db/queries/index.ts";
import type { MonitorRow, PositionRow } from "./db/rows.ts";
import { toSqlDatetime } from "./db/time.ts";
import { newId, toSqliteJson } from "./db/values.ts";
import { toPosition } from "./hydrate.ts";
import {
  adoptOrphanMonitors, editedMonitor, linkToPositions, nameTakenWords, otherStructureNamed, rowShort, sameRuleWords,
} from "./monitors.ts";
import {
  DEFAULT_COMBO_FIELD, DEFAULT_COMPARE, DEFAULT_DIRECTION, DEFAULT_SINGLE_FIELD, thresholdError,
} from "./schemas/monitor.ts";
import { DEFAULT_CONTRACTS, storedQty } from "./schemas/position.ts";
import { MAX_PROBE_LEGS } from "./schemas/spread.ts";

export interface SpreadDeps {
  db: DatabaseSync;
  fetchQuotes: QuoteFetcher;
  now: () => Date;
  /** the new rows' ids; uuids unless a door scenario states them (ADR 0021) */
  newId?: () => string;
}

export interface SpreadLeg {
  side: "short" | "long";
  option_type: "CALL" | "PUT";
  strike: number;
  /** how many of the Contract one of the spread holds, 1 when not given (#351) */
  qty?: number;
}

export interface SpreadMonitor {
  option_type?: "CALL" | "PUT";
  strike?: number;
  field?: string;
  threshold: number;
  direction?: string;
  compare?: string;
}

export interface Spread {
  name: string;
  legs: SpreadLeg[];
  held: boolean;
  entry?: number | null;
  contracts?: number;
  opened_at?: string | null;
  monitors: SpreadMonitor[];
}

export interface SpreadsInput {
  strike_date: string;
  spreads: Spread[];
}

export interface SpreadFault {
  status: 409 | 422;
  message: string;
}

/** What was added, by id: the page reads the book again rather than trusting an echo of it. A watch
 *  rule a held spread attached rather than copied (#501) was not added, and is read back from
 *  `/monitors`, linked to the holding. */
export interface Added {
  positions: { id: string; name: string }[];
  monitors: { id: string; code: string; field: string }[];
}

export function isSpreadFault(result: Added | SpreadFault): result is SpreadFault {
  return "status" in result;
}

/** One Monitor, decided: its code, what it watches, and every column it will be written with. */
interface Planned {
  code: string;
  field: string;
  /** the Contracts it watches: the legs for the value, each as many times as its quantity, and the
   *  one contract for a leg */
  contracts: string[];
  columns: Partial<MonitorRow>;
}

const refuse = (message: string, status: 409 | 422 = 422): SpreadFault => ({ status, message });

/** A Monitor of `spread`, as the row it would be, or why it cannot be. */
function plan(
  strikeDate: string, spread: Spread, m: SpreadMonitor, index: number,
): Planned | SpreadFault {
  const which = `monitor ${index + 1} of '${spread.name}'`;
  const onLeg = m.option_type !== undefined || m.strike !== undefined;
  const compare = m.compare ?? DEFAULT_COMPARE;
  const common = {
    threshold: m.threshold, direction: m.direction ?? DEFAULT_DIRECTION, compare,
  };

  if (onLeg) {
    if (m.option_type === undefined || m.strike === undefined) {
      return refuse(`${which} names a leg: give both its option_type and its strike`);
    }
    const { option_type: type, strike } = m;
    if (!spread.legs.some((l) => l.option_type === type && l.strike === strike)) {
      return refuse(`${which} watches ${type} ${strike}, which is not one of its legs`);
    }
    const field = m.field ?? DEFAULT_SINGLE_FIELD;
    const unwatchable = watchFieldError(field);
    if (unwatchable) return refuse(unwatchable);
    if (thresholdFault(compare, m.threshold)) return refuse(thresholdError(compare, m.threshold)!);
    const code = buildSpxCode(strikeDate, type, strike);
    return {
      code, field, contracts: [code],
      columns: { code, strike_date: strikeDate, option_type: type, strike, field, ...common },
    };
  }

  if (spread.legs.length < 2) {
    return refuse(`'${spread.name}' has one leg, so its value is that contract's: watch the leg instead`);
  }
  const field = m.field ?? DEFAULT_COMBO_FIELD;
  const unwatchable = watchFieldError(field);
  if (unwatchable) return refuse(unwatchable);
  const notAdditive = comboFieldError(field);
  if (notAdditive) return refuse(notAdditive);
  if (thresholdFault(compare, m.threshold)) return refuse(thresholdError(compare, m.threshold)!);
  // minus is short (ADR 0013): a credit spread's value is the negative of its cost to close, which
  // `compare: abs` is indifferent to. A leg's quantity goes with it, so the rule values the
  // structure the holding is (#351)
  const legs = spread.legs.map((l) => ({
    sign: l.side === "short" ? -1 : 1, option_type: l.option_type, strike: l.strike, ...storedQty(l.qty),
  }));
  return {
    code: spread.name, field,
    // a multiset, each leg as many times as its quantity (`monitorContracts`), so the rule is "all"
    // of a holding only where it values the structure the holding is (#351)
    contracts: spread.legs.flatMap((l) =>
      Array<string>(l.qty ?? 1).fill(buildSpxCode(strikeDate, l.option_type, l.strike))),
    columns: {
      code: spread.name, strike_date: strikeDate, option_type: "CMB", strike: 0, field,
      legs: toSqliteJson(legs), ...common,
    },
  };
}

/** Step 2, the database: the first clash it finds, or the WATCH rules a held spread attaches.
 *
 *  Only an exact copy clashes (#501): a planned rule with the same code, field, direction, compare
 *  and threshold as one already there. Anything else is made beside what is there, a watch rule's
 *  or another holding's alike. The exact copy is a 409 — unless the spread is held and the rule is
 *  linked to no open holding: a WATCH rule already set on what the owner has now sold, which is
 *  linked to the new holding as it is, its bell kept, rather than made twice. One another open
 *  holding owns is refused, asking for another threshold: a rule is never linked to two holdings
 *  that way. And a combo name means one structure: a spread named as a combo of other legs is
 *  refused. `attaching: false` asks for the 409 alone, which is how a clash the write itself ran
 *  into is answered. */
function inTheWay(
  db: DatabaseSync, spreads: Spread[], planned: Planned[][], attaching: boolean,
): Map<Planned, MonitorRow> | SpreadFault {
  for (const spread of spreads) {
    if (spread.held && findPositionByName(db, spread.name)) {
      return refuse(`position '${spread.name}' already exists`, 409);
    }
  }
  const attached = new Map<Planned, MonitorRow>();
  for (const [i, spread] of spreads.entries()) {
    for (const p of planned[i]!) {
      if (p.columns.legs && otherStructureNamed(db, p.code, p.columns as MonitorRow)) {
        return refuse(nameTakenWords(p.code), 409);
      }
      const there = findSameRule(db, p.columns as MonitorRow);
      if (!there) continue;
      const owner = positionsForMonitor(db, there.id).find((h) => h.closed_on === null);
      if (owner) {
        return refuse(
          `holding '${owner.name}' already has the rule ${rowShort(there)} on (${p.code}, ${p.field}): `
            + "give this one a different threshold",
          409,
        );
      }
      if (!(attaching && spread.held)) return refuse(sameRuleWords(there), 409);
      attached.set(p, there);
    }
  }
  return attached;
}

/** Two legs on one contract: a typo, or a leg that cancels itself. Held twice over is ONE leg with a
 *  quantity (#351), so that "a Contract held twice" stays a fact about two holdings — a roll day.
 *
 *  The words alone, for whatever names the legs: `'<name>'` here, `spread <n>` where
 *  `GET /spreads/quote` refuses the same two things (#452, the owner's decision) — one set of
 *  refusals, so the two routes cannot word them apart. */
export function twiceOverWords(
  label: string, legs: readonly Pick<SpreadLeg, "side" | "option_type" | "strike">[],
): string | null {
  const seen = new Map<string, Pick<SpreadLeg, "side">>();
  for (const l of legs) {
    const key = `${l.option_type} ${l.strike}`;
    const before = seen.get(key);
    if (before) {
      return before.side === l.side
        ? `${label} names ${key} twice: give the one leg a quantity`
        : `${label} is both short and long ${key}`;
    }
    seen.set(key, l);
  }
  return null;
}

function twiceOver(spread: Spread): SpreadFault | null {
  const words = twiceOverWords(`'${spread.name}'`, spread.legs);
  return words === null ? null : refuse(words);
}

const isUniqueClash = (err: unknown) => err instanceof Error && /UNIQUE constraint failed/.test(err.message);

/** A watch rule the checks chose to attach was attached to another open holding before the write: a
 *  second save landing between this one's checks and its transaction. Thrown inside the transaction
 *  so it rolls back and is answered as the checks would answer it, never linking one rule to two
 *  holdings (#501). */
class AttachRaced extends Error {}

export async function createSpreads(deps: SpreadDeps, input: SpreadsInput): Promise<Added | SpreadFault> {
  const { db } = deps;
  const date = input.strike_date;

  // 1. what the request says about itself, starting with its size: the one probe is bounded. LEGS,
  // not legs times quantity: a quantity asks the Provider for nothing more, and a spread names a
  // Contract once (`twiceOver`), so legs are at least the codes the probe asks for (#351)
  const legCount = input.spreads.reduce((n, s) => n + s.legs.length, 0);
  if (legCount > MAX_PROBE_LEGS) {
    return refuse(`this request has ${legCount} legs: at most ${MAX_PROBE_LEGS} in one request`);
  }
  const names = new Set<string>();
  const planned: Planned[][] = [];
  const watched = new Set<string>();
  for (const spread of input.spreads) {
    if (!spread.held && spread.monitors.length === 0) {
      return refuse(`'${spread.name}' is neither held nor watched: nothing would be recorded`);
    }
    const holdingFigures = (spread.entry !== undefined && spread.entry !== null)
      || spread.contracts !== undefined || (spread.opened_at !== undefined && spread.opened_at !== null);
    if (!spread.held && holdingFigures) {
      return refuse(`'${spread.name}' is watched, not held: an entry, a count and an Opened belong to a holding`);
    }
    if (names.has(spread.name)) return refuse(`'${spread.name}' is named twice`);
    names.add(spread.name);
    const twice = twiceOver(spread);
    if (twice) return twice;
    const mine: Planned[] = [];
    for (const [i, m] of spread.monitors.entries()) {
      const p = plan(date, spread, m, i);
      if ("status" in p) return p;
      // an exact copy only: two rules on one field, an entry signal and a stop, are two rules (#501)
      const c = p.columns;
      const key = [p.code, p.field, c.direction, c.compare, c.threshold].join("\u0000");
      if (watched.has(key)) return refuse(`the monitor for (${p.code}, ${p.field}) is given twice`);
      watched.add(key);
      mine.push(p);
    }
    planned.push(mine);
  }

  // 2. the database
  const attaching = inTheWay(db, input.spreads, planned, true);
  if ("status" in attaching) return attaching;

  // 3. one probe, last: the one step that leaves the machine
  const codes = [...new Set(input.spreads.flatMap((s) =>
    s.legs.map((l) => buildSpxCode(date, l.option_type, l.strike))))].sort();
  const missing = await verifyContracts(codes, deps.fetchQuotes);
  if (missing) return refuse(missing);

  // 4. all of it, in one transaction
  const id = deps.newId ?? newId;
  const createdAt = toSqlDatetime(deps.now());
  try {
    return await atomic(db, () => write(db, input, planned, attaching, id, createdAt));
  } catch (err) {
    // Something got in after the checks — a second save of the same spread, landing between this
    // one's checks and its transaction. The transaction is rolled back, and the clash is answered
    // as the checks would have answered it, rather than as a 500.
    if (!isUniqueClash(err) && !(err instanceof AttachRaced)) throw err;
    const clash = inTheWay(db, input.spreads, planned, false);
    if ("status" in clash) return clash;
    throw err;
  }
}

function write(
  db: DatabaseSync, input: SpreadsInput, planned: Planned[][], attaching: Map<Planned, MonitorRow>,
  id: () => string, createdAt: string,
): Added {
  const date = input.strike_date;
  const added: Added = { positions: [], monitors: [] };
  const links: { monitorId: string; contracts: string[]; holding: PositionRow | null }[] = [];
  for (const [i, spread] of input.spreads.entries()) {
    let holding: PositionRow | null = null;
    if (spread.held) {
      holding = {
        id: id(),
        name: spread.name,
        strategy: null,
        strike_date: date,
        contracts: spread.contracts ?? DEFAULT_CONTRACTS,
        entry: spread.entry ?? null,
        legs: toSqliteJson(spread.legs.map((l) => ({
          side: l.side, option_type: l.option_type, strike: l.strike, ...storedQty(l.qty),
        }))),
        created_at: createdAt,
        opened_at: spread.opened_at ?? null,
        manage_notified_at: null,
        closed_on: null,
        exit: null,
        qty_corrected_at: null,
        target_notified_at: null,
      };
      insertPosition(db, holding);
      added.positions.push({ id: holding.id, name: holding.name });
    }
    for (const p of planned[i]!) {
      // a watch rule already set exactly so is the holding's as it is, its bell kept (#501)
      const there = attaching.get(p);
      if (there) {
        if (positionsForMonitor(db, there.id).some((h) => h.closed_on === null)) {
          throw new AttachRaced(`monitor ${there.id} was attached to another holding after the checks`);
        }
        // muted by hand, it is switched back on with the holding it now watches for; switched off by
        // the service — quarantine, expiry, a holding's close — it stays off (#501, the owner's
        // decision). Switched on as a PATCH switches one on (`editedMonitor`, #292)
        if (there.enabled === 0 && there.disabled_reason === "manual") {
          updateMonitorFields(db, there.id, editedMonitor(there, { enabled: 1, disabled_reason: null }));
        }
        links.push({ monitorId: there.id, contracts: p.contracts, holding });
        continue;
      }
      const row = {
        id: id(), code: "", strike_date: "", option_type: "", strike: 0, field: "", threshold: 0,
        direction: DEFAULT_DIRECTION, compare: DEFAULT_COMPARE, legs: null, scope: null,
        enabled: 1, disabled_reason: null, triggered: 0, last_value: null, last_checked_at: null,
        last_alarm_at: null, created_at: createdAt, ...p.columns,
      } as MonitorRow;
      insertMonitor(db, row);
      added.monitors.push({ id: row.id, code: p.code, field: p.field });
      links.push({ monitorId: row.id, contracts: p.contracts, holding });
    }
  }
  for (const { monitorId, contracts, holding } of links) {
    if (holding) {
      // A held spread's rules are ITS rules, so they are linked to it and to nothing else, scoped
      // as against that one holding. Worked out against the whole book, a contract another open
      // holding shares — a neighbouring spread, or scaling in on the same strikes — reads as
      // ambiguous, and the new holding's own stop and delta rule came out linked to nothing.
      const { found, scope } = positionsHolding([toPosition(holding)], contracts);
      if (found.size === 0) continue;
      updateMonitorFields(db, monitorId, { scope });
      linkMonitorToPositions(db, monitorId, [...found]);
    } else {
      // a watched spread's rule is linked as POST /monitors links one: to whatever holds its contracts
      linkToPositions(db, monitorId, contracts);
    }
  }
  // and a rule set before these holdings were recorded is adopted by them, as POST /positions does —
  // all but a watch rule beside one of their own (#501), which stays a watch rule
  adoptOrphanMonitors(db);
  return added;
}
