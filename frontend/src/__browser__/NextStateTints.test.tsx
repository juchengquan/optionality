/** How the desk draws a row's state, a hover, a selection and the inspector in the light scheme
 *  (2026-12-17, ADR 0023 amended): an alert's wash behind the row's name and chip only, with a bar
 *  in its colour, fading out before the first figure at every width — so every figure, P&L
 *  included, sits on the plain page — and a hovered or selected row, and the inspector, lifted to
 *  the card's white rather than darkened. The dark scheme is drawn as it was. How the figures read
 *  on each of these grounds is `NextOutcomeGrounds.test.tsx`'s. */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { commands, page, userEvent } from "@vitest/browser/context";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { tintedBookService } from "../testing/tintedBook";
import { leftEdge, visiblyChanged } from "./ink";
import { settle } from "./nextBook";
import { computedGround } from "./outcomes";

afterEach(async () => {
  cleanup();
  await commands.colorScheme("light");
  document.cookie = "ui_arrangement=;path=/;max-age=0";
  await page.viewport(1280, 900);
});

async function desk(width: number, scheme: "light" | "dark" = "light") {
  await commands.colorScheme(scheme);
  await page.viewport(width, 900);
  window.fetch = tintedBookService().fetch;
  document.cookie = "ui_arrangement=desk;path=/";
  render(<Next />);
  await settle();
}

const rowOf = (ref: string) => document.querySelector<HTMLElement>(`.nxd-row[data-ref="${ref}"]`)!;
const alertRows = () => [...document.querySelectorAll<HTMLElement>('.nxd-row:not([data-state="calm"])')];
const NONE = /^(rgba\(0, 0, 0, 0\)|transparent)$/;

/** what is wrong with how `row` draws its state, or nothing: the wash and bar on the name cell, the
 *  rest of the row on the page */
function washWrongs(row: HTMLElement): string[] {
  const ref = row.dataset.ref;
  const out: string[] = [];
  const s = getComputedStyle(row);
  if (!NONE.test(s.backgroundColor) || s.backgroundImage !== "none") out.push(`${ref}: the row is filled, ${s.backgroundColor} ${s.backgroundImage}`);
  const cells = [...row.querySelectorAll<HTMLElement>(":scope > [data-col]")];
  const name = cells.find((c) => c.dataset.col === "name")!;
  const n = getComputedStyle(name);
  // its wash: a gradient, faded to nothing at its end
  if (!n.backgroundImage.startsWith("linear-gradient(")) out.push(`${ref}: no wash behind the name, ${n.backgroundImage}`);
  else if (!/(rgba\(0, 0, 0, 0\)|transparent|\/ 0\))\)$/.test(n.backgroundImage)) out.push(`${ref}: the wash does not fade out, ${n.backgroundImage}`);
  // its bar: 4px, in the chip's colour, so the hue is the state's
  const chip = row.querySelector(".nx-chip");
  const bar = n.boxShadow;
  if (!/ 4px 0px 0px 0px inset$/.test(bar)) out.push(`${ref}: no 4px bar, ${bar}`);
  else if (chip && !bar.startsWith(getComputedStyle(chip).backgroundColor)) {
    out.push(`${ref}: the bar ${bar} is not the chip's ${getComputedStyle(chip).backgroundColor}`);
  }
  // and it ends before the first figure: every other cell to its right, and drawn on nothing
  const end = name.getBoundingClientRect().right;
  for (const c of cells.filter((c) => c !== name)) {
    const r = c.getBoundingClientRect();
    if (r.width === 0) continue;
    if (r.left < end - 0.5) out.push(`${ref}: ${c.dataset.col} starts at ${r.left}, inside the wash ending ${end}`);
    const cs = getComputedStyle(c);
    if (!NONE.test(cs.backgroundColor) || cs.backgroundImage !== "none") out.push(`${ref}: ${c.dataset.col} is filled`);
  }
  return out;
}

describe("an alert's wash, behind its name and chip only (light scheme)", () => {
  for (const width of [900, 1280, 1440, 1920]) {
    it(`ends before the first figure at ${width}px, the inspector shut and open`, async () => {
      await desk(width);
      // the pointer off the rows: wherever an earlier test left it, a row under it is hovered and
      // lifts to white, which is hover's look, not the alert's (found when the suite ran on two
      // workers, which leaves the pointer where another file put it)
      await userEvent.hover(document.querySelector(".nxd-head")!);
      const wrongs = alertRows().flatMap(washWrongs);
      expect(alertRows().length).toBe(6);
      // the inspector opened beside the table, which narrows it and drops columns (useDeskFit)
      fireEvent.click(rowOf("h-calm").querySelector(".nxd-name")!);
      await settle();
      await userEvent.hover(document.querySelector(".nxd-head")!);
      expect(document.querySelector(".nxd-inspector")).not.toBeNull();
      wrongs.push(...alertRows().flatMap((r) => washWrongs(r).map((w) => `inspecting: ${w}`)));
      expect(wrongs).toEqual([]);
    });
  }
});

describe("alert rows told apart by glyph and hue (ADR 0023)", () => {
  it("draws each state's chip with a glyph, and its wash and bar in its own colour", async () => {
    await desk(1440);
    const paint: Record<string, string> = {};
    for (const row of alertRows()) {
      const chip = row.querySelector(".nx-chip");
      expect(chip?.querySelector("svg"), `${row.dataset.ref}'s glyph`).not.toBeNull();
      const n = getComputedStyle(row.querySelector('[data-col="name"]')!);
      paint[row.dataset.state!] = `${n.backgroundImage} ${n.boxShadow}`;
    }
    // stop draws as ringing, and target as an entry signal; the four colours apart
    expect(paint.stop).toBe(paint.alarm);
    expect(paint.target).toBe(paint.entry);
    expect(new Set([paint.alarm, paint.entry, paint.manage, paint.fault]).size).toBe(4);
  });
});

