/** The References on a phone (ADR 0018), a pill per name under the status line since 2026-12-17 — carried from `References.test.tsx` (#337), which
 *  measured it on the old page's `App` at a phone's width until #301 deleted both. Runs in
 *  the suite's `iphone` instance: Playwright's iPhone profile, touch and a coarse pointer.
 *
 *  A green suite can hide an unusable UI: the figures are index-sized and each carries a label, a
 *  vendor and a percentage, so three of them is more text than a 390px screen has room for on one
 *  line. This is the measurement, not a reading of the CSS — the strip must WRAP, and nothing on
 *  the page may push it sideways.
 *
 *  Measured in session (the suite's pinned clock) and outside it, where every reading also carries
 *  the time it was read (#371) and the strip is longest. The Book tab is pressed, as Live was.
 */
import { cleanup, render } from "@testing-library/react";
import { page } from "@vitest/browser/context";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { overflowsSideways, settle } from "./nextBook";
import { serveReferences, stripLines } from "./nextCarried";

async function show() {
  serveReferences();
  render(<Next />);
  await settle();
  await settle();
}

afterEach(async () => { cleanup(); await page.viewport(390, 664); });

describe("the strip on a phone", () => {
  for (const [name, w, h, outside] of [
    ["iPhone 13", 390, 664, false], ["narrow phone", 320, 568, false],
    ["iPhone 13, outside the session", 390, 664, true], ["narrow phone, outside the session", 320, 568, true],
  ] as const) {
    it(`wraps rather than reaching past the edge — ${name}`, async () => {
      if (outside) vi.setSystemTime(new Date("2026-11-15T17:00:00Z")); // a Sunday
      await page.viewport(w, h);
      await show();
      const { items, lines } = stripLines();
      expect(items).toHaveLength(3);
      if (outside) for (const item of items) expect(item.title).toMatch(/read at 01:00 SGT$/);
      // each one whole, inside the page: a figure clipped at the edge is the shape of bug a green
      // suite hides
      for (const item of items) {
        const box = item.getBoundingClientRect();
        expect(box.right, `${item.textContent} reaches past ${w}px`).toBeLessThanOrEqual(w + 1);
        expect(item.scrollWidth, `${item.textContent} is clipped`).toBeLessThanOrEqual(item.clientWidth + 1);
      }
      // and it used more than one line to do it, which is what wrapping means
      expect(lines, "three References fitted on one line at a phone's width").toBeGreaterThan(1);
    });

    it(`does not push the page sideways — ${name}`, async () => {
      if (outside) vi.setSystemTime(new Date("2026-11-15T17:00:00Z"));
      await page.viewport(w, h);
      await show();
      expect(overflowsSideways()).toBe(false);
    });
  }

  // the owner, 2026-11-17: on the phone each Reference is a line of its own — SPX (yahoo) above
  // SPX (ibkr), never two side by side where a wider phone or a short figure would have let them
  for (const [name, w, h] of [["iPhone 13", 390, 664], ["narrow phone", 320, 568], ["landscape", 844, 390]] as const) {
    it(`gives each Reference a line of its own, starting at the left edge — ${name}`, async () => {
      await page.viewport(w, h);
      await show();
      const { items, lines } = stripLines();
      expect(lines, "two References shared a line").toBe(items.length);
      const lefts = new Set(items.map((i) => Math.round(i.getBoundingClientRect().left)));
      expect(lefts.size, "each line starts where the strip does").toBe(1);
    });
  }

  it("sits under the status line and above the cards (2026-12-17)", async () => {
    await show();
    const strip = document.querySelector(".nx .nx-pills")!.getBoundingClientRect();
    const status = document.querySelector(".nx .nx-status")!.getBoundingClientRect();
    const card = document.querySelector(".nx [data-ref]")!.getBoundingClientRect();
    expect(strip.top).toBeGreaterThanOrEqual(status.bottom);
    expect(strip.bottom).toBeLessThanOrEqual(card.top);
  });
});
