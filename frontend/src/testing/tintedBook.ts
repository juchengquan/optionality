/** A book with a row in every state a desk row is tinted for — ringing, at stop, at target,
 *  manage-by due, at fault, an entry signal — and one calm. Each holding draws a RED and a GREEN
 *  figure: its P&L of one sign and its pace gap of the other (positive is behind the plan, drawn as
 *  a loss). For the suites that measure P&L's colours on every ground a row is drawn on
 *  (2026-12-17): a red and a green figure on each tinted row, and on each row hovered or selected.
 *  Ringing and at fault come from a holding's OWN rule, which the desk draws on the holding's row.
 *  An entry signal is a WATCHED rule's (`isEntrySignal`: one not marked held), so its row is a rule
 *  row and draws no P&L in any book; at target is drawn in the entry's colour and carries both. */
import type { Entry, Holding, Monitor } from "../shared/api";
import { holdingService, type HoldingService } from "./holdingService";
import { call, entry, holding, monitor, side } from "./ownerBook";

const EXPIRY = "2026-12-18";

/** a holding on its own call spread, with an exit schedule: `pnl` and `gap` of opposite signs */
function held(id: string, strike: number, pnl: number, gap: number,
  over: { reached?: "stop" | "target"; manage?: boolean } = {}): Holding {
  return holding(id, {
    name: `1218_C${strike}`, strike_date: EXPIRY, pnl, cost_to_close: 2.5,
    legs: [side("short", "CALL", strike), side("long", "CALL", strike + 50)],
    schedule: { dte_at_open: 45, on_pace: 1.5, pace_gap: gap, target: 1, stop: 4, target_dte: 11,
      manage_by_dte: 21, reached: over.reached ?? null, manage_by_due: over.manage ?? false },
  } as Partial<Holding> & { strike_date: string; legs: Holding["legs"] });
}

/** the holding's own rule (`ownRule`: scope "all", linked to it alone, on its own legs) */
function own(h: Holding, strike: number, over: Partial<Entry>): Entry {
  return entry(`r-${h.id}`, {
    code: h.name, strike_date: EXPIRY, legs: call(strike, strike + 50), held: true, scope: "all",
    positions: [{ id: h.id, name: h.name }], threshold: 4, watched: 2.5, distance: 1.5, ...over,
  });
}

const STOP = held("h-stop", 7300, 120, 0.47, { reached: "stop" });
const TARGET = held("h-target", 7400, -80, -0.3, { reached: "target" });
const MANAGE = held("h-manage", 7500, 60, 0.2, { manage: true });
const ALARM = held("h-alarm", 7600, -50, -0.2);
const FAULT = held("h-fault", 7700, 40, 0.1);
const CALM = held("h-calm", 7900, 70, 0.3);

export const TINTED_HOLDINGS: Holding[] = [STOP, TARGET, MANAGE, ALARM, FAULT, CALM];

const RULES: Entry[] = [
  own(ALARM, 7600, { triggered: true, watched: 4.4, distance: -0.4, fill: 100 }),
  own(FAULT, 7700, { error: "no figure for 3 sweeps" } as Partial<Entry>),
  // watched, unheld, ringing: an entry signal
  entry("w-entry", { code: "1218_C7800", strike_date: EXPIRY, legs: call(7800, 7850),
    threshold: 4, watched: 4.4, distance: -0.4, triggered: true, fill: 100 }),
];

/** the state each holding's row is drawn in, which the suites hold the page to before measuring */
export const TINTED_STATES: Record<string, string> = {
  "h-stop": "stop", "h-target": "target", "h-manage": "manage", "h-alarm": "alarm",
  "h-fault": "fault", "h-calm": "calm", "w-entry": "entry",
};

export function tintedBookService(): HoldingService {
  const monitors: Monitor[] = RULES.map((r) =>
    monitor(r.id, { code: r.code, strike_date: EXPIRY, positions: r.positions }));
  return holdingService({ holdings: TINTED_HOLDINGS, quotes: RULES, monitors });
}
