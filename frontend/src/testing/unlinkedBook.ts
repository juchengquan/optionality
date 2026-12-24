/** The ways a rule on a contract you hold sits under no holding on the page, each a book of its own on
 *  the owner's (`ownerBook.ts`), and drawn apart from the holdings on every surface (#559): linked to
 *  none, for either of two reasons (`held` true, no `positions`, as `/quotes` serves it), or linked to
 *  a holding the page is not showing. */
import type { Entry, Holding } from "../shared/api";
import { call, entry, holding, HOLDINGS, QUOTES, served, side } from "./ownerBook";

export interface UnlinkedBook { quotes: Entry[]; holdings: Holding[] }

const putSpread = { strike_date: "2026-12-18",
  legs: [{ sign: -1, option_type: "PUT", strike: 6400 }, { sign: 1, option_type: "PUT", strike: 6350 }] };

/** 1218_P6400, watched and then recorded as held: its watch rule kept beside the holding's own (#501). */
export const KEPT: UnlinkedBook = {
  holdings: HOLDINGS,
  quotes: [
    ...QUOTES,
    entry("w-kept", { ...putSpread, code: "1218_P6400", held: true, threshold: 2.5 }),
    entry("r-puts", { ...putSpread, code: "1218_P6400", held: true, scope: "all", threshold: 4,
      positions: [{ id: "h-puts", name: "1218_P6400" }] }),
  ],
};

/** A roll: C7300 is a leg of 1218_C7300 and of the spread it is being rolled into, and the rule was
 *  made while both were open, so it is linked to neither. One made before the second was recorded
 *  would have kept its link to the first. */
export const SHARED: UnlinkedBook = {
  holdings: [
    ...HOLDINGS,
    holding("h-rolled", { name: "1218_C7300_wide", strike_date: "2026-12-18",
      legs: [side("short", "CALL", 7300), side("long", "CALL", 7400)],
      short_strikes: [served("2026-12-18", "CALL", 7300, 0.33, 38)] }),
  ],
  quotes: [
    // the first spread has no rule of its own here: an exact copy of one would have been refused
    ...QUOTES.filter((q) => q.id !== "r-calls"),
    entry("r-shared", { code: "1218_C7300", strike_date: "2026-12-18", legs: call(7300, 7350), held: true, threshold: 4 }),
  ],
};

/** 1218_C7300's rule, linked to it, on a page whose holdings leave it out: recorded elsewhere and not
 *  read yet, or closed or deleted here and its rule's link not read again since. */
export const NOT_SHOWN: UnlinkedBook = {
  holdings: HOLDINGS.filter((h) => h.id !== "h-calls"),
  quotes: QUOTES,
};

/** A rule of each kind at once, the linked one the first to arrive. */
export const BOTH: UnlinkedBook = { ...KEPT, holdings: NOT_SHOWN.holdings };
