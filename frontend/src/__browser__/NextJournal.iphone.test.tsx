/** The closed trades on the phone (#296), folded at the bottom of the book since #373, MEASURED
 *  under Playwright's iPhone profile: the fold's button a 44pt target, shut and open, the list's
 *  cards each one 44pt target and brought into view on opening, a trade opened on a screen of its own with its charts inside the
 *  screen and no label over another, the correction's boxes 16px so iOS does not zoom and its
 *  targets 44pt, nothing past the screen's edge, and Back closing the trade. Runs in the suite's
 *  `iphone` instance only; the behaviour is `__tests__/NextJournal.test.tsx`.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { page, userEvent } from "@vitest/browser/context";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { closedBookService } from "../testing/closedBook";
import type { HoldingService } from "../testing/holdingService";
import { headerBottom, overflowsSideways, settle } from "./nextBook";
import { hitBox } from "./targets";

afterEach(async () => {
  cleanup();
  // the iPhone 13's screen, for a test that widened it
  await page.viewport(390, 664);
  for (const side of ["width", "height"]) Reflect.deleteProperty(window.screen, side);
});

/** A tablet's screen: touch, and too large to be a phone, so its width decides the arrangement. A
 *  phone's own never leaves the phone's, whatever its width (`usePhoneTouch`). */
function onATablet(): void {
  for (const [side, value] of [["width", 820], ["height", 1180]] as const) {
    Object.defineProperty(window.screen, side, { configurable: true, get: () => value });
  }
}

/** The page in session (session.setup.ts), its fold as loaded: shut. */
async function load(): Promise<{ s: HoldingService; journal: HTMLElement }> {
  const s = closedBookService();
  window.fetch = s.fetch;
  render(<Next />);
  await settle();
  return { s, journal: screen.getByRole("region", { name: "closed trades" }) };
}

/** The fold opened by a tap, and its three trades drawn. */
async function review(): Promise<{ s: HoldingService; journal: HTMLElement }> {
  const { s, journal } = await load();
  await userEvent.click(within(journal).getByRole("button", { name: "Closed trades" }));
  await waitFor(() => expect(journal.querySelectorAll("[data-closed]")).toHaveLength(3));
  await settle();
  return { s, journal };
}

/** The part of `el` the screen shows, below the sticky header (#410): some of it, at least. */
function inView(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom > headerBottom() && r.top < window.innerHeight;
}

/** A sheet slides in, and a box measured mid-animation is not where it will be. */
async function animationsDone(): Promise<void> {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  await new Promise((r) => setTimeout(r, 50));
}

/** Every control a finger has to hit inside `root`, under 44pt. */
function tooSmall(root: Element): string[] {
  return [...root.querySelectorAll<HTMLElement>("button, select, input, a")]
    .filter((el) => el.getClientRects().length > 0)
    .flatMap((el) => {
      const r = hitBox(el);
      return r.width < 44 || r.height < 44
        ? [`${el.tagName.toLowerCase()} "${el.getAttribute("aria-label") ?? el.textContent?.trim()}" ${Math.round(r.width)}×${Math.round(r.height)}`]
        : [];
    });
}

/** Every box under 16px text, which iOS zooms the page to on focus. */
const smallText = (root: Element) => [...root.querySelectorAll("input")]
  .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.getAttribute("aria-label"));

function pastTheEdge(root: Element): string[] {
  const edge = document.documentElement.clientWidth;
  return [...root.querySelectorAll<HTMLElement>("*")]
    .filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().right > edge + 0.5)
    .map((el) => `${el.tagName.toLowerCase()}.${el.className} right=${Math.round(el.getBoundingClientRect().right)}`);
}

async function openTrade(journal: HTMLElement, name: string): Promise<HTMLElement> {
  await userEvent.click(within(journal).getByRole("button", { name: `details of ${name}` }));
  const sheet = await screen.findByRole("dialog", { name });
  await animationsDone();
  await waitFor(() => expect(sheet.querySelectorAll("[data-sample]").length).toBeGreaterThan(0));
  return sheet;
}

