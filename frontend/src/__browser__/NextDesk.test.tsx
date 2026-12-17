/** The desk's terminal measured in a real layout engine (ADR 0008, ADR 0023, #289): nothing pushed
 *  sideways from a 900px desk to a 2560px one, in session and out of it, with the inspector open or shut;
 *  columns dropped by measuring the room and the text rather than by any breakpoint; and the
 *  entry-style setting recolouring the fired entry row and nothing else. The behaviour is the
 *  jsdom suite's (`__tests__/NextDesk.test.tsx`).
 */
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { page, userEvent } from "@vitest/browser/context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { HOLDINGS, MONITORS, payoffAnswer, QUOTES, samplesAnswer, volAnswer } from "../testing/ownerBook";
import { overflowsSideways, settle } from "./nextBook";

/* The owner-shaped book the desk's acceptance criteria name, served to the page. Here and not in a
   helper module beside `nextBook.ts`: only a test may import test support (check-test-support). */
const health = {
  db: true, provider: { name: "moomoo", ok: true },
  monitor: { last_sweep_at: "2026-11-10 23:14:05+08:00", alarms: { label: "active", bad: false },
    fetched_at: "2026-11-10 23:14:05+08:00" },
  settings: { sweep_seconds: 15, expired_retention_days: 7, manage_by_dte: 21, display_tz: "Asia/Singapore" },
};

/** Every holding with an exit schedule, so the pace gap's column has something to say. */
const scheduled = HOLDINGS.map((h) => ({
  ...h, schedule: { dte_at_open: 45, on_pace: 1.23, pace_gap: 0.47, target: 1, stop: 4,
    target_dte: 11, manage_by_dte: 21, reached: null, manage_by_due: false },
}));

/** The holdings served: `scheduled`, unless a test levels them (#354). */
let valued: object[] = scheduled;

/** Every write refused: a layout suite never changes the book. The payoff's POST is a read, and is
 *  answered (#291). */
function serveOwnerBook(extra: object[] = []): void {
  const quotes = [...QUOTES, ...extra];
  window.fetch = ((url: string, init?: RequestInit) => {
    const payoff = payoffAnswer(String(url).replace(/^.*\/api/, ""));
    // and a holding's samples (#295), a read too: an empty list in their place would break the page
    const read = payoff ?? samplesAnswer(String(url).replace(/^.*\/api/, ""))
      // and the pace split (#333), read once when a holding is opened
      ?? volAnswer(String(url).replace(/^.*\/api/, ""));
    if (read) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(read) });
    if (init?.method && init.method !== "GET") {
      return Promise.resolve({ ok: false, status: 409, json: () => Promise.resolve({ detail: "refused" }) });
    }
    const path = String(url).replace(/^.*\/api/, "");
    const body = path === "/quotes" ? quotes : path === "/monitors" ? MONITORS
      : path === "/health" ? health : path === "/positions/values" ? valued : [];
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  }) as unknown as typeof fetch;
}

const table = () => document.querySelector<HTMLElement>(".nxd-table")!;
const rowOf = (id: string) =>
  [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === id)!;
const cellOf = (id: string, col: string) => rowOf(id).querySelector(`[data-col="${col}"]`)?.textContent ?? "";
const shown = () => [...document.querySelectorAll<HTMLElement>(".nxd-head [data-col]")].map((c) => c.dataset.col!);

/** The page at a width, on the suite's pinned clock (in session) unless the test set another. */
async function show(width: number, extra: object[] = [], height = 900) {
  await page.viewport(width, height);
  serveOwnerBook(extra);
  render(<Next />);
  await settle();
}

async function inspect(id: string) {
  fireEvent.click(within(rowOf(id)).getByRole("button", { name: /./ }));
  await settle();
  expect(document.querySelector(".nxd-inspector")).toBeTruthy();
}

/** Any cell drawn past the table's right edge, or any figure cut short by its own cell: either one
 *  is a column that was kept without the room to draw it. The flexible column (the rule's sentence,
 *  or the name once that has dropped) gives up what it must, with an ellipsis, by design. */
