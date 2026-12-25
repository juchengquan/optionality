/** Monitor operations that are more than a query (ADR 0009, phase 5).
 *
 *  Ported from the non-sweeper half of monitor.py; the sweeper itself is `sweeper.ts`.
 */
import type { DatabaseSync } from "node:sqlite";

import { ruleShort } from "optionality/domain/alarm";
import { positionsHolding } from "optionality/domain/position";
import { monitorContracts } from "optionality/domain/monitor";
import { round4 } from "optionality/domain/quote";
import { atomic } from "./db/open.ts";
import {
  clearMonitorLinks, combosNamed, deleteMonitorRow, enabledMonitors, heldRuleFields, linkMonitorToPositions,
  openHoldingsUsing, openPositions, orphanMonitors, positionsForMonitor, positionsForMonitors, setMonitorScope,
  setPositionEntry, solelyWatchedPositions, updateMonitorFields,
} from "./db/queries/index.ts";
import { canBeRead, toMonitor, toPosition } from "./hydrate.ts";
import { MAX_FIGURE } from "./limits.ts";
import type { MonitorRow } from "./db/rows.ts";
import { displayRecords, type QuoteFetcher } from "optionality/quotes";
import type { ExitPolicy } from "optionality/domain/exit";
import {
  buildEntries, codesFor, type LinkedHolding, type MonitorForEntry, type WatchlistEntry,
} from "./watchlist.ts";
import type { Position } from "optionality/domain/position";

/** The changes an edit writes, with the alarm state it must forget (#292).
 *
 *  `triggered` and `last_alarm_at` are the sweep's verdict on the rule AS IT WAS: the next sweep
 *  compares the new figure against that flag. Kept across a change of what the rule watches, its
 *  direction or its compare, a ringing rule edited onto a breach never said it crossed, and one
 *  edited off said "back below" about a rule that was never above. So a change that ACTUALLY
 *  differs from what is stored makes it a new rule, unrung. So does switching a rule that was off
 *  back on: muted while ringing, or off with its holding, it comes back as new. A threshold moved
 *  alone keeps the state, as it always has — the bell then flips at the new line on the next sweep.
 */
export function editedMonitor(row: MonitorRow, changes: Partial<MonitorRow>): Partial<MonitorRow> {
  const differs = (["field", "direction", "compare"] as const)
    .some((k) => changes[k] !== undefined && changes[k] !== row[k]);
  const reenabled = changes.enabled === 1 && row.enabled === 0;
  return differs || reenabled ? { ...changes, triggered: 0, last_alarm_at: null } : changes;
}

/** A stored rule in its short form (#388): `|Δ| ≥ 0.20`, `close ≥ 3.81`, as every surface says one. */
export const rowShort = (row: Pick<MonitorRow, "field" | "compare" | "direction" | "threshold" | "legs">) =>
  ruleShort({
    field: row.field, combo: row.legs !== null, compare: row.compare, direction: row.direction,
    threshold: row.threshold,
  });

/** The refusal of an exact copy of a rule (#501): one already there with the same code, field,
 *  direction, compare and threshold, which would send every alarm twice. It names the rule, and
 *  keeps the words the page reads a taken field by ("already exists"). One sentence for every door
 *  that answers with a status — `POST /monitors`, its PATCH, `POST /spreads` — as before. */
export const sameRuleWords = (there: Pick<MonitorRow, "code" | "field" | "compare" | "direction" | "threshold" | "legs">) =>
  `monitor for (${there.code}, ${there.field}) already exists: ${rowShort(there)}`;

/** The refusal of a combo name already meaning another structure (#501). */
export const nameTakenWords = (name: string) => `'${name}' already names a combo with other legs`;

/** A rule an open holding is using, which a delete that did not name that holding leaves alone (#553,
 *  #565): thrown from inside `deleteRule`'s transaction, so nothing has changed when a door says its
 *  words. They are about this one rule, since other rules may have gone before it. */
