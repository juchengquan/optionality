/** The burndown's arithmetic and words (#360), with no chart drawn: which day a pointer means, which
 *  day a key moves to, the value axis and where it puts a Stop it does not reach, where the tooltip
 *  goes, and what the tooltip and the status line say — in points per contract. What is DRAWN
 *  from these is `NextHistory.test.tsx`'s, and that it fits is the browser suite's. */
import { describe, expect, it } from "vitest";

import type { Sample, Samples } from "../shared/api";
import {
  correctionDte, costRuns, hasCost, nearestDay, nowLines, sampleWords, stepDay, tipLines, tipPlace, valueAxis,
  type PricedSample, type Unit,
} from "../burndown";

// every burndown is said in points per contract, the spread's own value (2026-11-17): never money
const points: Unit = {};

const day = (over: Partial<PricedSample> = {}): PricedSample => ({
  observed_on: "2026-11-03", dte: 45, cost_to_close: 2.3, on_pace: 2.02, timing: "close",
  observed_at: "2026-11-04 05:00:00+08:00", legs_iv: null, legs_vega: null, legs_delta: null, spx: null,
  before_correction: false,
  ...over,
} as PricedSample);

/** A credit of 2.00 sold at 45 DTE: the Target at half, the Stop at twice. */
function served(costs: number[], stop: number | null = 4): Samples {
  return {
    levels: { dte_at_open: 45, target: 1, stop, target_dte: 11, manage_by_dte: 21 },
    plan: [{ dte: 45, on_pace: 2 }, { dte: 30, on_pace: 1.6 }, { dte: 0, on_pace: 0 }],
    samples: costs.map((c, i) =>
      day({ observed_on: `2026-11-${String(3 + i).padStart(2, "0")}`, dte: 45 - i, cost_to_close: c })),
  } as Samples;
}
const held = { closed_on: null } as const;

describe("which day a pointer means", () => {
  it("is the day whose x is nearest, either side of it", () => {
    const xs = [10, 40, 70];
    expect(nearestDay(xs, 0)).toBe(0);
    expect(nearestDay(xs, 24)).toBe(0);
    expect(nearestDay(xs, 26)).toBe(1);
    expect(nearestDay(xs, 69)).toBe(2);
    expect(nearestDay(xs, 500)).toBe(2);
  });

  it("is no day when there are none", () => {
    expect(nearestDay([], 30)).toBeNull();
  });

  it("is the LATER of two stops at one x: in session today's valuation shares today's sample's x (#399's review)", () => {
    expect(nearestDay([0, 50, 100, 100], 99)).toBe(3);
    expect(nearestDay([0, 50, 100, 100], 101)).toBe(3);
  });
});

describe("which day a key moves to", () => {
  it("starts at either end, steps a day at a time, stops at the ends, and Escape lets go", () => {
    expect(stepDay("ArrowRight", null, 5)).toBe(0);
    expect(stepDay("ArrowLeft", null, 5)).toBe(4);
    expect(stepDay("ArrowRight", 1, 5)).toBe(2);
    expect(stepDay("ArrowRight", 4, 5)).toBe(4);
    expect(stepDay("ArrowLeft", 0, 5)).toBe(0);
    expect(stepDay("Home", 3, 5)).toBe(0);
    expect(stepDay("End", 0, 5)).toBe(4);
    expect(stepDay("Escape", 2, 5)).toBe("clear");
  });

  it("leaves Escape to the page when no day is pointed at, so it can close what holds the chart", () => {
    expect(stepDay("Escape", null, 5)).toBeUndefined();
  });

  it("leaves every other key alone, and every key with no days", () => {
    expect(stepDay("Tab", 1, 5)).toBeUndefined();
    expect(stepDay("ArrowRight", null, 0)).toBeUndefined();
  });
});