function misfits(): string[] {
  const right = table().getBoundingClientRect().right;
  const flexible = shown().includes("alarm") ? "alarm" : "name";
  const out: string[] = [];
  for (const row of document.querySelectorAll<HTMLElement>(".nxd-row, .nxd-head")) {
    for (const cell of row.querySelectorAll<HTMLElement>(":scope > [data-col]")) {
      const key = cell.dataset.col!;
      if (cell.getBoundingClientRect().right > right + 0.5) out.push(`${row.dataset.ref} ${key} past the edge`);
      if (key !== flexible && cell.scrollWidth > cell.clientWidth + 1) {
        out.push(`${row.dataset.ref} ${key} cut: ${cell.scrollWidth} > ${cell.clientWidth}`);
      }
      // nothing drawn over a cell: the header's picker once sat on top of its last label
      const r = cell.getBoundingClientRect();
      const top = document.elementFromPoint(r.right - 3, r.top + r.height / 2);
      if (cell.textContent && r.width > 6 && r.height > 0 && top && !cell.contains(top)) out.push(`${row.dataset.ref ?? "header"} ${key} covered`);
    }
  }
  return out;
}

afterEach(async () => {
  cleanup();
  document.documentElement.style.fontSize = "";
  for (const n of ["ui_entry", "ui_cols_combo"]) document.cookie = `${n}=;path=/;max-age=0`;
  await page.viewport(1280, 900);
});