export class RuleInUse extends Error {
  constructor(holdings: string[]) {
    super(`this rule watches the holding${holdings.length > 1 ? "s" : ""} `
      + `${holdings.map((name) => `'${name}'`).join(", ")}: it was not deleted`);
  }
}

/** Delete a rule for the owner, from either door that takes one: `DELETE /monitors/{id}` and
 *  `/unwatch`. Refused with `RuleInUse`, which says every open holding linked to it, unless `held` has
 *  the id of each: the holdings the owner was asked about (#553, #565, ADR 0033). An id in `held` that
 *  is not one of them, a holding closed since, refuses nothing.
 *
 *  Who is using it is read INSIDE the transaction that deletes it. Read before, a rule that became a
 *  holding's stop in between, or another holding's, would go.
 *
 *  The links go first or the foreign key refuses the delete (#70). The Position itself stays: it is a
 *  holding, and nothing in this service deletes one as a side effect (ADR 0001).
 *
 *  Not the sweep's: expiry clean-up calls `deleteMonitorRow` itself, linked rules included, because a
 *  refusal there would throw inside every sweep, which is how the alarm engine once stopped (#81). */
export function deleteRule(db: DatabaseSync, id: string, { held = [] }: { held?: readonly string[] } = {}): void {
  atomic(db, () => {
    const using = openHoldingsUsing(db, id);
    if (using.some((p) => !held.includes(p.id))) throw new RuleInUse(using.map((p) => p.name));
    clearMonitorLinks(db, id);
    deleteMonitorRow(db, id);
  });
}

/** A combo's structure as text to compare: its expiry, then each leg with its sign and quantity,
 *  in any order. Legs that will not read compare as the text they are. */
function structureOf(rule: Pick<MonitorRow, "strike_date" | "legs">): string {
  let legs: string[];
  try {
    const parsed = JSON.parse(rule.legs ?? "null") as { sign: number; option_type: string; strike: number; qty?: number }[];
    legs = parsed.map((l) => `${l.option_type} ${l.strike} ${l.sign} ${l.qty ?? 1}`).sort();
  } catch {
    legs = [String(rule.legs)];
  }
  return [rule.strike_date, ...legs].join("|");
}

/** The combo rule already named `name` over ANOTHER structure than `rule`'s, if there is one: a
 *  combo name means one structure (#501), so two rules of a name are two rules on one spread, and a
 *  name over different legs would let the book say one spread's figures under the other's name. The
 *  same legs under the same name are allowed. `except` is the rules being renamed, which are not in
 *  their own way. */
export function otherStructureNamed(
  db: DatabaseSync, name: string, rule: Pick<MonitorRow, "strike_date" | "legs">, except: string[] = [],
): MonitorRow | undefined {
  const mine = structureOf(rule);
  return combosNamed(db, name).find((m) => !except.includes(m.id) && structureOf(m) !== mine);
}

/** Attach a new Monitor to whatever Position already holds its contracts.
 *
 *  Without this a monitor created through the API is linked to nothing, and everything the Position
 *  work built — entry, P&L, the derived total — applies only to monitors that predate the migration
 *  which backfilled these rows. See positionsHolding for the two cases that deliberately link
 *  nothing: a contract nothing holds, and a contract something holds twice.
 */
export function linkToPositions(db: DatabaseSync, monitorId: string, contracts: string[]): void {
  // only what is still held: a rule watching a contract of a closed holding watches an option,
  // not a holding anyone has any more (ADR 0022)
  // ...and only what can be read: one holding that cannot failed every rule's creation (#422's review)
  const positions = readableOpenPositions(db);
  const { found, scope } = positionsHolding(positions, contracts);
  if (found.size === 0) return;
  updateMonitorFields(db, monitorId, { scope });
  linkMonitorToPositions(db, monitorId, [...found]);
}