describe("the value axis", () => {
  it("fits the days, the plan and the Target, and leaves a Stop beyond them off the scale, marked", () => {
    const axis = valueAxis(served([2.1, 1.9, 1.7]), held);
    // the costs and the plan run 0 to 2.1: the Stop at 4 would have put them in the bottom half
    expect(axis.hi).toBeLessThan(4);
    expect(axis.hi).toBeGreaterThanOrEqual(2.1);
    expect(axis.lo).toBe(0);
    expect(axis.stop).toEqual({ value: 4, off: "above" });
  });

  it("draws a Stop the days reach on the scale", () => {
    const axis = valueAxis(served([2.1, 3.2, 4.4]), held);
    expect(axis.hi).toBeGreaterThanOrEqual(4.4);
    expect(axis.stop).toEqual({ value: 4, off: null });
  });

  it("is never a single value: with every figure at zero it still has a height to draw in", () => {
    const flat = served([0, 0], null);
    flat.levels = { ...flat.levels!, target: null };
    flat.plan = flat.plan.map((p) => ({ ...p, on_pace: 0 }));
    const axis = valueAxis(flat, held);
    expect(axis.hi).toBeGreaterThan(axis.lo);
    expect(axis.ticks.length).toBeGreaterThan(1);
  });

  it("has no Stop to mark when there is none", () => {
    expect(valueAxis(served([2.1], null), held).stop).toBeNull();
  });

  it("names every tick once, from the bottom of the scale to its top, and includes today", () => {
    const axis = valueAxis(served([2.1, 1.9]), { closed_on: null, cost_to_close: 2.6, dte: 43 });
    expect(axis.hi).toBeGreaterThanOrEqual(2.6);
    expect(new Set(axis.ticks).size).toBe(axis.ticks.length);
    expect(axis.ticks[0]).toBe(axis.lo);
    expect(axis.ticks.at(-1)).toBe(axis.hi);
    expect(axis.now).toEqual({ dte: 43, cost: 2.6 });
  });

  it("takes a gutter as wide as its widest label", () => {
    const pts = valueAxis(served([2.1, 1.9]), held);
    expect(pts.L).toBeGreaterThan(Math.max(...pts.labels.map((l) => l.length)) * 6);
  });

  it("says points, never money: a tick is the figure itself", () => {
    const labels = valueAxis(served([2.1, 1.9]), held).labels;
    expect(labels).toContain("0.5");
    expect(labels.join(" ")).not.toMatch(/\$/);
  });

  it("writes each tick to the places its value needs, whatever its place on the axis", () => {
    // a cost below zero puts a fraction FIRST: `ticks.map(tick)` handed `tick` each tick's index as
    // its places, so −0.5 at index 0 was written "−1"
    const debit = served([-0.4, 0.6, 1.1], null);
    debit.plan = [{ dte: 45, on_pace: 0.6 }, { dte: 0, on_pace: 0 }];
    const axis = valueAxis(debit, held);
    expect(axis.ticks).toEqual([-0.5, 0, 0.5, 1, 1.5]);
    expect(axis.labels).toEqual(["−0.5", "0", "0.5", "1", "1.5"]);
    // the gutter fits "−0.5", the widest label: 4 characters at 6.6px, ceiled, plus 10
    expect(axis.L).toBe(37);
  });

  it("writes a small step to the places it needs at the second tick too", () => {
    // positive and in order, the second tick (index 1) was written to one place: 0.05 as "0.1".
    // d3's steps are 1, 2 or 5 times a power of ten, so a step of 0.05 is the case that shows it
    const credit = served([0.03, 0.08, 0.15], null);
    // the helper's Target of 1 would stretch the scale past any small step
    credit.levels = { ...credit.levels!, target: 0.04 };
    credit.plan = [{ dte: 45, on_pace: 0.08 }, { dte: 0, on_pace: 0 }];
    const axis = valueAxis(credit, held);
    expect(axis.ticks.slice(0, 2)).toEqual([0, 0.05]);
    expect(axis.labels.slice(0, 3)).toEqual(["0", "0.05", "0.1"]);
  });
});

describe("where the tooltip goes", () => {
  const box = { W: 272, H: 208, tipW: 192, tipH: 80 };
  it("is at the edge further from the day's point: the top over a low point, the bottom under a high one", () => {
    expect(tipPlace({ ...box, x: 136, y: 150 }).top).toBe(0);
    expect(tipPlace({ ...box, x: 136, y: 40 }).top).toBe(208 - 80);
  });

  it("is centred on the day and never leaves the chart, at either end", () => {
    expect(tipPlace({ ...box, x: 136, y: 150 }).left).toBe(136 - 96);
    expect(tipPlace({ ...box, x: 20, y: 150 }).left).toBe(0);
    expect(tipPlace({ ...box, x: 260, y: 150 }).left).toBe(272 - 192);
  });

  it("goes beside the day where neither edge leaves room above or below its point", () => {
    // a tooltip taller than either side of a point in the middle, on a wide chart
    const tall = { W: 900, H: 208, tipW: 192, tipH: 110 };
    const right = tipPlace({ ...tall, x: 300, y: 104 });
    expect(right.left).toBeGreaterThan(300);
    expect(right.top).toBe(104 - 55);
    const left = tipPlace({ ...tall, x: 800, y: 104 });
    expect(left.left + 192).toBeLessThan(800);
  });

  it("stays at the edge, inside the chart, where there is no room beside either", () => {
    const place = tipPlace({ W: 272, H: 208, tipW: 192, tipH: 110, x: 136, y: 104 });
    expect(place.left).toBe(40);
    expect(place.top + 110).toBeLessThanOrEqual(208);
    expect(place.top).toBeGreaterThanOrEqual(0);
  });
});

