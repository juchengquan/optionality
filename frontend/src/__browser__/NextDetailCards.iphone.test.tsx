/** The phone's detail sheets drawn as cards (Flock parity, the polish slice: docs/flock-parity.md),
 *  MEASURED under Playwright's iPhone profile at its own width and at 320px: what a holding or a rule
 *  is, its payoff, its figures, its schedule, its rules and its history each a card with a line round
 *  it, one after another and none past the sheet's edge — nor anything in one past its line. With
 *  them, two things beside the cards: the book's headings on one left edge, and the boxes of a row
 *  level whatever is written under one of them. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { commands, page } from "vitest/browser";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { HOLDING_GROUPS, RULE_GROUPS } from "../sections";
import { closedBookService } from "../testing/closedBook";
import { serveGreeks } from "../testing/greekLabels";
import { serveRuleEdits } from "../testing/ruleEdits";
import { tintedBookService } from "../testing/tintedBook";
import { firstRow, titleDrawn } from "./addTop";
import { overflowsSideways, settle } from "./nextBook";
import { computedGround } from "./outcomes";
import { sectionsIn } from "./sections";

beforeEach(async () => { await commands.reducedMotion("reduce"); });
afterEach(async () => {
  cleanup();
  await commands.reducedMotion("no-preference");
  await commands.colorScheme("light");
  await page.viewport(390, 664);
  document.documentElement.style.fontSize = "";
});

const cardsOf = (sheet: Element) => [...sheet.querySelectorAll<HTMLElement>(".nx-group")];

/** What a card holds after its first of a kind: a rule after a rule, the pace after the schedule. */
const partsIn = (g: Element) => [...g.querySelectorAll<HTMLElement>(
  '.nxp-rule + .nxp-rule, [data-section="schedule"] + [data-section="pace"]')];

/** The words in `root` drawn on more than one line. */
function brokenWords(root: Element): string[] {
  const out: string[] = [];
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    for (const word of texts.currentNode.textContent!.matchAll(/\S+/g)) {
      const at = document.createRange();
      at.setStart(texts.currentNode, word.index);
      at.setEnd(texts.currentNode, word.index + word[0].length);
      if (new Set([...at.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) out.push(word[0]);
    }
  }
  return out;
}

/** What is wrong with how `sheet` draws its groups as cards, or nothing. */
function cardWrongs(sheet: HTMLElement): string[] {
  const out: string[] = [];
  const card = computedGround("var(--card)");
  const edge = sheet.getBoundingClientRect();
  let before: DOMRect | null = null;
  for (const g of cardsOf(sheet)) {
    const key = g.dataset.group!;
    const s = getComputedStyle(g), r = g.getBoundingClientRect();
    if (r.left < edge.left + 8 || r.right > edge.right - 8) out.push(`${key}: ${r.left}–${r.right}, at the sheet's edge`);
    if (before && Math.abs(r.top - before.bottom - 12) > 0.5) out.push(`${key}: ${r.top - before.bottom}px under the one before`);
    before = r;
    const lines = [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth];
    // what may be done to it is a row of buttons between the cards, not a card
    if (key === "actions") { if (lines.some((w) => w !== "0px")) out.push("actions: a line round it"); continue; }
    if (lines.some((w) => w !== "1px")) out.push(`${key}: lines ${lines.join(" ")}`);
    if (parseFloat(s.borderTopLeftRadius) < 12) out.push(`${key}: corners ${s.borderTopLeftRadius}`);
    if (s.backgroundColor !== card) out.push(`${key}: on ${s.backgroundColor}`);
    // the first thing in it stands off its line by the padding alone, no heading's margin over it
    const inside = [...g.querySelectorAll("*")].filter((el) => el.getClientRects().length > 0);
    const top = Math.min(...inside.map((el) => el.getBoundingClientRect().top));
    if (Math.abs(top - r.top - 1 - parseFloat(s.paddingTop)) > 1) out.push(`${key}: ${top - r.top}px over its first line`);
    // and nothing that ends it adds a margin of its own under it
    for (let el = g.lastElementChild; el && !el.closest("svg, .nxs"); el = el.lastElementChild) {
      const under = getComputedStyle(el).marginBottom;
      if (under !== "0px") out.push(`${key}: ${el.className} ends it with ${under}`);
    }
    for (const el of partsIn(g)) {
      if (getComputedStyle(el).borderTopWidth !== "1px") out.push(`${key}: no line over its next part, ${el.className}`);
    }
    for (const el of inside) {
      const e = el.getBoundingClientRect();
      // 1px boxes are a screen reader's words, not drawn
      if (e.width > 1 && !el.closest("svg, .nxs") && (e.right > r.right + 0.5 || e.left < r.left - 0.5)) {
        out.push(`${key}: ${el.tagName.toLowerCase()}.${el.getAttribute("class")} ${e.left}–${e.right}, past its card`);
      }
    }
  }
  return out;
}

/** Opens every card's sheet on the page in turn, and hands each to `look`. */
async function eachSheet(look: (sheet: HTMLElement, label: string) => void) {
  const opens = [...document.querySelectorAll<HTMLButtonElement>(".nxp-open")].map((b) => b.getAttribute("aria-label")!);
  for (const label of opens) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    await settle();
    look(screen.getByRole("dialog"), label);
    window.history.back();
    await settle();
    await settle();
  }
  return opens.length;
}