describe("a hovered or selected row, and the inspector, lifted to the card (light scheme)", () => {
  it("lifts a hovered row to the card, with a bar", async () => {
    await desk(1440);
    const card = computedGround("var(--card)");
    for (const ref of ["h-calm", "h-stop", "h-alarm"]) {
      await userEvent.hover(rowOf(ref));
      expect(getComputedStyle(rowOf(ref)).backgroundColor, `${ref} hovered`).toBe(card);
    }
    await userEvent.hover(rowOf("h-calm"));
    expect(getComputedStyle(rowOf("h-calm")).boxShadow, "the hover's bar").toMatch(/ 2px 0px 0px 0px inset$/);
  });

  it("lifts the selected row to the card with a heavier bar, and the inspector is the card", async () => {
    await desk(1440);
    fireEvent.click(rowOf("h-calm").querySelector(".nxd-name")!);
    await settle();
    // the pointer elsewhere, so the selection is measured on its own
    await userEvent.hover(document.querySelector(".nxd-head")!);
    const row = getComputedStyle(rowOf("h-calm"));
    expect(row.backgroundColor).toBe(computedGround("var(--card)"));
    expect(row.boxShadow, "the selection's bar").toMatch(/^(oklch|rgb|color)\([^)]*\) 3px 0px 0px 0px inset/);
    expect(getComputedStyle(document.querySelector(".nxd-inspector")!).backgroundColor).toBe(computedGround("var(--card)"));
  });
});

/** Q28 (a), the owner's decision of 2026-12-17: an alert row selected keeps its wash and bar, and
 *  the selection is said by a line in the ink above and below it. */
describe("an alert row selected (light scheme)", () => {
  it("keeps its wash and bar, the selection a line above and below", async () => {
    await desk(1440);
    fireEvent.click(rowOf("h-stop").querySelector(".nxd-name")!);
    await settle();
    await userEvent.hover(document.querySelector(".nxd-head")!);
    expect(rowOf("h-stop").hasAttribute("data-selected")).toBe(true);
    expect(washWrongs(rowOf("h-stop")).filter((w) => !w.includes("the row is filled"))).toEqual([]);
    // the lines in the ink, and none of a calm row's selection bar
    const ink = computedGround("var(--foreground)");
    expect(getComputedStyle(rowOf("h-stop")).boxShadow).toBe(`${ink} 0px 1px 0px 0px inset, ${ink} 0px -1px 0px 0px inset`);
  });
});

/** j and k's cursor is a bar at the row's left (`palette.css`); an alert's bar is drawn over the
 *  row's own left edge, so the cursor must still change what a reader sees there (review of #506). */
describe("the keyboard cursor, seen on an alert row and a calm one", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`changes the row's left edge in the ${scheme} scheme`, async () => {
      await desk(1440, scheme);
      await userEvent.hover(document.querySelector(".nx-head")!);
      const order = [...document.querySelectorAll<HTMLElement>(".nxd-row")].map((r) => r.dataset.ref!);
      const changed: Record<string, boolean> = {};
      for (const ref of ["h-stop", "h-calm"]) {
        const before = await leftEdge(rowOf(ref));
        // j walks from the top; the rows are drawn in the one book's order
        const cursor = () => document.querySelector<HTMLElement>(".nxd-row[data-cursor]")?.dataset.ref;
        while (cursor() !== ref) {
          await userEvent.keyboard(order.indexOf(cursor() ?? "") < order.indexOf(ref) ? "j" : "k");
        }
        // j moves the focus with the cursor; its ring is the button's, not the cursor's mark
        (document.activeElement as HTMLElement | null)?.blur();
        await settle();
        expect(rowOf(ref).hasAttribute("data-cursor"), `${ref} keeps the cursor without the focus`).toBe(true);
        expect(rowOf(ref).hasAttribute("data-selected"), `${ref} only under the cursor`).toBe(false);
        // at least two CSS pixels' worth of the edge, at the screenshot's scale
        changed[ref] = visiblyChanged(await leftEdge(rowOf(ref)), before) >= 2 * devicePixelRatio;
      }
      expect(changed).toEqual({ "h-stop": true, "h-calm": true });
    });
  }
});

describe("the dark scheme, drawn as it was", () => {
  it("tints an alert row whole, with no wash of its own behind the name", async () => {
    await desk(1440, "dark");
    for (const row of alertRows()) {
      expect(getComputedStyle(row).backgroundColor, row.dataset.ref).not.toMatch(NONE);
      expect(getComputedStyle(row.querySelector('[data-col="name"]')!).backgroundImage, row.dataset.ref).toBe("none");
    }
    await userEvent.hover(rowOf("h-calm"));
    expect(getComputedStyle(rowOf("h-calm")).backgroundColor).toBe(computedGround("color-mix(in oklch, var(--foreground) 4%, transparent)"));
    fireEvent.click(rowOf("h-calm").querySelector(".nxd-name")!);
    await settle();
    expect(getComputedStyle(document.querySelector(".nxd-inspector")!).backgroundColor)
      .toBe(computedGround("color-mix(in oklch, var(--foreground) 2%, var(--background))"));
  });
});
