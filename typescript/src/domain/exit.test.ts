/** The exit schedule's arithmetic (ADR 0011). */
import { describe, expect, it } from "vitest";

import { captured, dteAtOpen, exitLevels, onPace } from "./exit.ts";

const POLICY = { takeFraction: 0.5, stopMultiple: 2, manageByDte: 21 };

describe("DTE at open", () => {
  it("is two calendar dates subtracted, and nothing else", () => {
    expect(dteAtOpen("2026-11-20", "2026-10-06")).toBe(45);
    expect(dteAtOpen("2026-11-20", "2026-09-24")).toBe(57);
    expect(dteAtOpen("2026-11-20", "2026-11-20")).toBe(0);
  });

  it("does not go through the market date, which would read a day short", () => {
    // daysToExpiry reckons from marketDate(now), so handing it the opened day as a UTC midnight
    // puts it at 20:00 the PREVIOUS afternoon in New York and returns 46 where 45 is right. The
    // first version of this did exactly that; these are dates, not instants.
    expect(dteAtOpen("2026-11-20", "2026-10-06")).toBe(45);
    // and it survives a daylight-saving change inside the span: 1 Nov 2026 is the US fall-back
    expect(dteAtOpen("2026-11-20", "2026-10-20")).toBe(31);
  });

  it("accepts either spelling of a date, as every other date in the system does", () => {
    expect(dteAtOpen("20261120", "2026-10-06")).toBe(45);
    expect(dteAtOpen("2026-11-20", "20261006")).toBe(45);
  });
});

describe("on-pace", () => {
  it("is the Entry scaled by the square root of the time left", () => {
    // extrinsic value scales as √T, so the fraction still outstanding is √(d/D₀). No IV input,
    // no spot input, no parameters — a shape rather than a price.
    expect(onPace(6.86, 45, 45)).toBeCloseTo(6.86, 10);
    expect(onPace(6.86, 45, 21)).toBeCloseTo(6.86 * Math.sqrt(21 / 45), 10);
    expect(onPace(6.86, 45, 0)).toBe(0);
  });

  it("predicted the owner's condor to within 0.11 points over six days", () => {
    // the one observation the shape was chosen on, kept as a test so the claim in ADR 0011 is
    // checkable rather than quoted. 6.39 against an actual 6.50 — behind pace, by 1.6% of Entry.
    const predicted = onPace(6.86, 45, 39)!;
    expect(predicted).toBeCloseTo(6.39, 2);
    expect(6.5 - predicted).toBeCloseTo(0.11, 2);
  });

  it("works for a debit structure, whose Entry is negative", () => {
    // a long's Entry is a NEGATIVE credit (#92) and its Cost to close is negative too, so the
    // same scaling holds and the sign carries through: bought for 5.00, and with 21 of 45 days
    // left this shape puts it at 3.42 — a LOSS of 1.58 to decay, correctly signed.
    expect(onPace(-5, 45, 21)).toBeCloseTo(-5 * Math.sqrt(21 / 45), 10);
    expect(onPace(-5, 45, 21)!).toBeLessThan(0);
  });

  it("is unknown rather than guessed where it cannot be computed", () => {
    expect(onPace(null, 45, 21), "no Entry, no pace").toBeNull();
    expect(onPace(6.86, 0, 0), "Opened on the expiry day divides by zero").toBeNull();
    expect(onPace(6.86, -5, 21), "Opened after expiry is not a thing").toBeNull();
    expect(onPace(6.86, 45, -1), "expired").toBeNull();
    // today further from expiry than the day it was opened means the Opened is wrong, and a
    // wrong Opened must show as unknown rather than as a number above Entry
    expect(onPace(6.86, 21, 45), "Opened later than today").toBeNull();
  });
});

describe("whether a Level has been reached", () => {
  /** CONTEXT.md: a Level is a Cost to close you have already decided to act at — a Target you take
   *  or a Stop that ends it — and it is "reached or not reached". Decided HERE, not on screen:
   *  #129 was the dashboard measuring a figure its own way while the engine measured it another,
   *  and a client-side `<=` would be a second definition of reached with nothing tying it to this
   *  one. The Telegram bot can read the same answer. */
  it("reaches AT the level, with no hysteresis either side", () => {
    // the alarm invariant is "the 🔔 flips truthfully at the EXACT threshold — no value
    // hysteresis", and a Level is held to the same standard
    const target = 6.86 * 0.5;
    const stop = 6.86 * 2;
    expect(exitLevels(6.86, 45, 39, POLICY, target)!.reached, "exactly at target").toBe("target");
    expect(exitLevels(6.86, 45, 39, POLICY, stop)!.reached, "exactly at stop").toBe("stop");
    expect(exitLevels(6.86, 45, 39, POLICY, target + 0.01)!.reached, "a tick short").toBeNull();
    expect(exitLevels(6.86, 45, 39, POLICY, stop - 0.01)!.reached, "a tick short").toBeNull();
  });

  it("reaches AT the level whatever float noise the sum of mids carries", () => {
    // half of 8.40 is 4.20 and twice it 16.80; the subtractions land just the wrong side of each (#578)
    expect(10.55 - 6.35).toBeGreaterThan(4.2);
    expect(exitLevels(8.4, 45, 39, POLICY, 10.55 - 6.35)!.reached).toBe("target");
    expect(exitLevels(8.4, 45, 39, POLICY, 8.05 - 3.85)!.reached).toBe("target");
    expect(17.15 - 0.35).toBeLessThan(16.8);
    expect(exitLevels(8.4, 45, 39, POLICY, 17.15 - 0.35)!.reached).toBe("stop");
  });

  it("does not reach a level it is really short of, by however little a price can be", () => {
    expect(exitLevels(8.4, 45, 39, POLICY, 4.205)!.reached, "half a cent above the target").toBeNull();
    expect(exitLevels(8.4, 45, 39, POLICY, 16.795)!.reached, "half a cent under the stop").toBeNull();
    // an Entry worked out from a total has four places, so its half has a fifth, 4.19995
    expect(exitLevels(8.3999, 45, 39, POLICY, 4.2)!.reached).toBeNull();
  });

  it("serves every figure as it was, the noise included", () => {
    const l = exitLevels(8.4, 45, 45, POLICY, 10.55 - 6.35)!;
    expect(l).toMatchObject({ target: 4.2, stop: 16.8, pace_gap: 10.55 - 6.35 - 8.4 });
  });

  it("reaches nothing while the cost sits between them", () => {
    expect(exitLevels(6.86, 45, 39, POLICY, 6.5)!.reached).toBeNull();
  });

  it("reaches nothing it cannot compare", () => {
    // no cost to close yet, and a debit has no Levels at all — the same reason target is null
    expect(exitLevels(6.86, 45, 39, POLICY)!.reached, "no cost").toBeNull();
    expect(exitLevels(-5, 45, 21, POLICY, -30)!.reached, "a debit has no Levels").toBeNull();
  });

  it("says the Manage-by deadline has arrived AT the deadline", () => {
    // a deadline, not a level: it is about time, and it arrives whatever the P&L
    expect(exitLevels(6.86, 45, 22, POLICY, 6.5)!.manage_by_due, "a day out").toBe(false);
    expect(exitLevels(6.86, 45, 21, POLICY, 6.5)!.manage_by_due, "the day itself").toBe(true);
    expect(exitLevels(6.86, 45, 3, POLICY, 6.5)!.manage_by_due, "well inside").toBe(true);
  });
});