describe("nothing is pushed sideways, from a 900px desk to a 2560px one", () => {
  for (const when of ["in session", "outside the session"] as const) {
    for (const width of [900, 1280, 2560]) {
      it(`at ${width}px ${when}, with the inspector shut and open`, async () => {
        if (when === "outside the session") vi.setSystemTime(SUNDAY);
        await show(width);
        expect(document.querySelector<HTMLElement>(".nx")!.dataset.arrangement).toBe("desk");
        expect(overflowsSideways()).toBe(false);
        expect(table().scrollWidth).toBeLessThanOrEqual(table().clientWidth);
        expect(misfits()).toEqual([]);

        await inspect("h-calls");
        const insp = document.querySelector<HTMLElement>(".nxd-inspector")!.getBoundingClientRect();
        // beside the table, not over it
        expect(insp.left).toBeGreaterThanOrEqual(table().getBoundingClientRect().right);
        expect(insp.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
        expect(overflowsSideways()).toBe(false);
        expect(table().scrollWidth).toBeLessThanOrEqual(table().clientWidth);
        expect(misfits()).toEqual([]);
      });
    }
  }
});

/** A holding's Level chip says, outside the session, when the holding was valued (#354), so it is
 *  longer there: every holding at a Level — the longest, "manage-by · as valued at 00:59 SGT", among them —
 *  and the table still fits, the chip drawn whole inside its cell, and in the inspector too. */
/** A Sunday, 12:00 ET: outside the session, at an hour that would be in it on a weekday. */
const SUNDAY = new Date("2026-11-15T17:00:00Z");

describe("a Level's chip outside the session, with its valuation's time, fits", () => {
  const levelled = scheduled.map((h) => ({
    ...h, fetched_at: "2026-11-16 00:59:05+08:00",
    schedule: { ...h.schedule, reached: h.id === "h-calls" ? "stop" : h.id === "h-puts" ? "target" : null,
      manage_by_due: h.id === "h-ic" },
  }));
  beforeEach(() => { valued = levelled; });
  afterEach(() => { valued = scheduled; });

  /** Any chip not drawn whole inside its own cell, or its own box. */
  function cutChips(root: ParentNode): string[] {
    return [...root.querySelectorAll<HTMLElement>(".nx-chip")].flatMap((chip) => {
      const box = (chip.closest("[data-col]") ?? chip.parentElement!).getBoundingClientRect();
      const r = chip.getBoundingClientRect();
      return r.left < box.left - 0.5 || r.right > box.right + 0.5 || chip.scrollWidth > chip.clientWidth + 1
        ? [`"${chip.textContent}" ${Math.round(r.left)}–${Math.round(r.right)} in ${Math.round(box.left)}–${Math.round(box.right)}`]
        : [];
    });
  }

  for (const outsideIt of [false, true]) {
    for (const width of [900, 1280, 2560]) {
      it(`at ${width}px ${outsideIt ? "outside the session" : "in session"}, with the inspector shut and open`, async () => {
        // the session decides the chip's words (#371)
        if (outsideIt) vi.setSystemTime(SUNDAY);
        await show(width);
        const chip = (id: string) => rowOf(id).querySelector(".nx-chip")!.textContent;
        expect(chip("h-calls")).toBe(outsideIt ? "at stop · as valued at 00:59 SGT" : "at stop");
        expect(chip("h-ic")).toBe(outsideIt ? "manage-by · as valued at 00:59 SGT" : "manage-by");
        expect(overflowsSideways()).toBe(false);
        expect(table().scrollWidth).toBeLessThanOrEqual(table().clientWidth);
        expect(misfits()).toEqual([]);
        expect(cutChips(table())).toEqual([]);

        await inspect("h-ic");
        const insp = document.querySelector<HTMLElement>(".nxd-inspector")!;
        expect(insp.querySelector(".nx-chip")!.textContent)
          .toBe(outsideIt ? "manage-by · as valued at 00:59 SGT" : "manage-by");
        expect(overflowsSideways()).toBe(false);
        expect(misfits()).toEqual([]);
        expect(cutChips(table())).toEqual([]);
        expect(cutChips(insp)).toEqual([]);
      });
    }
  }
});

/** "market closed — valued at 01:00 SGT" and its refresh (#371), above the holdings outside the session:
 *  whole, on one box that nothing pushes sideways, at every desk width, with the inspector shut and
 *  open. */
describe("the market-closed line fits", () => {
  beforeEach(() => {
    vi.setSystemTime(SUNDAY);
    valued = scheduled.map((h) => ({ ...h, fetched_at: "2026-11-16 01:00:12+08:00" }));
  });
  afterEach(() => { valued = scheduled; });

  /** The line's words or its button cut, or reaching past the line's own box or the window. */
  function clipped(line: HTMLElement): string[] {
    const box = line.getBoundingClientRect();
    const edge = document.documentElement.clientWidth;
    return [line, ...line.querySelectorAll<HTMLElement>("*")].flatMap((el) => {
      const r = el.getBoundingClientRect();
      const out = r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.right > edge + 0.5
        || (el.tagName !== "svg" && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0);
      return out ? [`${el.tagName.toLowerCase()} "${el.textContent}" ${Math.round(r.left)}–${Math.round(r.right)}`] : [];
    });
  }

  for (const width of [900, 1280, 2560]) {
    it(`at ${width}px, with the inspector shut and open`, async () => {
      await show(width);
      // after the status line's clock since 2026-12-17, its drawn words (a reader hears them whole)
      const line = document.querySelector<HTMLElement>(".nx-status-session [aria-hidden]")!;
      // the words alone since #410: the header's refresh is the one there is
      expect(line.textContent).toBe("market closed — valued at 01:00 SGT");
      expect(within(line).queryByRole("button")).toBeNull();
      expect(clipped(line)).toEqual([]);
      expect(overflowsSideways()).toBe(false);

      await inspect("h-ic");
      expect(clipped(document.querySelector<HTMLElement>(".nx-status-session [aria-hidden]")!)).toEqual([]);
      expect(overflowsSideways()).toBe(false);
    });
  }

  it("is not drawn in session", async () => {
    vi.setSystemTime(new Date("2026-11-12T17:00:00Z"));
    await show(1280);
    expect(document.querySelector(".nx-status-session")).toBeNull();
  });
});

describe("the pace explained fits in the inspector (#333)", () => {
  /** Anything in the section drawn past the inspector's own box. */
  function outside(insp: HTMLElement): string[] {
    const box = insp.getBoundingClientRect();
    return [...insp.querySelectorAll<Element>(".nx-pace, .nx-pace *")]
      .filter((el) => el.getClientRects().length > 0)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < box.left - 0.5 || r.right > box.right + 0.5;
      })
      .map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute("class") ?? ""} ${el.textContent?.slice(0, 20)}`);
  }

  // the call spread's split declined with the route's reason and what would cover the gap; the put
  // spread's split whole — in session and out of it, since the inspector explains the pace in both
  for (const when of ["in session", "outside the session"] as const) for (const width of [900, 1280, 2560]) {
    for (const id of ["h-calls", "h-puts"]) {
      it(`${id}'s at ${width}px ${when}`, async () => {
        if (when === "outside the session") vi.setSystemTime(SUNDAY);
        await show(width);
        await inspect(id);
        const insp = document.querySelector<HTMLElement>(".nxd-inspector")!;
        const pace = within(insp).getByRole("region", { name: "the pace explained" });
        await settle();
        expect(pace.querySelector("[data-split]")).toBeTruthy();
        expect(pace.getBoundingClientRect().width).toBeGreaterThan(200);
        expect(outside(insp)).toEqual([]);
        expect(insp.scrollWidth).toBeLessThanOrEqual(insp.clientWidth);
        expect(overflowsSideways()).toBe(false);
        expect(misfits()).toEqual([]);
      });
    }
  }
});

