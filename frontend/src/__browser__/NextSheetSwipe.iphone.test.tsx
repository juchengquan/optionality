/** The phone's bottom sheets swiped away (the owner, 2026-12-22), under Playwright's iPhone profile
 *  with a real finger (Chrome's own touch events, through CDP): Add, Settings, a holding's detail and
 *  a closed trade's, each the one component. Down from the handle closes, and down from the content
 *  where it is at its top; content scrolled down scrolls instead. A swipe closes as the button does:
 *  the Back entry given up, the focus where it was. And what is inside is still used by touch. */
/// <reference types="@vitest/browser-playwright" />
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { cdp, commands, page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { closedBookService } from "../testing/closedBook";
import { overflowsSideways, serveBook, settle } from "./nextBook";
import { HOLDINGS, MONITORS, payoffAnswer, QUOTES, samplesAnswer, volAnswer } from "../testing/ownerBook";
import { openPayoffCharts } from "../testing/payoffChart";

afterEach(async () => {
  // a test that failed with the finger down would leave it down for every test after it
  if (pressed) await touch("touchCancel");
  cleanup();
  await commands.reducedMotion("no-preference");
  await page.viewport(390, 664);
});

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

type At = { x: number; y: number };
let pressed = false;
const touch = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", at?: At) => {
  pressed = at !== undefined;
  return cdp().send("Input.dispatchTouchEvent", {
    type, touchPoints: at ? [{ x: Math.round(at.x), y: Math.round(at.y) }] : [],
  });
};
/** A finger put down and moved, `step` px a frame, and not lifted. */
async function press(from: At, to: At, step = 40): Promise<void> {
  await touch("touchStart", from);
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) / step));
  for (let i = 1; i <= n; i++) {
    await frame();
    await touch("touchMove", { x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n });
  }
  await frame();
}
async function drag(from: At, to: At, step?: number): Promise<void> {
  await press(from, to, step);
  await touch("touchEnd");
  await settle();
}
async function tap(el: Element): Promise<void> {
  el.scrollIntoView({ block: "center" });
  await settle();
  const r = el.getBoundingClientRect();
  await touch("touchStart", { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  await frame();
  await touch("touchEnd");
  await settle();
}

const health = {
  db: true, provider: { name: "moomoo", ok: true },
  monitor: { last_sweep_at: "2026-11-10 23:14:05+08:00", alarms: { label: "active", bad: false },
    fetched_at: "2026-11-10 23:14:05+08:00" },
  settings: { sweep_seconds: 15, expired_retention_days: 7, manage_by_dte: 21, display_tz: "Asia/Singapore" },
};
/** The owner-shaped book, with a payoff and a history to draw. */
function serveOwnerBook(): void {
  window.fetch = ((url: string) => {
    const path = String(url).replace(/^.*\/api/, "");
    const body = payoffAnswer(path) ?? samplesAnswer(path) ?? volAnswer(path)
      ?? (path === "/quotes" ? QUOTES : path === "/monitors" ? MONITORS : path === "/health" ? health
        : path === "/positions/values" ? HOLDINGS : []);
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  }) as unknown as typeof fetch;
}

type Opened = { sheet: HTMLElement; opener: HTMLElement };
async function from(opener: HTMLElement, name?: string): Promise<Opened> {
  // the page's own entry, which another test may have left as a panel's
  window.history.replaceState(null, "");
  opener.focus();
  await userEvent.click(opener);
  const sheet = await screen.findByRole("dialog", name === undefined ? {} : { name });
  await settle();
  return { sheet, opener };
}
async function openHolding(): Promise<Opened> {
  serveOwnerBook();
  render(<Next />);
  await settle();
  const opened = await from(screen.getByRole("button", { name: "details of 1218_C7300 held" }));
  // its payoff's chart, folded away until asked for, is what these fingers meet
  await waitFor(() => { if (openPayoffCharts(opened.sheet) === 0) throw new Error("no payoff yet"); });
  await settle();
  return opened;
}
async function openAdd(): Promise<Opened> {
  serveBook();
  render(<Next />);
  await settle();
  return from(screen.getByRole("button", { name: "add" }), "Add a spread or contract");
}
const SHEETS: [string, () => Promise<Opened>][] = [
  ["Add", openAdd],
  ["Settings", async () => {
    serveBook();
    render(<Next />);
    await settle();
    return from(screen.getByRole("button", { name: "settings" }), "Settings");
  }],
  ["a holding's detail", openHolding],
  ["a closed trade's", async () => {
    window.fetch = closedBookService().fetch;
    render(<Next />);
    await settle();
    const journal = screen.getByRole("region", { name: "closed trades" });
    await userEvent.click(within(journal).getByRole("button", { name: "Closed trades" }));
    await settle();
    return from(within(journal).getAllByRole("button", { name: /^details of / })[0]!);
  }],
];

const top = (el: Element) => el.getBoundingClientRect().top;
/** Where a finger takes hold of the handle: the middle of the sheet's top. */
const handleOf = (sheet: HTMLElement): At => ({ x: 195, y: top(sheet) + 9 });
/** On the content, clear of the handle and of the title. */
const contentOf = (sheet: HTMLElement): At => ({ x: 195, y: top(sheet) + 110 });
const down = (at: At, px: number): At => ({ x: at.x, y: at.y + px });
const isOpen = () => screen.queryByRole("dialog") !== null;

describe.each(SHEETS)("%s sheet", (_name, open) => {
  /** Opened on a screen low enough that any of them scrolls inside. */
  async function openLow(): Promise<Opened> {
    await page.viewport(390, 420);
    const o = await open();
    expect(o.sheet.scrollHeight - o.sheet.clientHeight, "the sheet has nothing to scroll").toBeGreaterThan(60);
    return o;
  }
  /** What closing by the button leaves: nothing drawn, the Back entry given up, the focus back. */
  async function closedAsTheButtonDoes(opener: HTMLElement): Promise<void> {
    await waitFor(() => expect(isOpen()).toBe(false));
    await settle();
    // given up by a history.back(), which is answered later
    await waitFor(() => expect(window.history.state?.panel, "its Back entry is still held").toBeFalsy());
    expect(document.activeElement).toBe(opener);
    expect(document.documentElement.hasAttribute("data-base-ui-scroll-locked"), "the page is still locked").toBe(false);
  }

  it("follows a finger down from the top of its content, its backdrop clearing, and closes", async () => {
    const { sheet, opener } = await openLow();
    const rest = top(sheet), at = contentOf(sheet), backdrop = document.querySelector("[data-slot='sheet-overlay']")!;
    expect(getComputedStyle(backdrop).opacity).toBe("1");
    await press(at, down(at, 200));
    expect(top(sheet) - rest, "the sheet did not follow the finger").toBeGreaterThan(150);
    expect(Number(getComputedStyle(backdrop).opacity)).toBeLessThan(0.7);
    expect(isOpen()).toBe(true);
    await touch("touchEnd");
    await closedAsTheButtonDoes(opener);
  });

  it("scrolls its content, and stays, where that is scrolled down", async () => {
    const { sheet } = await openLow();
    sheet.scrollTop = sheet.scrollHeight;
    await settle();
    const was = sheet.scrollTop, rest = top(sheet), at = contentOf(sheet);
    await drag(at, down(at, 45), 5);
    expect(sheet.scrollTop, "the content did not scroll").toBeLessThan(was);
    expect(isOpen()).toBe(true);
    expect(top(sheet)).toBeCloseTo(rest, 0);
  });

  it("closes by its handle, with its content scrolled down too", async () => {
    const { sheet, opener } = await openLow();
    sheet.scrollTop = sheet.scrollHeight;
    await settle();
    const was = sheet.scrollTop, rest = top(sheet), at = handleOf(sheet);
    await press(at, down(at, 200));
    expect(top(sheet) - rest, "the sheet did not follow the finger").toBeGreaterThan(150);
    expect(sheet.scrollTop, "the content scrolled under the handle").toBe(was);
    await touch("touchEnd");
    await closedAsTheButtonDoes(opener);
  });

  it("goes back to where it was after a short slow drag: open or shut, and nothing between", async () => {
    const { sheet } = await openLow();
    const rest = top(sheet), at = handleOf(sheet);
    await press(at, down(at, 40), 4);
    expect(top(sheet) - rest).toBeGreaterThan(20);
    await touch("touchEnd");
    await settle();
    expect(isOpen()).toBe(true);
    expect(top(sheet)).toBeCloseTo(rest, 0);
    // and its content scrolls again, as it did not while the handle was held
    const on = contentOf(sheet);
    await drag(on, { x: on.x, y: on.y - 45 }, 5);
    expect(sheet.scrollTop, "the content no longer scrolls").toBeGreaterThan(0);
  });

  it("is not lifted off the bottom of the screen by a finger going up", async () => {
    const { sheet } = await open();
    const at = handleOf(sheet), bottom = sheet.getBoundingClientRect().bottom;
    await press(at, { x: at.x, y: at.y - 60 });
    expect(sheet.getBoundingClientRect().bottom).toBeCloseTo(bottom, 0);
    await touch("touchEnd");
    await settle();
    expect(isOpen()).toBe(true);
  });

  it("leaves nothing for the next Back to close after a swipe, and opens again", async () => {
    const { sheet, opener } = await open();
    const at = handleOf(sheet);
    await drag(at, down(at, sheet.offsetHeight * 0.7));
    await closedAsTheButtonDoes(opener);
    await userEvent.click(opener);
    const again = await screen.findByRole("dialog");
    await settle();
    expect(again.getBoundingClientRect().bottom).toBeCloseTo(window.innerHeight, 0);
    window.history.back();
    await closedAsTheButtonDoes(opener);
  });

  it("closes by a tap over it, on the backdrop", async () => {
    const { sheet, opener } = await openLow();
    await touch("touchStart", { x: 195, y: top(sheet) / 2 });
    await frame();
    await touch("touchEnd");
    await closedAsTheButtonDoes(opener);
  });

  it("slides nowhere with reduced motion, opened or swiped away", async () => {
    await commands.reducedMotion("reduce");
    const moving = () => document.getAnimations().filter((a) => a.effect?.getComputedTiming().duration !== 0).length;
    const { sheet, opener } = await open();
    await userEvent.click(within(sheet).getByRole("button", { name: "close sheet" }));
    await closedAsTheButtonDoes(opener);
    fireEvent.click(opener);
    const again = await screen.findByRole("dialog");
    expect(moving()).toBe(0);
    await settle();
    const at = handleOf(again);
    await press(at, down(at, again.offsetHeight * 0.7));
    await touch("touchEnd");
    expect(moving()).toBe(0);
    await closedAsTheButtonDoes(opener);
  });
});

/** With what a sheet has more of opened in it: the group of Settings with the most boxes, and the
 *  closed trade's correction. */
const FILLED: [string, () => Promise<Opened>, RegExp | null][] = [
  ["Add", SHEETS[0]![1], null],
  ["Settings", SHEETS[1]![1], /^Service/],
  ["a holding's detail", SHEETS[2]![1], null],
  ["a closed trade's", SHEETS[3]![1], /save correction/i],
];
describe.each(FILLED)("the focus, in %s sheet", (_name, open, more) => {
  it("brings a control out from under what sticks at the top, wherever it was scrolled to", async () => {
    await page.viewport(390, 420);
    const { sheet } = await open();
    if (more) {
      await userEvent.click(within(sheet).getByRole("button", { name: more }));
      await settle();
    }
    // room to scroll the last of them to the top as well
    sheet.querySelector<HTMLElement>(".nxp-sheet-body")!.style.paddingBottom = "600px";
    // the handle in every sheet, and in a detail its title too
    const stuck = [...sheet.querySelectorAll("[data-slot='sheet-handle'], .nxp-sheet-head")];
    const close = within(sheet).getByRole("button", { name: "close sheet" });
    const controls = [...sheet.querySelectorAll<HTMLElement>("button, input, select, a[href], summary")]
      .filter((el) => el !== close && !el.closest(".nxp-sheet-head") && !el.matches(":disabled")
        && el.getClientRects().length > 0);
    const covered: string[] = [];
    let tried = 0;
    for (const el of controls) {
      (document.activeElement as HTMLElement).blur();
      // its top just past the sheet's, where the browser scrolls no further than it must
      sheet.scrollTop += top(el) - top(sheet) + 4;
      if (top(el) > top(sheet) - 3) continue; // too near an end of the sheet to be put there
      tried += 1;
      el.focus();
      await frame();
      const under = Math.max(...stuck.map((over) => over.getBoundingClientRect().bottom)) - top(el);
      // clear of it by more than Safari falls short: it scrolls a text box 7px less far than Chromium.
      // At the very top nothing was left to scroll: the Add form's first row rests right under the handle
      if (under > (sheet.scrollTop <= 0 ? 0 : -8)) covered.push(`${el.getAttribute("aria-label") ?? el.textContent ?? ""} by ${under.toFixed(1)}px`);
    }
    expect(tried, "nothing in it could be scrolled there").toBeGreaterThan(0);
    expect(covered).toEqual([]);
  });
});

describe("a sheet swiped away", () => {
  it("goes on down from the finger, never back up first", async () => {
    const { sheet } = await openHolding();
    const at = handleOf(sheet);
    await press(at, down(at, sheet.offsetHeight * 0.6));
    const tops = [top(sheet)];
    const lifted = touch("touchEnd");
    while (sheet.isConnected) { tops.push(top(sheet)); await frame(); }
    await lifted;
    await settle();
    // worth nothing unless it was seen on its way out
    expect(new Set(tops).size, tops.join(" ")).toBeGreaterThan(3);
    tops.forEach((t, i) => { if (i > 0) expect(t, tops.join(" ")).toBeGreaterThanOrEqual(tops[i - 1]! - 0.5); });
  });
});

/** A finger as iOS may report one, from its first pixel, where Chrome says nothing until it is past
 *  its slop: touch events made here, at each of `moves` from where it went down. What scrolling such a
 *  finger does is the phone's own and does not happen; `prevented` is whether any move refused it,
 *  and `cancelable` false is how a browser that has begun to scroll sends them. */
async function finger(on: Element, at: At, moves: [dx: number, dy: number][], cancelable = true) {
  const send = (type: "touchstart" | "touchmove" | "touchend", x: number, y: number) => {
    const t = new Touch({ identifier: 7, target: on, clientX: x, clientY: y });
    const touches = type === "touchend" ? [] : [t];
    const e = new TouchEvent(type, { bubbles: true, cancelable, composed: true, touches,
      targetTouches: touches, changedTouches: [t] });
    on.dispatchEvent(e);
    return e.defaultPrevented;
  };
  send("touchstart", at.x, at.y);
  let prevented = false;
  let [x, y] = [at.x, at.y];
  for (const [dx, dy] of moves) {
    await frame();
    [x, y] = [at.x + dx, at.y + dy];
    prevented = send("touchmove", x, y) || prevented;
  }
  await frame();
  return { prevented, lift: async () => { send("touchend", x, y); await settle(); } };
}
/** On from `first` to `last` in steps of a few pixels. */
function path(first: [number, number], last: [number, number], step = 8): [number, number][] {
  const [dx, dy] = [last[0] - first[0], last[1] - first[1]];
  const n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / step);
  return [first, ...Array.from({ length: n }, (_, i): [number, number] =>
    [first[0] + (dx * (i + 1)) / n, first[1] + (dy * (i + 1)) / n])];
}

describe("a finger told of from its first pixel, as iOS may", () => {
  /** A holding's sheet with its payoff chart in reach and its content at the top. */
  async function chartAtTop() {
    const { sheet } = await openHolding();
    const svg = await waitFor(() => {
      const found = sheet.querySelector<SVGSVGElement>(".nx-payoff-chart svg");
      if (!found) throw new Error("not drawn yet");
      return found;
    });
    const body = sheet.querySelector<HTMLElement>(".nxp-sheet-body")!;
    body.style.marginTop = `${-(top(svg) - top(body) - 60)}px`;
    await settle();
    expect(sheet.scrollTop).toBe(0);
    const r = svg.getBoundingClientRect();
    return { sheet, on: svg as Element, at: { x: r.left + 60, y: r.top + 40 } };
  }
  /** The same sheet as it opens, and under the finger the payoff's figures, with the chart just below them:
   *  where the finger is over the chart by the time anything is told. */
  async function textAtTop() {
    const { sheet } = await openHolding();
    const r = sheet.querySelector(".nx-payoff-kv dt")!.getBoundingClientRect();
    const at = { x: r.left + 4, y: r.top + r.height / 2 }, text = document.elementFromPoint(at.x, at.y)!;
    expect(text.closest(".nxp-sheet-body"), "the finger is not on the text").not.toBeNull();
    expect(document.elementFromPoint(at.x, at.y + 20)?.closest("svg"), "no chart is under the text").toBeTruthy();
    expect(sheet.scrollTop).toBe(0);
    return { sheet, on: text, at };
  }
  const PLACES = { "a chart": chartAtTop, "the text": textAtTop };

  it.each([[1, 0], [2, 1], [18, 16], [24, 0]])(
    "closes by the handle, setting off (%i, %i)", async (dx, dy) => {
      const { sheet } = await openAdd();
      const rest = top(sheet), at = handleOf(sheet);
      const handle = document.elementFromPoint(at.x, at.y)!;
      expect(handle.closest("[data-slot='sheet-handle']")).not.toBeNull();
      const f = await finger(handle, at, path([dx, dy], [dx, sheet.offsetHeight * 0.6], 20));
      expect(top(sheet) - rest, "the sheet did not follow the finger").toBeGreaterThan(sheet.offsetHeight * 0.5);
      await f.lift();
      await waitFor(() => expect(isOpen()).toBe(false));
    });

  it.each([[0, 1], [1, 1], [1, 0]])(
    "stays while a chart is read along, setting off (%i, %i) and drifting down", async (dx, dy) => {
      const { sheet, on: chart, at } = await chartAtTop();
      const rest = top(sheet);
      const f = await finger(chart, at, path([dx, dy], [200, 35]));
      expect(top(sheet), "the sheet moved").toBeCloseTo(rest, 0);
      expect(f.prevented).toBe(false);
      await f.lift();
      expect(isOpen()).toBe(true);
    });

  it.each([["a chart", 1, 0], ["a chart", 0, -1], ["the text", 1, 0], ["the text", 3, 2]] as const)(
    "closes going down from the top on %s, setting off (%i, %i)", async (where, dx, dy) => {
      const { sheet, on, at } = await PLACES[where]();
      const f = await finger(on, at, path([dx, dy], [dx, sheet.offsetHeight * 0.6], 20));
      await f.lift();
      await waitFor(() => expect(isOpen()).toBe(false));
    });

  it.each(["a chart", "the text"] as const)(
    "stays where the browser has already begun to scroll under the finger, on %s", async (where) => {
      const { sheet, on, at } = await PLACES[where]();
      const rest = top(sheet);
      const f = await finger(on, at, path([0, 1], [0, 120]), false);
      expect(top(sheet), "the sheet moved with the scroll").toBeCloseTo(rest, 0);
      await f.lift();
      expect(isOpen()).toBe(true);
    });

  it("leaves the chart to be read after a pull that closed nothing", async () => {
    const { sheet, on, at } = await textAtTop();
    const rest = top(sheet);
    const f = await finger(on, at, path([1, 0], [1, 60]));
    expect(top(sheet) - rest, "the sheet did not follow the finger").toBeGreaterThan(40);
    // slowed to a stop, or so short a pull is a flick
    for (let i = 0; i < 20; i += 1) await frame();
    await f.lift();
    expect(isOpen()).toBe(true);
    expect(top(sheet)).toBeCloseTo(rest, 0);
    expect(document.elementFromPoint(at.x, at.y + 20)?.closest("svg"), "the chart is not touched").toBeTruthy();
  });

  it("leaves the chart to the next finger where the last one's end never came", async () => {
    // as when what the finger went down on is taken off the page before it lifts
    const { on, at } = await textAtTop();
    await finger(on, at, path([1, 0], [1, 60]));
    const next = await finger(on, at, []);
    expect(document.elementFromPoint(at.x, at.y + 80)?.closest("svg"), "the chart is not touched").toBeTruthy();
    await next.lift();
  });

  it.each(["a chart", "the text"] as const)(
    "leaves the phone free to scroll until it is told which way, and after where that is up, on %s", async (where) => {
      const { sheet, on, at } = await PLACES[where]();
      const rest = top(sheet);
      // down a little, and no further: nothing decided, nothing moved, nothing refused
      const still = await finger(on, at, [[0, 1], [1, 2], [1, 4]]);
      expect(top(sheet), "the sheet moved").toBeCloseTo(rest, 1);
      expect(still.prevented, "the scroll was refused before it was told").toBe(false);
      await still.lift();
      const up = await finger(on, at, path([0, 1], [0, -120]));
      expect(up.prevented, "the scroll up was refused").toBe(false);
      expect(top(sheet)).toBeCloseTo(rest, 1);
      await up.lift();
      expect(isOpen()).toBe(true);
    });
});

describe("what is inside a sheet, touched", () => {
  it("Add's boxes take a tap and typing, its select a choice, and none of it moves the sheet", async () => {
    const { sheet } = await openAdd();
    const rest = top(sheet);
    const strike = within(sheet).getByLabelText<HTMLInputElement>("spread 1, leg 1 strike");
    await tap(strike);
    expect(document.activeElement).toBe(strike);
    await userEvent.keyboard("7150");
    expect(strike.value).toBe("7150");
    await tap(within(sheet).getByRole("button", { name: "contract" }));
    await tap(within(sheet).getByRole("button", { name: "add a rule" }));
    const field = within(sheet).getByLabelText<HTMLSelectElement>("added rule 1 what it watches");
    expect(field.value).not.toBe("option_vega");
    await tap(field);
    expect(document.activeElement).toBe(field);
    await userEvent.selectOptions(field, "option_vega");
    expect(field.value).toBe("option_vega");
    expect(isOpen()).toBe(true);
    expect(top(sheet)).toBeCloseTo(rest, 0);
  });

  it.each([["payoff", ".nx-payoff-chart svg"], ["history", ".nx-iv svg"]])(
    "a finger drawn along the %s chart reads it and does not move the sheet, drifting down or not", async (_what, chart) => {
      vi.setSystemTime(new Date("2026-11-15T17:00:00Z")); // a Sunday: the history starts open
      const { sheet } = await openHolding();
      const svg = await waitFor(() => {
        const found = sheet.querySelector<SVGSVGElement>(chart);
        if (!found) throw new Error("not drawn yet");
        return found;
      });
      // the chart in reach with the content at its TOP, where a finger down would close the sheet
      const body = sheet.querySelector<HTMLElement>(".nxp-sheet-body")!;
      body.style.marginTop = `${-(top(svg) - top(body) - 60)}px`;
      await settle();
      expect(sheet.scrollTop).toBe(0);
      const rest = top(sheet), r = svg.getBoundingClientRect();
      await press({ x: r.left + 60, y: r.top + 40 }, { x: r.right - 60, y: r.top + 75 }, 10);
      expect(top(sheet), "the sheet moved").toBeCloseTo(rest, 0);
      expect(sheet.querySelector("[data-crosshair], [data-tip]"), "the chart was not read").not.toBeNull();
      await touch("touchEnd");
      await settle();
      expect(isOpen()).toBe(true);
    });

  it("a finger down a chart scrolls a sheet that is scrolled, and closes one that is not", async () => {
    vi.setSystemTime(new Date("2026-11-15T17:00:00Z"));
    const { sheet } = await openHolding();
    const svg = await waitFor(() => {
      const found = sheet.querySelector<SVGSVGElement>(".nx-payoff-chart svg");
      if (!found) throw new Error("not drawn yet");
      return found;
    });
    svg.scrollIntoView({ block: "center" });
    await settle();
    const was = sheet.scrollTop, rest = top(sheet), r = svg.getBoundingClientRect();
    expect(was, "the sheet is not scrolled").toBeGreaterThan(100);
    const at = { x: r.left + r.width / 2, y: r.top + 20 };
    await drag(at, down(at, 80), 5);
    expect(sheet.scrollTop, "the sheet did not scroll").toBeLessThan(was);
    expect(isOpen()).toBe(true);
    expect(top(sheet)).toBeCloseTo(rest, 0);
    // the chart in reach with the sheet at its top
    sheet.scrollTop = 0;
    const body = sheet.querySelector<HTMLElement>(".nxp-sheet-body")!;
    body.style.marginTop = `${-(top(svg) - top(body) - 60)}px`;
    await settle();
    const again = svg.getBoundingClientRect();
    await drag({ x: at.x, y: again.top + 20 }, { x: at.x, y: again.top + 20 + sheet.offsetHeight * 0.6 });
    await waitFor(() => expect(isOpen()).toBe(false));
  });

  it("a mouse pressed on the content selects its text, and drags nothing", async () => {
    const { sheet } = await openHolding();
    const text = sheet.querySelector<HTMLElement>(".nxp-sheet-body p, .nxp-sheet-body dt, .nxp-sheet-body h4")!;
    const r = text.getBoundingClientRect(), rest = top(sheet);
    const f = window.frameElement?.getBoundingClientRect();
    const mouse = (type: string, x: number, y: number, buttons: number) => cdp().send("Input.dispatchMouseEvent", {
      type: type as "mouseMoved", x: (f?.left ?? 0) + x, y: (f?.top ?? 0) + y, buttons, clickCount: 1,
      button: type === "mouseMoved" && !buttons ? "none" : "left",
    });
    await mouse("mouseMoved", r.left + 2, r.top + 5, 0);
    await mouse("mousePressed", r.left + 2, r.top + 5, 1);
    for (let i = 1; i <= 6; i += 1) await mouse("mouseMoved", r.left + 2 + i * 15, r.top + 5 + i * 20, 1);
    const moved = top(sheet) - rest;
    await mouse("mouseReleased", r.left + 92, r.top + 125, 0);
    await settle();
    expect(moved, "the sheet was dragged").toBeCloseTo(0, 0);
    expect(String(document.getSelection()).length, "no text was selected").toBeGreaterThan(3);
    document.getSelection()?.removeAllRanges();
    expect(isOpen()).toBe(true);
  });

  it("nothing past the screen's side at 320px, while it is dragged or at rest", async () => {
    await page.viewport(320, 568);
    const { sheet } = await openHolding();
    expect(overflowsSideways()).toBe(false);
    const at = { ...handleOf(sheet), x: 160 };
    await press(at, down(at, 100));
    expect(overflowsSideways()).toBe(false);
    expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
    await touch("touchEnd");
    await settle();
  });
});
