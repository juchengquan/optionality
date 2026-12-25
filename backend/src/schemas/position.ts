/** What the API accepts for a position (ADR 0009, phase 5).
 *
 *  Optional fields are `.optional()` with their defaults applied where used — see validate.ts.
 */
import { z } from "zod";

import { normalizeStrikeDate } from "optionality/domain/contract";
import { Contracts, Figure } from "./figure.ts";

export const DEFAULT_CONTRACTS = 1;

const StrikeDate = z.string().transform((value, ctx) => {
  try {
    return normalizeStrikeDate(value);
  } catch {
    ctx.addIssue({
      code: "custom",
      message: `invalid strike_date '${value}': use YYYY-MM-DD or YYYYMMDD`,
    });
    return z.NEVER;
  }
});

/** The most of one Contract a leg may hold per unit of its structure (#351): a 1×2 ratio, a
 *  butterfly's middle, a 1×3×2 broken wing all fit in single figures. The size of a trade is
 *  `contracts`, so a larger figure here is a typo — a strike in the wrong box — far more often
 *  than a structure. */
export const MAX_LEG_QTY = 10;

export const LegIn = z.object({
  side: z.enum(["short", "long"]),
  option_type: z.enum(["CALL", "PUT"]),
  strike: Figure,
  /** how many of this Contract one of the structure holds; 1 when not given (#351) */
  qty: z.int().min(1).max(MAX_LEG_QTY).optional(),
});

/** A leg's quantity as a stored leg carries it: only where it is not 1, so a leg of one is stored
 *  exactly as every leg was before quantities existed, and there is one spelling for it (#351). */
export const storedQty = (qty: number | undefined): { qty?: number } =>
  qty === undefined || qty === 1 ? {} : { qty };

export const PositionIn = z.object({
  name: z.string(),
  strike_date: StrikeDate,
  /** a single held option is a position too */
  legs: z.array(LegIn).min(1),
  /** unknown for a Position migrated from a combo; P&L then reads unknown rather than inventing one */
  entry: Figure.nullish(),
  contracts: Contracts.optional(),
  strategy: z.string().nullish(),
  /** the day it was PUT ON, which is not the day it is recorded here. Null means no exit
   *  schedule: the decay shape needs a DTE at entry and will not guess one (ADR 0011). */
  opened_at: StrikeDate.nullish(),
});

/** Draft legs and an Entry, for the payoff at expiry they would have (#291): what the add form
 *  previews before anything is saved, and what a watched spread is drawn with at its current value.
 *  A Position's legs and count, without a name or an expiry — the payoff at expiry needs neither —
 *  and an Entry that is REQUIRED, because a curve is drawn at a credit and there is no other. It
 *  records nothing, so its own figures are held to no limit (#574). */
export const PayoffIn = z.object({
  /** a Position's legs, with a strike above zero: the payoff's left end is SPX at zero, and a
   *  strike there is no contract. Its own rule, so PositionIn's legs are untouched — those are
   *  probed against the Provider, which refuses a strike that does not exist anyway. */
  legs: z.array(LegIn.extend({ strike: z.number().positive() })).min(1),
  /** points per contract, signed as a Position's: a credit received positive, a debit negative */
  entry: z.number(),
  contracts: z.int().min(1).optional(),
});

/** Legs are never edited here — a different structure is a different holding — with one
 *  exception: a held leg's QUANTITY, corrected in place, because the other remedy is DELETE and it
 *  takes the samples (#359, `correct-legs.ts`). */
export const PositionPatch = z.object({
  /** the holding's legs as they should have been recorded: the same contracts on the same sides,
   *  in any order, differing only in `qty`. Refused on a closed holding. */
  legs: z.array(LegIn).min(1).optional(),
  entry: Figure.optional(),
  contracts: Contracts.optional(),
  strategy: z.string().optional(),
  /** settable after the fact, which is the only way the Positions recorded before this existed
   *  can get one — created_at is right for some of them and wrong for the rest */
  opened_at: StrikeDate.optional(),
  /** a CLOSED holding's exit and close day, correctable after the fact (ADR 0022) — a mistyped
   *  close was otherwise fixable only by deleting, which loses the samples. Refused on a holding
   *  still held. A null exit CLEARS it back to blank, as a close may leave it: the one PATCH field
   *  that takes a null, because blank is a real answer here — "I do not know what I paid". */
  exit: Figure.nullish(),
  closed_on: StrikeDate.optional(),
});

/** Closing a holding: what was paid, and when. Both optional.
 *
 *  `exit` is per contract, in points, like Entry, and may be left out or null — the owner may not
 *  know it, and a blank is kept as a blank rather than guessed (ADR 0022). The dashboard prefills
 *  it from the live Cost to close it is already showing; the service makes no market call here.
 *
 *  `closed_on` is a New York market date, spelled either way, like Opened. Left out, it is today's
 *  market date — or the expiry, if that is earlier, since nothing is held past one. */
export const ClosePositionIn = z.object({
  exit: Figure.nullish(),
  closed_on: StrikeDate.optional(),
});