describe("the payoff at expiry fits in the inspector (#291)", () => {
  /** Its chart is drawn at the inspector's measured width: every piece of it inside the inspector's
   *  own box, and the inspector scrolling nothing sideways, from the narrowest desk to a wide one. */
  function outside(insp: HTMLElement): string[] {
    const box = insp.getBoundingClientRect();
    return [...insp.querySelectorAll<Element>(".nx-payoff, .nx-payoff *")]
      .filter((el) => el.getClientRects().length > 0)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < box.left - 0.5 || r.right > box.right + 0.5;
      })
      .map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute("class") ?? ""} ${el.textContent?.slice(0, 20)}`);
  }

  /** Every label drawn past the chart's own edge, where the SVG clips it: inside the inspector
   *  and still cut, which the box test above cannot see. */
  function clipped(svg: SVGSVGElement): string[] {
    const box = svg.getBoundingClientRect();
    return [...svg.querySelectorAll("text")]
      .filter((t) => {
        const r = t.getBoundingClientRect();
        return r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5;
      })
      .map((t) => t.textContent ?? "");
  }

  for (const width of [900, 1280, 2560]) {
    for (const [id, what] of [["h-ic", "a held condor"], ["w-dec18", "a watched spread"]] as const) {
      it(`${what}'s, at ${width}px`, async () => {
        await show(width);
        await inspect(id);
        const insp = document.querySelector<HTMLElement>(".nxd-inspector")!;
        const svg = insp.querySelector<SVGSVGElement>(".nx-payoff svg");
        // worth nothing unless the chart is there to be measured, at a usable size
        expect(svg).toBeTruthy();
        expect(svg!.getBoundingClientRect().width).toBeGreaterThan(200);
        expect(insp.querySelector("[data-marker='spx']")).toBeTruthy();
        expect(outside(insp)).toEqual([]);
        expect(clipped(svg!)).toEqual([]);
        expect(insp.scrollWidth).toBeLessThanOrEqual(insp.clientWidth);
        expect(overflowsSideways()).toBe(false);
        expect(misfits()).toEqual([]);
      });
    }
  }

  it("keeps its text its own size in the narrowest inspector, rather than shrinking it to fit", async () => {
    await show(900);
    await inspect("h-ic");
    const label = document.querySelector<SVGTextElement>(".nxd-inspector [data-breakeven-label]")!;
    expect(label.getBoundingClientRect().height).toBeGreaterThanOrEqual(10);
  });
});

