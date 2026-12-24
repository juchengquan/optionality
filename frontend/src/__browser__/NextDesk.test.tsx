/** The desk's terminal measured in a real layout engine (ADR 0008, ADR 0023, #289): nothing pushed
 *  sideways from a 900px desk to a 2560px one, in session and out of it, with the inspector open or shut;
 *  columns dropped by measuring the room and the text rather than by any breakpoint; and the
 *  entry-style setting recolouring the fired entry row and nothing else. The behaviour is the
 *  jsdom suite's (`__tests__/NextDesk.test.tsx`).
 *
 *  Most of what is measured here is the owner's book at a width, in session or out of it, shut and
 *  then with one row inspected — and nothing about it changes between one measurement and the next.
 *  So that page is drawn ONCE, by "the owner's book, drawn once" below, and every measurement of it
 *  is a soft expectation named by the width, the session, the row inspected and what it measured,
 *  rather than a test of its own that drew the same page again: 48 drawings became 23. The one
 *  click that opens the row's inspector is part of the drawing, and so is the one that opens its
 *  history in session, made after everything measured without it. One `it` per drawing, not a
 *  `beforeAll` and an `it` per measurement: the suite's setup puts the real clock back after every
 *  test, so a page drawn in a `beforeAll` outside the session would be redrawn by its next poll
 *  inside it. A test that types, hovers, scrolls, resizes, sets a preference or serves another book
 *  keeps a drawing of its own.
 */
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { page, userEvent } from "vitest/browser";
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

/** A Sunday, 12:00 ET: outside the session, at an hour that would be in it on a weekday. */
const SUNDAY = new Date("2026-11-15T17:00:00Z");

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

/** Anything matching `selector` in the inspector drawn past the inspector's own box. */
function outsideOf(insp: HTMLElement, selector: string, skip = ""): string[] {
  const box = insp.getBoundingClientRect();
  return [...insp.querySelectorAll<Element>(selector)]
    .filter((el) => el.getClientRects().length > 0 && !(skip && el.classList.contains(skip)))
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left < box.left - 0.5 || r.right > box.right + 0.5;
    })
    .map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute("class") ?? ""} ${el.textContent?.slice(0, 20)}`);
}

/** Every label drawn past a chart's own edge, where the SVG clips it: inside the inspector and still
 *  cut, which a box test cannot see. */
function clippedLabels(svg: SVGSVGElement): string[] {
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

/** Where the condor's bracket falls short of joining exactly its two holding rows, as one unbroken
 *  line whatever rows lie between. */
function bracketFaults(): string[] {
  const parts = [...document.querySelectorAll<HTMLElement>(".nxd-bracket")]
    .map((b) => b.getBoundingClientRect()).sort((a, b) => a.top - b.top);
  if (parts.length === 0) return ["no bracket drawn"];
  const mid = (id: string) => { const r = rowOf(id).getBoundingClientRect(); return r.top + r.height / 2; };
  const out: string[] = [];
  if (Math.abs(parts[0]!.top - mid("h-calls")) >= 2) out.push(`starts at ${parts[0]!.top}, h-calls' middle at ${mid("h-calls")}`);
  const end = parts[parts.length - 1]!.bottom;
  if (Math.abs(end - mid("h-puts")) >= 2) out.push(`ends at ${end}, h-puts' middle at ${mid("h-puts")}`);
  for (let i = 1; i < parts.length; i++) {
    if (parts[i]!.top > parts[i - 1]!.bottom + 1) out.push(`broken between ${parts[i - 1]!.bottom} and ${parts[i]!.top}`);
  }
  return out;
}

afterEach(async () => {
  cleanup();
  document.documentElement.style.fontSize = "";
  for (const n of ["ui_entry", "ui_cols_combo"]) document.cookie = `${n}=;path=/;max-age=0`;
  await page.viewport(1280, 900);
});

type When = "in session" | "outside the session";
type Inspected = "h-calls" | "h-puts" | "h-ic" | "w-dec18";

/** Each measurement below, and the widths and session it was made at before the page was drawn once
 *  for all of them (each was a test of its own, and each drew the book again). */