describe("a detail sheet's cards", () => {
  for (const [width, scheme] of [[390, "light"], [390, "dark"], [320, "light"]] as const) {
    it(`draws every card's sheet in its groups at ${width}px, ${scheme}`, async () => {
      await commands.colorScheme(scheme);
      await page.viewport(width, 664);
      serveGreeks();
      render(<Next />);
      await settle();
      let holdings = 0;
      const opened = await eachSheet((sheet, label) => {
        const drawn = cardsOf(sheet).map((g) => [...g.querySelectorAll<HTMLElement>("[data-section]")].map((s) => s.dataset.section!));
        const all = sectionsIn(sheet).order;
        const list: readonly (readonly string[])[] = all.includes("actions") ? HOLDING_GROUPS : RULE_GROUPS;
        // each group as listed, less what had nothing to draw
        expect(drawn, label).toEqual(list.map((g) => g.filter((s) => all.includes(s))).filter((g) => g.length > 0));
        expect(cardWrongs(sheet), label).toEqual([]);
        expect(sheet.scrollWidth, label).toBeLessThanOrEqual(sheet.clientWidth);
        expect(overflowsSideways(), label).toBe(false);
        if (list === HOLDING_GROUPS) holdings++;
      });
      expect(opened).toBeGreaterThan(5);
      expect(holdings).toBeGreaterThan(2);
    }, 90_000);
  }

  // the book above has no exit schedule and no holding with two rules
  it.each([
    ["the pace from the schedule", "pace", () => { window.fetch = tintedBookService().fetch; }],
    ["one rule from the next", "rule", () => { serveRuleEdits(); }],
  ] as const)("parts %s by a hairline, inside their card", async (_, part, serve) => {
    serve();
    render(<Next />);
    await settle();
    let parted = 0;
    await eachSheet((sheet, label) => {
      expect(cardWrongs(sheet), label).toEqual([]);
      parted += cardsOf(sheet).flatMap(partsIn).filter((el) => (part === "pace") === (el.dataset.section === "pace")).length;
    });
    expect(parted).toBeGreaterThan(0);
  }, 90_000);

  // the figures are three to a row (the owner, 2026-12-24), and fewer where a word has no room
  for (const [width, size, across] of [[390, "", 3], [320, "", 3], [390, "24px", 2], [320, "24px", 2]] as const) {
    it(`sets the figures ${across} to a row at ${width}px${size && ` with ${size} text`}, no word broken`, async () => {
      document.documentElement.style.fontSize = size;
      await page.viewport(width, 664);
      serveGreeks();
      render(<Next />);
      await settle();
      const rows: number[] = [];
      const broken: string[] = [];
      await eachSheet((sheet, label) => {
        const list = sheet.querySelector<HTMLElement>('[data-section="figures"] dl');
        if (!list) return;
        const tops = [...list.children].map((el) => el.getBoundingClientRect().top);
        rows.push(tops.filter((top) => top === tops[0]).length);
        broken.push(...brokenWords(list).map((w) => `${label}: ${w}`));
      });
      expect(broken).toEqual([]);
      expect(rows.length).toBeGreaterThan(5);
      expect([...new Set(rows)]).toEqual([across]);
    }, 90_000);
  }

  it("draws a closed trade's sheet the same way", async () => {
    window.fetch = closedBookService().fetch;
    render(<Next />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Closed trades" }));
    const journal = screen.getByRole("region", { name: "closed trades" });
    await waitFor(() => expect(journal.querySelectorAll("[data-closed]")).toHaveLength(3));
    fireEvent.click(journal.querySelector("[data-closed] .nxp-open")!);
    await settle();
    const sheet = screen.getByRole("dialog");
    expect(cardsOf(sheet).map((g) => g.dataset.group)).toEqual(["figures", "history", "correction", "actions"]);
    expect(cardWrongs(sheet)).toEqual([]);
  });
});

const left = (el: Element | undefined) => Math.round(el!.getBoundingClientRect().left * 10) / 10;

it("lines the book's headings up on one left edge", async () => {
  window.fetch = closedBookService().fetch;
  render(<Next />);
  await settle();
  const headings = [...document.querySelectorAll(".nxp-book h2:not(.sr-only)")];
  expect(headings.map((h) => h.textContent)).toEqual(["Spreads", "Contracts", "Switched off", "Closed trades"]);
  // the closed trades' is a button, whose chevron stands where the others' words do
  const [spreads, contracts, off, closed] = headings;
  expect([left(contracts), left(off), left(closed!.querySelector("svg")!)]).toEqual([left(spreads), left(spreads), left(spreads)]);
});

// the Add sheet draws no title (the owner, 2026-12-24): its first line is the choice of what to add
it.each([["add", "first choice"], ["settings", "title"]])("keeps the %s sheet, which has no cards, in line with its own %s", async (name, first) => {
  serveGreeks();
  render(<Next />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
  const sheet = screen.getByRole("dialog");
  const words = document.createRange();
  if (first === "title") words.selectNodeContents(within(sheet).getByRole("heading", { level: 2 }));
  else words.selectNode(within(firstRow(sheet)).getAllByRole("button")[0]!);
  expect(titleDrawn(sheet)).toBe(first === "title" ? "Settings" : "");
  const body = sheet.querySelector(".nxp-sheet-body")!;
  expect(body.querySelector(".nx-group")).toBeNull();
  expect(left(body) + parseFloat(getComputedStyle(body).paddingLeft)).toBe(Math.round(words.getBoundingClientRect().left * 10) / 10);
});

it("keeps a close's two boxes level, the longer hint under one of them", async () => {
  serveGreeks();
  render(<Next />);
  await settle();
  fireEvent.click(document.querySelector(".nxp-holding .nxp-open")!);
  await settle();
  const sheet = screen.getByRole("dialog");
  fireEvent.click(within(sheet).getByRole("button", { name: "close…" }));
  await settle();
  const [exit, day] = ["exit, per contract", "closed on"].map((n) => within(sheet).getByLabelText(n).getBoundingClientRect());
  expect(day!.left, "one row").toBeGreaterThan(exit!.right);
  expect(day!.top).toBeCloseTo(exit!.top, 0);
});