describe("the burndown and the IV chart fit in the inspector: open outside the session, opened in it (#372)", () => {
  /** Each chart drawn at the inspector's measured width: every piece inside the inspector's box,
   *  no label cut by its own SVG, nothing scrolling sideways — and the line under the burndown
   *  saying why a day is not the close when the pointer rests on it. */
  function outside(insp: HTMLElement): string[] {
    const box = insp.getBoundingClientRect();
    return [...insp.querySelectorAll<Element>(".nx-hist, .nx-hist *")]
      .filter((el) => el.getClientRects().length > 0 && !el.classList.contains("nx-hist-hit"))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < box.left - 0.5 || r.right > box.right + 0.5;
      })
      .map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute("class") ?? ""} ${el.textContent?.slice(0, 20)}`);
  }
  function clipped(svg: SVGSVGElement): string[] {
    const box = svg.getBoundingClientRect();
    return [...svg.querySelectorAll("text")]
      .filter((t) => {
        const r = t.getBoundingClientRect();
        return r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5;
      })
      .map((t) => t.textContent ?? "");
  }
  /** Labels drawn over one another, which a box test cannot see either. */
  function overlapping(svg: SVGSVGElement): string[] {
    const boxes = [...svg.querySelectorAll("text")].filter((t) => t.textContent)
      .map((t) => [t.textContent!, t.getBoundingClientRect()] as const);
    const out: string[] = [];
    boxes.forEach(([a, r], i) => boxes.slice(i + 1).forEach(([b, q]) => {
      if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1) out.push(`${a} / ${b}`);
    }));
    return out;
  }

  // the call spread's week, with a day missing its IV; and the 4-leg condor's two days, whose
  // calls end half a point of IV apart, which put their names on top of each other
  // the session decides whether the section starts open (#372)
  const cases = [["h-calls", 7], ["h-ic", 2]] as const;
  const whens = ["outside the session", "in session"] as const;
  for (const when of whens) for (const width of [900, 1280, 2560]) for (const [id, days] of cases) {
    it(`${id}'s at ${width}px ${when}`, async () => {
      if (when === "outside the session") vi.setSystemTime(SUNDAY);
      await show(width);
      await inspect(id);
      const insp = document.querySelector<HTMLElement>(".nxd-inspector")!;
      const toggle = within(insp).getByRole("button", { name: "History" });
      expect(toggle.getAttribute("aria-expanded")).toBe(when === "in session" ? "false" : "true");
      if (when === "in session") await userEvent.click(toggle);
      await settle();
      const charts = [...insp.querySelectorAll<SVGSVGElement>(".nx-hist svg")];
      // worth nothing unless every chart is there to be measured, at a usable size: the burndown and
      // the IV chart
      expect(charts).toHaveLength(2);
      for (const svg of charts) {
        expect(svg.getBoundingClientRect().width).toBeGreaterThan(200);
        expect(clipped(svg)).toEqual([]);
        expect(overlapping(svg)).toEqual([]);
      }
      expect(insp.querySelectorAll("[data-sample]")).toHaveLength(days);
      expect(outside(insp)).toEqual([]);
      expect(insp.scrollWidth).toBeLessThanOrEqual(insp.clientWidth);
      expect(overflowsSideways()).toBe(false);
      expect(misfits()).toEqual([]);
      // beside the table, never over it, its history open
      const box = insp.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(table().getBoundingClientRect().right);
      expect(box.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
    });
  }

  it("says why a day is not the close when the pointer rests on it", async () => {
    vi.setSystemTime(SUNDAY);
    await show(1280);
    await inspect("h-calls");
    await settle();
    const evening = document.querySelector<SVGGElement>(".nxd-inspector [data-sample][data-timing='after-close']")!;
    // drawn hollow, at a size a pointer can find
    const mark = evening.querySelector<SVGCircleElement>("[data-mark='off-close']")!;
    expect(getComputedStyle(mark).fill).toBe(getComputedStyle(document.querySelector(".nx")!).backgroundColor);
    expect(mark.getBoundingClientRect().width).toBeGreaterThanOrEqual(6);
    await userEvent.hover(mark);
    const said = document.querySelector(".nxd-inspector .nx-hist-said")!;
    expect(said.textContent).toMatch(/not the close: observed 20:30 ET, after the 16:15 ET close/);
    // and anywhere on the chart picks the nearest stop: the right-hand end is the last one, which
    // is today's valuation, drawn after the days (#360)
    const svg = document.querySelector<SVGSVGElement>(".nxd-inspector .nx-hist svg")!;
    const box = svg.getBoundingClientRect();
    await userEvent.hover(svg, { position: { x: box.width - 12, y: 10 } });
    expect(said.textContent).toMatch(/^valued now, 38 DTE/);
  });

  it("is one tab stop, whose arrow keys move from day to day", async () => {
    vi.setSystemTime(SUNDAY);
    await show(1280);
    await inspect("h-calls");
    await settle();
    const days = document.querySelector<HTMLElement>(".nxd-inspector .nx-hist-chart[role='group']")!;
    days.focus();
    expect(document.activeElement).toBe(days);
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    const said = document.querySelector(".nxd-inspector .nx-hist-said")!;
    expect(said.textContent).toMatch(/^20261104 · 44 DTE/);
    // the day said is the day marked
    expect(document.querySelector(".nxd-inspector [data-pointed]")?.getAttribute("data-sample")).toBe("2026-11-04");
  });

  it("is drawn in session when opened, and not before", async () => {
    await show(1280);
    await inspect("h-calls");
    const insp = document.querySelector<HTMLElement>(".nxd-inspector")!;
    expect(insp.querySelector(".nx-hist")).toBeNull();
    const toggle = within(insp).getByRole("button", { name: "History" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(toggle);
    await settle();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(insp.querySelectorAll(".nx-hist svg")).toHaveLength(2);
    // shut, it takes no room: nothing of it is drawn
    await userEvent.click(toggle);
    await settle();
    expect([...insp.querySelectorAll(".nx-hist")].filter((el) => el.getClientRects().length > 0)).toEqual([]);
  });
});