const SIDEWAYS = [900, 1280, 2560];                  // nothing pushed sideways, shut and open on h-calls
const COLUMNS = [900, 1280, 1440, 2560];             // columns dropped as measured, in session
const DISTANCE_WHERE_DROPPED = [900, 1024, 1280, 1440]; // the distance in the name, in session
const PACE: Inspected[] = ["h-calls", "h-puts"];     // the pace explained, at SIDEWAYS, both sessions
const PAYOFF: Inspected[] = ["h-ic", "w-dec18"];     // the payoff, at SIDEWAYS, in session
// the burndown and IV chart, at SIDEWAYS, both sessions: the call spread's week, with a day missing
// its IV; and the 4-leg condor's two days, whose calls end half a point of IV apart, which put their
// names on top of each other
const HISTORY: Partial<Record<Inspected, number>> = { "h-calls": 7, "h-ic": 2 };

/** The drawings: per width and session, the book shut (on the first) and then each row inspected
 *  that any measurement above asks for there. */
function drawings(): { width: number; when: When; id: Inspected | null; shut: boolean }[] {
  const out: { width: number; when: When; id: Inspected | null; shut: boolean }[] = [];
  for (const when of ["in session", "outside the session"] as const) {
    for (const width of [900, 1024, 1280, 1440, 2560]) {
      const inSession = when === "in session";
      const ids = new Set<Inspected>();
      if (SIDEWAYS.includes(width)) {
        ids.add("h-calls");
        for (const id of PACE) ids.add(id);
        for (const id of Object.keys(HISTORY) as Inspected[]) ids.add(id);
        if (inSession) for (const id of PAYOFF) ids.add(id);
      }
      if (inSession && COLUMNS.includes(width)) ids.add("h-calls");
      const shutToo = SIDEWAYS.includes(width) || (inSession && DISTANCE_WHERE_DROPPED.includes(width));
      if (ids.size === 0 && !shutToo) continue;
      if (ids.size === 0) out.push({ width, when, id: null, shut: true });
      [...ids].forEach((id, i) => out.push({ width, when, id, shut: i === 0 && shutToo }));
    }
  }
  return out;
}