/** Record a credit taken in across everything a rule spans, by deriving the one wing that has no
 *  rule of its own — the one that cannot be edited directly.
 *
 *  Returns an error message, or null on success. The per-wing credits stay the single source of
 *  truth: the total is a way of REACHING them, not a second place to keep them, so the two can
 *  never disagree.
 *
 *  Another wing whose record cannot be read refuses the total, by name (#572): what would be left
 *  after a credit nobody can read is not a credit, and it was written over the one wing's own. An
 *  Entry only empty is not damage, and is asked for as it always was.
 */
export async function applyTotalEntry(
  db: DatabaseSync, monitorId: string, total: number,
): Promise<string | null> {
  const positions = positionsForMonitor(db, monitorId);
  if (positions.length === 0) return "no holdings attached to this rule";
  const editable = solelyWatchedPositions(db);
  const targets = positions.filter((p) => !editable.has(p.id));
  if (targets.length !== 1) {
    return targets.length === 0
      ? "every wing here has a rule of its own — set them individually"
      : `cannot split a total across ${targets.length} wings that have no rule of their own`;
  }
  const target = targets[0]!;
  const wings = positions.filter((p) => p.id !== target.id);
  const damaged = wings.find((p) => !canBeRead(p));
  if (damaged) {
    return `cannot split a total: '${String(damaged.name)}' is under this rule too, and its record cannot be read`;
  }
  const others = wings.map((p) => p.entry);
  if (others.some((e) => e === null)) return "set the other wings' credits first";
  const rest = (others as number[]).reduce((a, b) => a + b, 0);
  const entry = round4(total - rest);
  // each credit is inside the limit and what is left may still not be, which nobody could read back (#574)
  if (Math.abs(entry) > MAX_FIGURE) {
    return `cannot split a total: '${String(target.name)}' would be left with an Entry past ${MAX_FIGURE} either way`;
  }
  await atomic(db, () => setPositionEntry(db, target.id, entry));
  return null;
}

/** A monitor row in the shape buildEntries needs — which no longer includes the engine's
 *  `triggered` or `last_value`. An entry describes the row as of the batch it is built from, and
 *  those two describe the last sweep (ADR 0010). */
function forEntry(row: {
  id: string; code: string; strike_date: string; option_type: string; strike: number; field: string;
  threshold: number; direction: string; compare: string; legs: string | null; scope: string | null;
}): MonitorForEntry {
  return { ...toMonitor(row as never), scope: row.scope };
}

/** Live quotes for every enabled monitor — one call for the whole watchlist.
 *
 *  Used by the bot's `/quotes` family AND by the dashboard, which polls it. This comment said the
 *  opposite for as long as the route existed: that the dashboard rendered the sweeper's cached
 *  records instead. It never did, and the sweeper's cached view has since been deleted for exactly
 *  that reason. The owner ratified the live reading in ADR 0010, so a row's figures come from THIS
 *  call and its bell is derived from them rather than from the engine's stored verdict.
 *
 *  A rule that cannot be read is left out, not shown as a blank row, and costs no other rule its price
 *  (#574): the next sweep switches it off, and the page then lists it with its reason.
 */
export async function watchlistQuotes(
  db: DatabaseSync, displayTz: string, fetch: QuoteFetcher,
  /** no default: `policy` is required, so the compiler names any caller that would silently
   *  produce entries with no schedule (ADR 0011) */
  options: { includeCombos?: boolean; now?: Date; policy: ExitPolicy },
): Promise<WatchlistEntry[]> {
  const monitors = readableMonitors(enabledMonitors(db, options.includeCombos ?? false));
  if (monitors.length === 0) return [];
  // A linked holding is an open one (ADR 0022), so it is looked up among those already read rather
  // than read again: one that cannot be read is warned of once, and costs its own figures and not
  // every rule's price (#566). Its id and name are served from the row, as text whatever is stored
  // there, as `/positions/values` serves them.
  const holdings = readableOpenPositions(db);
  const read = new Map(holdings.map((p) => [p.id, p]));
  const owned: Record<string, LinkedHolding[]> = Object.fromEntries(
    Object.entries(positionsForMonitors(db, monitors.map((m) => m.id))).map(([id, linked]) => [
      id, linked.map((p) => ({ id: String(p.id), name: String(p.name), position: read.get(p.id) ?? null })),
    ]),
  );
  const now = options.now ?? new Date();
  const { records, unknown } = await fetch(codesFor(monitors, owned));
  return buildEntries({
    monitors,
    byCode: displayRecords(records, displayTz, now),
    bad: new Set(unknown),
    owned,
    holdings,
    now,
    policy: options.policy,
  });
}