describe("the closed trades on the phone", () => {
  it("is shut on loading, the last thing in the book, its button one 44pt target inside the screen", async () => {
    const { journal } = await load();
    expect(document.querySelector(".nx-book")!.lastElementChild).toBe(journal);
    expect(journal.querySelector("[data-closed]")).toBeNull();
    const button = within(journal).getByRole("button", { name: "Closed trades" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(tooSmall(journal)).toEqual([]);
    expect(pastTheEdge(journal)).toEqual([]);
    expect(overflowsSideways()).toBe(false);
  });

  it("does not scroll when it is drawn again already open: a tablet's split view widened to the desk", async () => {
    // a switch of arrangement draws the book afresh, the fold with it, open (#373); only a PRESS may
    // scroll to it (JournalFold's `pressed`). Settings no longer redraws the book since it became a
    // sheet over it (#410), so the width is what remounts it here — a tablet's split view widened,
    // as a window is — with no sheet open whose scroll lock would put the page back anyway
    onATablet();
    await review();
    window.scrollTo(0, 0);
    await settle();
    await page.viewport(1000, 664);
    await waitFor(() => expect(document.querySelector(".nx")!.getAttribute("data-arrangement")).toBe("desk"));
    const journal = await screen.findByRole("region", { name: "closed trades" });
    expect(journal.closest(".nxd"), "drawn again, by the desk's book").not.toBeNull();
    expect(within(journal).getByRole("button", { name: "Closed trades" }).getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(journal.querySelectorAll("[data-closed]").length).toBeGreaterThan(0));
    await settle();
    expect(window.scrollY, "scrolled to the fold it only drew again").toBe(0);
    // and the test was worth something: the fold is below the screen, so a scroll to it would show
    expect(journal.getBoundingClientRect().top).toBeGreaterThan(window.innerHeight);
  });

  it("opens on a tap into view: its first trade on the screen, below the sticky header", async () => {
    const { journal } = await review();
    expect(inView(journal.querySelector("[data-closed]")!)).toBe(true);
    // brought up to the top of the screen, under its margin, or as far as the page scrolls
    const root = document.documentElement;
    const top = journal.getBoundingClientRect().top;
    // its own margin, below the header the page keeps clear (#410: html's scroll-padding-top)
    const margin = parseFloat(getComputedStyle(journal).scrollMarginTop)
      + parseFloat(getComputedStyle(root).scrollPaddingTop);
    const atEnd = window.scrollY + window.innerHeight >= root.scrollHeight - 1;
    expect(Math.abs(top - margin) < 2 || atEnd, `top ${top}, scrolled ${window.scrollY} of ${root.scrollHeight}`).toBe(true);
    expect(window.scrollY).toBeGreaterThan(0);
    expect(within(journal).getByRole("button", { name: "Closed trades" }).getAttribute("aria-expanded")).toBe("true");
    expect(overflowsSideways()).toBe(false);
  });

  it("lists each trade as one 44pt card, inside the screen", async () => {
    const { journal } = await review();
    expect(tooSmall(journal)).toEqual([]);
    expect(pastTheEdge(journal)).toEqual([]);
    // the whole card is the target: its button covers it, inside the card's 1px border
    for (const card of journal.querySelectorAll<HTMLElement>("[data-closed]")) {
      const b = card.querySelector("button")!.getBoundingClientRect();
      expect(Math.round(b.width)).toBe(card.clientWidth);
      expect(Math.round(b.height)).toBe(card.clientHeight);
    }
    expect(overflowsSideways()).toBe(false);
  });

  it("opens one trade on a screen of its own, its charts inside the screen and no label over another", async () => {
    const { journal } = await review();
    const sheet = await openTrade(journal, "1120_P6000");
    const charts = [...sheet.querySelectorAll<SVGSVGElement>(".nx-hist svg")];
    // the burndown and the IV
    expect(charts).toHaveLength(2);
    for (const svg of charts) {
      const r = svg.getBoundingClientRect();
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
      const labels = [...svg.querySelectorAll("text")].filter((t) => t.textContent);
      for (const t of labels) {
        const q = t.getBoundingClientRect();
        expect(q.left >= r.left - 0.5 && q.right <= r.right + 0.5, t.textContent ?? "").toBe(true);
        for (const u of labels) {
          if (u === t) continue;
          const p = u.getBoundingClientRect();
          const over = q.left < p.right - 1 && p.left < q.right - 1 && q.top < p.bottom - 1 && p.top < q.bottom - 1;
          expect(over, `${t.textContent} / ${u.textContent}`).toBe(false);
        }
      }
    }
    // the close is marked, and the last day drawn is on it
    const mark = charts[0]!.querySelector("[data-close] line")!.getBoundingClientRect();
    const last = [...charts[0]!.querySelectorAll("[data-sample] circle")].at(-1)!.getBoundingClientRect();
    expect(Math.abs((last.left + last.right) / 2 - mark.left)).toBeLessThan(1.5);
    expect(tooSmall(sheet)).toEqual([]);
    expect(smallText(sheet)).toEqual([]);
    expect(pastTheEdge(sheet)).toEqual([]);
    expect(overflowsSideways()).toBe(false);
  });

  it("corrects a close from the trade's screen, and the list says what it now made", async () => {
    const { s, journal } = await review();
    const sheet = await openTrade(journal, "1120_P6000");
    const fix = within(sheet).getByRole("form", { name: "correct the close of 1120_P6000" });
    await userEvent.fill(within(fix).getByLabelText("exit, per contract"), "0.7");
    await userEvent.click(within(fix).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(s.writes().map((w) => [`${w.method} ${w.path}`, w.body]))
      .toEqual([["PATCH /positions/c-old", { exit: 0.7 }]]));
    await waitFor(() => expect(sheet.querySelector('[data-fig="made"]')?.textContent).toBe("3.9 pts"));
    await waitFor(() => expect(journal.querySelector('[data-closed="c-old"] [data-fig="made"]')?.textContent).toBe("3.9 pts"));
  });

  it("asks before deleting a trade, in 44pt targets, and closes its screen once it is gone", async () => {
    const { s, journal } = await review();
    const sheet = await openTrade(journal, "1120_P6000");
    await userEvent.click(within(sheet).getByRole("button", { name: "delete…" }));
    const ask = within(sheet).getByRole("group", { name: "delete 1120_P6000?" });
    expect(tooSmall(ask)).toEqual([]);
    expect(pastTheEdge(sheet)).toEqual([]);
    expect(document.activeElement).toBe(within(ask).getByRole("button", { name: "keep it" }));
    await userEvent.click(within(ask).getByRole("button", { name: "delete it" }));
    await waitFor(() => expect(s.writes().map((w) => `${w.method} ${w.path}`)).toEqual(["DELETE /positions/c-old"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(journal.querySelector('[data-closed="c-old"]')).toBeNull());
    expect(overflowsSideways()).toBe(false);
  });

  it("opens a trade on its title, never on a box: no keyboard comes up, and the poll is not held", async () => {
    const { journal } = await review();
    await userEvent.click(within(journal).getByRole("button", { name: "details of 1120_P6000" }));
    const sheet = await screen.findByRole("dialog", { name: "1120_P6000" });
    await animationsDone();
    await waitFor(() => expect(sheet.querySelectorAll("[data-sample]").length).toBeGreaterThan(0));
    expect(document.activeElement).toBe(within(sheet).getByRole("heading", { name: "1120_P6000" }));
    expect(document.activeElement?.closest('[data-poll="hold"]')).toBeNull();
  });

  it("closes the trade with Back, and leaves the fold open on its trades", async () => {
    const { journal } = await review();
    await openTrade(journal, "1120_P6000");
    history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(journal.querySelectorAll("[data-closed]")).toHaveLength(3);
  });
});