describe("the owner's book, drawn once per width, session and row inspected", () => {
  for (const { width, when, id, shut } of drawings()) {
    const inSession = when === "in session";
    const name = `at ${width}px ${when}, ${shut ? "shut" : ""}${shut && id ? ", then " : ""}${id ? `${id} inspected` : ""}`;
    it(name, async () => {
      if (!inSession) vi.setSystemTime(SUNDAY);
      await show(width);
      const at = (state: string) => (what: string) => `${width}px ${when}, ${state}: ${what}`;

      if (shut) {
        const say = at("shut");
        if (SIDEWAYS.includes(width)) {
          expect.soft(document.querySelector<HTMLElement>(".nx")!.dataset.arrangement, say("arrangement")).toBe("desk");
          expect.soft(overflowsSideways(), say("page overflows sideways")).toBe(false);
          expect.soft(table().scrollWidth, say("table scrolls sideways")).toBeLessThanOrEqual(table().clientWidth);
          expect.soft(misfits(), say("misfits")).toEqual([]);
        }
        if (inSession && COLUMNS.includes(width)) columnsDropped(width, "shut", say);
        if (inSession && width === 2560) {
          // every column on a wide desk; the rule's column drawn, so the name cell says no distance:
          // it is the rule line's
          expect.soft(shown(), say("every column on a wide desk")).toEqual(ONE_SET);
          expect.soft(shown(), say("the rule's column")).toContain("alarm");
          expect.soft(distances().refs, say("distances in the name")).toEqual([]);
          expect.soft(cellOf("w-dec18", "alarm"), say("w-dec18's rule line")).toMatch(/↑3\.60$/);
        }
        if (inSession && DISTANCE_WHERE_DROPPED.includes(width)) {
          // with the column fitting alone, wherever the rule's column drops the distance is in the name
          const { refs, faults } = distances();
          expect.soft(faults, say("distance faults")).toEqual([]);
          if (shown().includes("alarm")) expect.soft(refs, say("distances where the rule's column is drawn")).toEqual([]);
          else expect.soft(refs.length, say("rows with a distance in the name")).toBeGreaterThan(2);
          expect.soft(misfits(), say("misfits")).toEqual([]);
        }
        if (inSession && width === 1280) {
          // the condor's bracket, with the fixture's rules
          expect.soft(bracketFaults(), say("the condor's bracket")).toEqual([]);
        }
      }
      if (!id) return;

      await inspect(id);
      // the pace split and the samples are read when a holding is opened: waited for where the pace
      // or an open history is measured, as the tests these were waited
      if ((PACE.includes(id) && SIDEWAYS.includes(width)) || (!inSession && HISTORY[id] !== undefined)) await settle();
      const say = at(`${id} inspected`);
      const insp = document.querySelector<HTMLElement>(".nxd-inspector")!;

      if (id === "h-calls" && SIDEWAYS.includes(width)) {
        const box = insp.getBoundingClientRect();
        // beside the table, not over it
        expect.soft(box.left, say("inspector's left against the table's right")).toBeGreaterThanOrEqual(table().getBoundingClientRect().right);
        expect.soft(box.right, say("inspector's right against the window")).toBeLessThanOrEqual(document.documentElement.clientWidth);
        expect.soft(overflowsSideways(), say("page overflows sideways")).toBe(false);
        expect.soft(table().scrollWidth, say("table scrolls sideways")).toBeLessThanOrEqual(table().clientWidth);
        expect.soft(misfits(), say("misfits")).toEqual([]);
      }
      if (id === "h-calls" && inSession && COLUMNS.includes(width)) columnsDropped(width, "open", say);
      if (id === "h-calls" && inSession && width === 900) {
        expect.soft(shown().length, say("fewer columns on a narrow desk")).toBeLessThan(9);
        expect.soft(shown()[0], say("the first column")).toBe("name");
      }

      if (PACE.includes(id) && SIDEWAYS.includes(width)) {
        // the call spread's split declined with the route's reason and what would cover the gap; the
        // put spread's split whole — in session and out of it, since the inspector explains the pace
        // in both (#333)
        const pace = within(insp).getByRole("region", { name: "the pace explained" });
        expect.soft(pace.querySelector("[data-split]"), say("the pace's split")).toBeTruthy();
        expect.soft(pace.getBoundingClientRect().width, say("the pace's width")).toBeGreaterThan(200);
        expect.soft(outsideOf(insp, ".nx-pace, .nx-pace *"), say("the pace past the inspector")).toEqual([]);
        expect.soft(insp.scrollWidth, say("inspector scrolls sideways")).toBeLessThanOrEqual(insp.clientWidth);
        expect.soft(overflowsSideways(), say("page overflows sideways")).toBe(false);
        expect.soft(misfits(), say("misfits")).toEqual([]);
      }

      if (PAYOFF.includes(id) && inSession && SIDEWAYS.includes(width)) {
        // its chart is drawn at the inspector's measured width: every piece of it inside the
        // inspector's own box, and the inspector scrolling nothing sideways (#291)
        const svg = insp.querySelector<SVGSVGElement>(".nx-payoff-chart svg");
        // worth nothing unless the chart is there to be measured, at a usable size
        expect(svg, say("the payoff chart")).toBeTruthy();
        expect.soft(svg!.getBoundingClientRect().width, say("the payoff's width")).toBeGreaterThan(200);
        expect.soft(insp.querySelector("[data-marker='spx']"), say("the payoff's SPX marker")).toBeTruthy();
        expect.soft(outsideOf(insp, ".nx-payoff, .nx-payoff *"), say("the payoff past the inspector")).toEqual([]);
        expect.soft(clippedLabels(svg!), say("the payoff's labels clipped")).toEqual([]);
        expect.soft(insp.scrollWidth, say("inspector scrolls sideways")).toBeLessThanOrEqual(insp.clientWidth);
        expect.soft(overflowsSideways(), say("page overflows sideways")).toBe(false);
        expect.soft(misfits(), say("misfits")).toEqual([]);
        if (width === 900 && id === "h-ic") {
          // its text its own size in the narrowest inspector, rather than shrunk to fit
          const label = insp.querySelector<SVGTextElement>("[data-breakeven-label]")!;
          expect.soft(label.getBoundingClientRect().height, say("the breakeven label's height")).toBeGreaterThanOrEqual(10);
        }
      }

      // LAST, because in session it opens the history, which every measurement above was made without
      const days = HISTORY[id];
      if (days !== undefined && SIDEWAYS.includes(width)) {
        // the session decides whether the section starts open (#372)
        const toggle = within(insp).getByRole("button", { name: "History" });
        expect.soft(toggle.getAttribute("aria-expanded"), say("history starts")).toBe(inSession ? "false" : "true");
        if (inSession) {
          await userEvent.click(toggle);
          await settle();
        }
        const charts = [...insp.querySelectorAll<SVGSVGElement>(".nx-hist svg")];
        // worth nothing unless every chart is there to be measured, at a usable size: the burndown and
        // the IV chart
        expect(charts, say("the history's charts")).toHaveLength(2);
        charts.forEach((svg, i) => {
          expect.soft(svg.getBoundingClientRect().width, say(`history chart ${i}'s width`)).toBeGreaterThan(200);
          expect.soft(clippedLabels(svg), say(`history chart ${i}'s labels clipped`)).toEqual([]);
          expect.soft(overlapping(svg), say(`history chart ${i}'s labels overlapping`)).toEqual([]);
        });
        expect.soft(insp.querySelectorAll("[data-sample]"), say("days drawn")).toHaveLength(days);
        expect.soft(outsideOf(insp, ".nx-hist, .nx-hist *", "nx-hist-hit"), say("the history past the inspector")).toEqual([]);
        expect.soft(insp.scrollWidth, say("inspector scrolls sideways, history open")).toBeLessThanOrEqual(insp.clientWidth);
        expect.soft(overflowsSideways(), say("page overflows sideways, history open")).toBe(false);
        expect.soft(misfits(), say("misfits, history open")).toEqual([]);
        // beside the table, never over it, its history open
        const box = insp.getBoundingClientRect();
        expect.soft(box.left, say("inspector's left against the table's right, history open")).toBeGreaterThanOrEqual(table().getBoundingClientRect().right);
        expect.soft(box.right, say("inspector's right against the window, history open")).toBeLessThanOrEqual(document.documentElement.clientWidth);
      }
    });
  }
});