describe("the levels", () => {
  it("takes a fraction of Entry and stops at a multiple of it", () => {
    const l = exitLevels(6.86, 45, 39, POLICY)!;
    expect(l.target).toBeCloseTo(3.43, 10);
    expect(l.stop).toBeCloseTo(13.72, 10);
    expect(l.manage_by_dte).toBe(21);
  });

  it("says which DTE the Target arrives at on decay alone", () => {
    // √(d/D₀) = 1 - take  →  d = D₀(1-take)². The headline finding: a 50% Target is not reached
    // by time alone until ~11 DTE, so hitting it at 21 came from an IV drop or a move.
    expect(exitLevels(6.86, 45, 39, POLICY)!.target_dte).toBe(11);
    expect(exitLevels(3.91, 57, 39, POLICY)!.target_dte).toBe(14);
  });

  it("reports the gap to pace, signed so that behind is positive", () => {
    // behind means costing MORE than it should, which is the direction that hurts
    const behind = exitLevels(6.86, 45, 39, POLICY, 6.5)!;
    expect(behind.on_pace).toBeCloseTo(6.39, 2);
    expect(behind.pace_gap).toBeCloseTo(0.11, 2);

    const ahead = exitLevels(6.86, 45, 39, POLICY, 6.0)!;
    expect(ahead.pace_gap!).toBeLessThan(0);
  });

  it("has no Target or Stop for a debit structure, and says so by leaving them null", () => {
    // a fraction of Entry is the credit you keep, and a debit has none to keep: max profit is
    // unbounded, so "take 50%" names nothing. The pace line still works and still means something.
    const l = exitLevels(-5, 45, 21, POLICY, -3.4)!;
    expect(l.on_pace).toBeCloseTo(-3.4157, 3);
    expect(l.target).toBeNull();
    expect(l.stop).toBeNull();
    expect(l.target_dte).toBeNull();
    expect(l.manage_by_dte, "the deadline is about time, not about sign").toBe(21);
  });

  it("is null altogether when the Position was never declared Opened", () => {
    // `opened_at` is the opt-in: no Opened, no schedule. Nothing is guessed from created_at,
    // which is the day a Position was RECORDED (ADR 0011).
    expect(exitLevels(6.86, null, 39, POLICY)).toBeNull();
  });
});

/** The share of a credit's Entry kept so far: the frame a Target is set in, read from the other
 *  end — a 50% Target is reached when half the credit has been captured (ADR 0023). */
describe("the share of the credit captured", () => {
  it("is Entry less Cost to close, as a fraction of Entry", () => {
    expect(captured(4, 1)).toBe(0.75);
    expect(captured(4, 4), "nothing kept yet").toBe(0);
    expect(captured(4, 0), "all of it").toBe(1);
  });

  it("goes negative when closing would cost more than was taken in", () => {
    expect(captured(4, 6)).toBe(-0.5);
  });

  it("is not rounded, so a client shows it at whatever precision it draws", () => {
    expect(captured(3, 1)).toBe((3 - 1) / 3);
  });

  it("is the Target's share exactly at the Target", () => {
    const levels = exitLevels(4, 45, 30, POLICY, 2)!;
    expect(levels.reached).toBe("target");
    expect(captured(4, levels.target)).toBe(POLICY.takeFraction);
  });

  it("has none for a debit structure, which has no Target either", () => {
    // a debit's Entry is negative and its profit unbounded: there is no credit to keep a share
    // of, which is why exitLevels leaves it without a Target
    expect(captured(-5, -3.4)).toBeNull();
    expect(exitLevels(-5, 45, 30, POLICY, -3.4)!.target).toBeNull();
    expect(captured(0, 1), "a zero Entry is no credit, and no share of one").toBeNull();
  });

  it("is unknown rather than guessed where either side is", () => {
    expect(captured(null, 1)).toBeNull();
    expect(captured(4, null)).toBeNull();
    // a mid that is not a number reads NaN through the cost to close; NaN is no share
    expect(captured(4, NaN)).toBeNull();
  });
});