/** The rules of these that can be read, each as an entry is built from it. One that cannot is said in the
 *  log, in the sweep's words, and left out (#574). */
function readableMonitors(rows: MonitorRow[]): MonitorForEntry[] {
  const readable: MonitorForEntry[] = [];
  for (const row of rows) {
    try {
      readable.push(forEntry(row));
    } catch (err) {
      console.warn(`cannot read monitor ${row.code}:`, err);
    }
  }
  return readable;
}

/** Every OPEN holding that can be read: whether a rule watches anything held, and the figures of the
 *  rules linked to one (`watchlistQuotes`).
 *
 *  It reads holdings no rule is linked to, so one that cannot be read costs its own Contracts and
 *  nothing else, as it does in the sweep: a watchlist that failed over a holding it never shows
 *  would be the larger harm. */
export function readableOpenPositions(db: DatabaseSync): (Position & { id: string })[] {
  const readable: (Position & { id: string })[] = [];
  for (const row of openPositions(db)) {
    try {
      readable.push(toPosition(row));
    } catch (err) {
      console.warn(`cannot read position ${row.name}:`, err);
    }
  }
  return readable;
}

/** Link monitors that watch something now held, and never unlink anything.
 *
 *  The link is worked out when a thing is created, which handled only one order: position first,
 *  then monitor. Set the alarm before recording the holding and the monitor stayed orphaned for
 *  ever. This is the mirror image, so either order works.
 *
 *  It looks ONLY at monitors that have no link. The tempting alternative — recompute every link on a
 *  schedule — is worse than the bug: rolling a spread leaves the old and the new sharing a strike for
 *  a day, a recomputing job would call that contract ambiguous, and a monitor that had worked for
 *  weeks would silently lose its entry and P&L mid-session. What you already have cannot be taken
 *  away by something you subsequently hold.
 *
 *  And never a rule BESIDE a holding's own (#501): one linked to no holding, on a (code, field) a
 *  rule linked to an open holding watches — a watch rule kept when what it watched was recorded as
 *  held — stays a watch rule. Worked out once, before any is linked, from the links as they stand,
 *  so two watch rules on one field are adopted together as one would be; and derived each time, so
 *  once that holding closes and its rules are unlinked the watch rule is adoptable like any other.
 */
export function adoptOrphanMonitors(db: DatabaseSync): void {
  const beside = heldRuleFields(db);
  const orphans = orphanMonitors(db).filter((m) => !beside.has(`${m.code}\u0000${m.field}`));
  if (orphans.length === 0) return;
  // never onto a closed holding: closing one is what ORPHANED the rules it took (ADR 0022), and
  // adopting them straight back would undo the close
  // ...and never onto one that cannot be read, which failed every close and delete beside it (#422)
  const positions = readableOpenPositions(db);
  for (const row of orphans) {
    let contracts: string[];
    try {
      contracts = monitorContracts(toMonitor(row));
    } catch (err) {
      // a rule that cannot be read watches nothing anyone can name, and failed the recording, closing
      // and deleting of every holding (#574)
      console.warn(`cannot read monitor ${row.code}:`, err);
      continue;
    }
    const { found, scope } = positionsHolding(positions, contracts);
    if (found.size === 0) continue;
    setMonitorScope(db, row.id, scope);
    linkMonitorToPositions(db, row.id, [...found]);
  }
}