/** Columns dropped as measured (ADR 0008): the survival order's first n, drawn in the one set's
 *  order, exactly what this width draws, and the h-calls value cell whole. */
function columnsDropped(width: number, state: "shut" | "open", say: (what: string) => string): void {
  const drawn = shown();
  // the survival order's first n, drawn in the one set's order: nothing skipped for a narrower one
  const kept = SURVIVAL.slice(0, drawn.length - 1);
  expect.soft(drawn, say(`columns in the survival order: ${widths()}`)).toEqual(ONE_SET.filter((k) => k === "name" || kept.includes(k)));
  expect.soft(drawn, say(`columns drawn: ${widths()}`)).toEqual(DRAWN[width]![state]);
  expect.soft(misfits(), say(`misfits: ${widths()}`)).toEqual([]);
  expect.soft(overflowsSideways(), say("page overflows sideways")).toBe(false);
  // the gap signed beside the cost, both in words to a pointer and, in place of the sign, to a
  // reader (#379, 2026-11-16) — and none of it clipped
  const value = rowOf("h-calls").querySelector<HTMLElement>('[data-col="value"]')!;
  const drawnValue = value.querySelector<HTMLElement>(".nxd-v")!;
  expect.soft(drawnValue.textContent, say("h-calls' value")).toBe("4.40 +0.47");
  expect.soft(drawnValue.title, say("h-calls' value to a pointer")).toBe("cost to close 4.40, pace gap behind by 0.47");
  expect.soft(value.querySelector(".sr-only")!.textContent, say("h-calls' value to a reader")).toBe("cost to close 4.40, pace gap behind by 0.47");
  expect.soft(drawnValue.scrollWidth, say("h-calls' value cut")).toBeLessThanOrEqual(drawnValue.clientWidth + 0.5);
  expect.soft(drawnValue.getBoundingClientRect().right, say("h-calls' value past its cell")).toBeLessThanOrEqual(value.getBoundingClientRect().right + 0.5);
  expect.soft(rowOf("h-calls").querySelector('[data-col="pace_gap"]'), say("a pace gap column")).toBeNull();
  expect.soft(table().scrollWidth, say("table scrolls sideways")).toBeLessThanOrEqual(table().clientWidth);
}

/** A holding's Level chip says, outside the session, when the holding was valued (#354), so it is
 *  longer there: every holding at a Level — the longest, "manage-by · as valued at 00:59 SGT", among them —
 *  and the table still fits, the chip drawn whole inside its cell, and in the inspector too. */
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
        // the inspector's chip is its card's, and when it was valued is under the P&L (2026-12-24)
        expect(insp.querySelector(".nx-chip")!.textContent).toBe("manage-by");
        expect(insp.querySelector("[data-section='level'] [data-level-when]")?.textContent)
          .toBe(outsideIt ? "as valued at 00:59 SGT" : undefined);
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

describe("the burndown and the IV chart in the inspector (#372)", () => {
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

  // with the fixture's rules, measured on the owner's book drawn once at 1280px in session, above
  it("joins exactly the condor's two holding rows, with rules under both spreads", async () => {
    await show(1280, underBoth);
    expect(bracketFaults()).toEqual([]);
  });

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