describe("what a day says", () => {
  it("in the tooltip: the day, points per contract, on pace, the gap and why it is off-close", () => {
    const lines = tipLines(day({ timing: "after-close", observed_at: "2026-11-04 09:30:00+08:00" }), points);
    expect(lines.day).toBe("20261103 · 45 DTE");
    expect(lines.cost).toBe("to close: 2.30");
    expect(lines.pace).toBe("on pace 2.02");
    // the gap in points, as every Pace gap on the page is said: 2.30 against 2.02
    expect(lines.gap).toEqual({ words: "behind by 0.28", outcome: "loss" });
    expect(lines.why).toBe("not the close: 20:30 ET, after the 16:15 ET close");
  });

  it("nothing about the close for a close", () => {
    const lines = tipLines(day({ cost_to_close: 1.5, on_pace: 1.8 }), points);
    expect(lines.cost).toBe("to close: 1.50");
    expect(lines.pace).toBe("on pace 1.80");
    expect(lines.gap).toEqual({ words: "ahead by 0.30", outcome: "gain" });
    expect(lines.why).toBeNull();
  });

  it("no pace and no gap for a day with no plan", () => {
    const lines = tipLines(day({ on_pace: null }), points);
    expect(lines.pace).toBeNull();
    expect(lines.gap).toBeNull();
  });

  it("before the open, and before times were kept", () => {
    expect(tipLines(day({ timing: "before-open", observed_at: "2026-11-04 13:05:00+08:00" }), points).why)
      .toBe("not the close: 00:05 ET, before the 09:30 ET open");
    expect(tipLines(day({ timing: "unrecorded", observed_at: null }), points).why)
      .toBe("not timed: whether it was the close is not known");
  });

  it("in the status line, everything the tooltip says and the whole reason", () => {
    expect(sampleWords(day(), points))
      .toBe("20261103 · 45 DTE · to close: 2.30 · on pace 2.02 · behind by 0.28"
        + " — in hours (observed 16:00 ET)");
  });
});

describe("what today's valuation says", () => {
  it("its DTE and its cost to close, per contract in points", () => {
    expect(nowLines({ dte: 38, cost: 4.4 }, points)).toEqual({ day: "valued now · 38 DTE", cost: "to close: 4.40" });
  });
});

describe("a day summed before a leg's quantity was corrected (#359)", () => {
  const before = day({ before_correction: true });

  it("says so in the tooltip, and measures no gap from it: its Cost to close is another structure's", () => {
    const lines = tipLines(before, points);
    expect(lines.corrected).toBe("summed before a leg's quantity was corrected");
    expect(lines.gap).toBeNull();
    expect(tipLines(day(), points).corrected).toBeNull();
  });

  it("says so in the status line", () => {
    expect(sampleWords(before, points))
      .toBe("20261103 · 45 DTE · to close: 2.30 · on pace 2.02"
        + " — in hours (observed 16:00 ET) — summed before a leg's quantity was corrected");
  });

  it("is the New York market day of the correction, as a DTE on the days' own reckoning", () => {
    const days = [day({ observed_on: "2026-11-03", dte: 45 }), day({ observed_on: "2026-11-04", dte: 44 })];
    // 13:26 in Singapore on the 5th is 00:26 on the 5th in New York
    expect(correctionDte({ samples: days, qty_corrected_at: "2026-11-05 13:26:06+08:00" })).toBe(43);
    // 09:00 in Singapore on the 5th is still the 4th in New York
    expect(correctionDte({ samples: days, qty_corrected_at: "2026-11-05 09:00:00+08:00" })).toBe(44);
    expect(correctionDte({ samples: days, qty_corrected_at: null })).toBeNull();
    expect(correctionDte({ samples: [], qty_corrected_at: "2026-11-05 13:26:06+08:00" })).toBeNull();
  });

  it("splits the line where the structure changed: the days before, joined to the first after, apart", () => {
    const days = [44, 43, 42, 41].map((dte, i) => ({ dte, before_correction: i < 2 }));
    expect(costRuns(days)).toEqual([
      { before: true, run: [days[0], days[1], days[2]] },
      { before: false, run: [days[2], days[3]] },
    ]);
    // a missed day still breaks it
    const gap = [{ dte: 44, before_correction: true }, { dte: 41, before_correction: false }];
    expect(costRuns(gap)).toEqual([
      { before: true, run: [gap[0]] }, { before: false, run: [gap[1]] },
    ]);
    expect(costRuns([{ dte: 2, before_correction: false }])).toEqual([{ before: false, run: [{ dte: 2, before_correction: false }] }]);
  });
});

describe("a day with no Cost to close (#380)", () => {
  // out of hours a leg has no two-sided quote, and the day is kept for its vol readings alone
  const costless = { ...day({ observed_on: "2026-11-04", dte: 44 }), cost_to_close: null } as Sample;

  it("is not a point", () => {
    expect(hasCost(day())).toBe(true);
    expect(hasCost(costless)).toBe(false);
  });
});
