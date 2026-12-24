/** A rule that passes to a holding, or from one to another, on another screen, as `ruleEdits.ts`' `Reads` serve it
 *  (#565): what a delete that did not name it is refused for, and what the page then
 *  reads. No rule leaves a holding still open: the service unlinks one only as its holding closes or goes. */
import type { Entry, Holding, Monitor } from "../shared/api";
import { entry, holding, HOLDINGS, side } from "./ownerBook";
import type { Reads } from "./ruleEdits";

export const A = { id: "h-calls", name: "1218_C7300" };
export const B = { id: "h-b", name: "dec-calls" };
/** a rule on one leg of the call spread held: a row of its own, whichever holding has the spread */
export const LEG = entry("r-leg", {
  code: "US.SPXW261218C7300000", strike_date: "2026-12-18", option_type: "CALL", field: "option_delta",
  threshold: 0.4, watched: 0.33, distance: 0.07, held: true, scope: "leg", positions: [A],
  quote: { name: "SPXW 261218 7300.00C", option_delta: 0.33 },
} as Partial<Entry> & { strike_date: string });
export const LEG_RULE = "20261218 C7300 Δ";

/** the call spread closed on another screen and recorded again as B, which has its rules now */
const passed = <R extends { positions: { id: string; name: string }[] }>(rows: R[]): R[] =>
  rows.map((r) => ({ ...r, positions: r.positions.map((p) => (p.id === A.id ? B : p)) }));
export const PASSED: Reads = {
  quotes: passed<Entry>, rules: passed<Monitor>,
  holdings: (served: Holding[]) => served.map((h) => (h.id === A.id ? { ...HOLDINGS.find((x) => x.id === A.id)!, ...B } : h)),
};
/** the watched put spread recorded as held on another screen, its rule the holding's now */
export const TAKER = { id: "h-taker", name: "dec-puts" };
const taken = <R extends { id: string }>(rows: R[]): R[] =>
  rows.map((r) => (r.id === "w-dec18" ? { ...r, positions: [TAKER], scope: "all", held: true } : r));
export const TAKEN: Reads = {
  quotes: taken<Entry>, rules: taken<Monitor>,
  holdings: (served: Holding[]) => [...served, holding(TAKER.id, {
    name: TAKER.name, strike_date: "2026-12-18", legs: [side("short", "PUT", 7150), side("long", "PUT", 7100)],
  })],
};

export const refusalOf = (name: string) => `this rule watches the holding '${name}': it was not deleted`;