describe("columns are dropped as measured (ADR 0008)", () => {
  /** The one set (#372), in the order drawn, and the order it survives narrowing in. */
  const ONE_SET = ["name", "legs", "value", "pnl", "captured", "delta", "strip", "dte", "manage", "alarm"];
  const SURVIVAL = ["value", "pnl", "delta", "dte", "manage", "strip", "captured", "legs", "alarm"];

  /** Each drawn column's measured width, for a failure to say. */
  const widths = () => [...document.querySelectorAll<HTMLElement>(".nxd-head [data-col]")]
    .map((c) => `${c.dataset.col} ${Math.round(c.getBoundingClientRect().width)}px`).join(", ");

  // what each width draws, measured in this engine with the owner's book, in session: one set at
  // every hour (#372)
  const DRAWN: Record<number, { shut: string[]; open: string[] }> = {
    // the pace gap drawn in the value column (2026-11-16), where it had a column of its own: one
    // field of 91px where the two took 50 and 75, which leaves manage-by room at 900 open
    // where the rule's column drops, the name cell draws each rule's arrowed distance (the owner,
    // 2026-11-17), and makes room for it: the strip gives way at 900 shut and 1280 open, and
    // manage-by at 900 open
    900: {
      shut: ["name", "value", "pnl", "delta", "dte", "manage"],
      open: ["name", "value", "pnl", "delta", "dte"],
    },
    1280: {
      shut: ["name", "legs", "value", "pnl", "captured", "delta", "strip", "dte", "manage"],
      open: ["name", "value", "pnl", "delta", "dte", "manage"],
    },
    // the owner's desk (review of #415)
    1440: { shut: ["name", "legs", "value", "pnl", "captured", "delta", "strip", "dte", "manage"],
      open: ["name", "value", "pnl", "captured", "delta", "strip", "dte", "manage"] },
    2560: { shut: ONE_SET, open: ONE_SET },
  };
  for (const width of [900, 1280, 1440, 2560]) {
    it(`at ${width}px, drops in the survival order, with the inspector shut and open`, async () => {
      await show(width);
      for (const state of ["shut", "open"] as const) {
        if (state === "open") await inspect("h-calls");
        const drawn = shown();
        // the survival order's first n, drawn in the one set's order: nothing skipped for a narrower one
        const kept = SURVIVAL.slice(0, drawn.length - 1);
        expect(drawn, `${state}: ${widths()}`).toEqual(ONE_SET.filter((k) => k === "name" || kept.includes(k)));
        expect(drawn, `${state}: ${widths()}`).toEqual(DRAWN[width]![state]);
        expect(misfits(), `${state}: ${widths()}`).toEqual([]);
        expect(overflowsSideways()).toBe(false);
        // the gap signed beside the cost, both in words to a pointer and, in place of the sign, to a
        // reader (#379, 2026-11-16) — and none of it clipped
        const value = rowOf("h-calls").querySelector<HTMLElement>('[data-col="value"]')!;
        const drawnValue = value.querySelector<HTMLElement>(".nxd-v")!;
        expect(drawnValue.textContent).toBe("4.40 +0.47");
        expect(drawnValue.title).toBe("cost to close 4.40, pace gap behind by 0.47");
        expect(value.querySelector(".sr-only")!.textContent).toBe("cost to close 4.40, pace gap behind by 0.47");
        expect(drawnValue.scrollWidth).toBeLessThanOrEqual(drawnValue.clientWidth + 0.5);
        expect(drawnValue.getBoundingClientRect().right).toBeLessThanOrEqual(value.getBoundingClientRect().right + 0.5);
        expect(rowOf("h-calls").querySelector('[data-col="pace_gap"]')).toBeNull();
        expect(table().scrollWidth).toBeLessThanOrEqual(table().clientWidth);
      }
    });
  }

  it("draws every column on a wide desk and fewer on a narrow one", async () => {
    await show(2560);
    expect(shown()).toEqual(ONE_SET);
    cleanup();
    await show(900);
    await inspect("h-calls");
    expect(shown().length).toBeLessThan(9);
    expect(shown()[0]).toBe("name");
  });

  it("only ever gains columns as the window widens, never trades one for another", async () => {
    await show(900);
    await inspect("w-dec18");
    let before = shown();
    for (let width = 940; width <= 1700; width += 40) {
      await page.viewport(width, 900);
      await settle();
      const now = shown();
      expect(before.filter((k) => !now.includes(k)), `lost at ${width}px`).toEqual([]);
      expect(misfits(), `at ${width}px`).toEqual([]);
      before = now;
    }
  });

  it("drops columns when the text grows, at the same width — which no breakpoint can see", async () => {
    await show(1280);
    await inspect("h-ic");
    const at16 = shown();
    document.documentElement.style.fontSize = "22px";
    window.dispatchEvent(new Event("resize"));
    await settle();
    expect(shown().length).toBeLessThan(at16.length);
    expect(overflowsSideways()).toBe(false);
    expect(misfits()).toEqual([]);
  });

  /** Every rule row's arrowed distance in its name cell, and anything wrong with how it is drawn. */
  function distances(): { refs: string[]; faults: string[] } {
    const refs: string[] = [], faults: string[] = [];
    for (const row of document.querySelectorAll<HTMLElement>(".nxd-row[data-kind='rule']")) {
      const d = row.querySelector<HTMLElement>('[data-col="name"] [data-distance]');
      if (!d) continue;
      refs.push(row.dataset.ref!);
      const shownText = d.querySelector("[aria-hidden='true']")!.textContent!;
      if (!/^(↑|↓)\d|^(▲|▼) (at|past \d)/.test(shownText)) faults.push(`${row.dataset.ref} draws "${shownText}"`);
      if (!/^ rule .+ — /.test(d.querySelector(".sr-only")!.textContent!)) faults.push(`${row.dataset.ref} says no rule to a reader`);
      // drawn whole: inside its cell, and the cell inside the table
      const cell = d.closest<HTMLElement>("[data-col]")!.getBoundingClientRect(), r = d.getBoundingClientRect();
      if (r.right > cell.right + 0.5 || r.left < cell.left - 0.5) faults.push(`${row.dataset.ref} distance past its cell`);
      if (r.width < 4) faults.push(`${row.dataset.ref} distance squeezed to ${r.width}px`);
    }
    return { refs, faults };
  }

  // the owner, 2026-11-17: where the rule's column drops, the row says its distance — the short text
  // its rule line draws — in the name cell, where a fill bar fell back before; no bar anywhere
  for (const width of [900, 1024, 1280, 1440]) {
    for (const open of [false, true]) {
      it(`at ${width}px, the inspector ${open ? "open" : "shut"}: each rule row's distance where the rule's column has dropped`, async () => {
        document.cookie = "ui_cols_combo=alarm;path=/";
        await show(width);
        if (open) await inspect("w-dec18");
        expect(shown()).not.toContain("alarm");
        const { refs, faults } = distances();
        expect(refs).toEqual(expect.arrayContaining(["w-dec18", "w-dec18-delta", "w-lone"]));
        expect(faults).toEqual([]);
        expect(rowOf("w-dec18").querySelector("[data-distance] [aria-hidden='true']")!.textContent).toBe("↑3.60");
        expect(document.querySelectorAll("[data-fill], .nxd-fill, [role=meter]")).toHaveLength(0);
        expect(misfits()).toEqual([]);
        expect(overflowsSideways()).toBe(false);
      });
    }
  }

  it("at 2560px, where the rule's column is drawn, the name cell says no distance: it is the rule line's", async () => {
    await show(2560);
    expect(shown()).toContain("alarm");
    expect(distances().refs).toEqual([]);
    expect(cellOf("w-dec18", "alarm")).toMatch(/↑3\.60$/);
  });

  it("at 900px with the column fitting alone, wherever the rule's column drops the distance is in the name", async () => {
    for (const width of [900, 1024, 1280, 1440]) {
      await page.viewport(width, 900);
      cleanup();
      await show(width);
      const { refs, faults } = distances();
      expect(faults, `${width}px`).toEqual([]);
      if (shown().includes("alarm")) expect(refs, `${width}px`).toEqual([]);
      else expect(refs.length, `${width}px`).toBeGreaterThan(2);
      expect(misfits(), `${width}px`).toEqual([]);
    }
  });
});

describe("the header row", () => {
  it("stays at the top of the page while a long book scrolls under it, under the page's own header (#410)", async () => {
    const more = Array.from({ length: 40 }, (_, i) => ({
      ...QUOTES.find((q) => q.id === "w-dec31")!, id: `more-${i}`, code: `0115_C${7000 + i * 10}`,
      strike_date: "2027-01-15",
    }));
    await show(1280, more, 700);
    const head = document.querySelector<HTMLElement>(".nxd-head")!;
    expect(document.documentElement.scrollHeight).toBeGreaterThan(1400);
    window.scrollTo(0, 600);
    await settle();
    const page = document.querySelector<HTMLElement>(".nx-head")!.getBoundingClientRect().bottom;
    expect(page, "the page's header is drawn").toBeGreaterThan(30);
    expect(Math.abs(head.getBoundingClientRect().top - page)).toBeLessThan(1);
    window.scrollTo(0, 0);
  });
});

describe("the bracket and the attention colours, as drawn", () => {
  /** The owner's usual setup: a delta rule under each held spread's short leg. */
  const legRule = (id: string, holding: string, code: string, type: string) => ({
    ...QUOTES.find((q) => q.id === "w-lone")!, id, code, option_type: type, strike_date: "2026-12-18",
    held: true, scope: "leg", in_combos: [], positions: [{ id: holding, name: holding }],
  });
  const underBoth = [
    legRule("r-call-leg", "h-calls", "US.SPXW261218C7300000", "CALL"),
    legRule("r-put-leg", "h-puts", "US.SPXW261218P6400000", "PUT"),
  ];

  for (const [what, extra] of [["with the fixture's rules", []], ["with rules under both spreads", underBoth]] as const) {
    it(`joins exactly the condor's two holding rows, ${what}`, async () => {
      await show(1280, [...extra]);
      const parts = [...document.querySelectorAll<HTMLElement>(".nxd-bracket")]
        .map((b) => b.getBoundingClientRect()).sort((a, b) => a.top - b.top);
      expect(parts.length).toBeGreaterThan(0);
      const mid = (id: string) => { const r = rowOf(id).getBoundingClientRect(); return r.top + r.height / 2; };
      expect(Math.abs(parts[0]!.top - mid("h-calls"))).toBeLessThan(2);
      expect(Math.abs(parts[parts.length - 1]!.bottom - mid("h-puts"))).toBeLessThan(2);
      // one unbroken line, whatever rows lie between
      for (let i = 1; i < parts.length; i++) expect(parts[i]!.top).toBeLessThanOrEqual(parts[i - 1]!.bottom + 1);
    });
  }

  it("recolours only the fired entry row when entries are set to look like risk", async () => {
    // r-calls rings on its holding's row, which draws it (2026-11-17)
    const paint = () => Object.fromEntries(["w-dec04", "h-calls", "q-unknown", "w-dec18"].map((id) => {
      const row = rowOf(id);
      const chip = row.querySelector(".nx-chip");
      // the light scheme's wash and bar are the name cell's (2026-12-17), the dark's the row's
      const name = getComputedStyle(row.querySelector('[data-col="name"]')!);
      return [id, `${getComputedStyle(row).backgroundColor} ${name.backgroundImage} ${name.boxShadow} ${chip ? getComputedStyle(chip).backgroundColor : "-"}`];
    }));
    await show(1280);
    const opportunity = paint();
    cleanup();
    document.cookie = "ui_entry=risk;path=/";
    await show(1280);
    const risk = paint();
    expect(risk["w-dec04"]).not.toBe(opportunity["w-dec04"]);
    // and it now looks exactly like the fired risk rule
    expect(risk["w-dec04"]).toBe(risk["h-calls"]);
    for (const id of ["h-calls", "q-unknown", "w-dec18"]) expect(risk[id]).toBe(opportunity[id]);
  });
});
