/** The References at a desk (ADR 0018), a pill per name on the status line since 2026-12-17 — carried from `References.test.tsx` (#337), which
 *  measured it on the old page's `App` until #301 deleted both. The phone's widths are
 *  `NextReferences.iphone.test.tsx`'s.
 *
 *  Measured in session (the suite's pinned clock) and outside it, where every reading also carries
 *  the time it was read (#371).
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
}

afterEach(async () => { cleanup(); await page.viewport(1280, 900); });

describe("the strip at a desk", () => {
  it("fits on one line, where there is room for it", async () => {
    // beside the clock in the header since 2026-12-17, where the buttons take their share: these
    // three, the widest shapes there are, have that room at 1920px
    await page.viewport(1920, 900);
    await show();
    const { items, lines } = stripLines();
    expect(items).toHaveLength(3);
    expect(lines).toBe(1);
  });

  for (const width of [900, 1280, 2560]) {
    it(`outside the session, says every reading's time and keeps each whole at ${width}px (#371)`, async () => {
      vi.setSystemTime(new Date("2026-11-15T17:00:00Z")); // a Sunday
      await page.viewport(width, 900);
      await show();
      const { items } = stripLines();
      expect(items).toHaveLength(3);
      for (const item of items) {
        // the time is the pill's hover and its name to a reader, the figure what is drawn
        expect(item.title).toMatch(/read at 01:00 SGT$/);
        expect(item.textContent).toMatch(/read at 01:00 SGT$/);
        expect(item.getBoundingClientRect().right, `${item.textContent} past the edge`).toBeLessThanOrEqual(width + 1);
        expect(item.scrollWidth, `${item.textContent} is clipped`).toBeLessThanOrEqual(item.clientWidth + 1);
      }
      expect(overflowsSideways()).toBe(false);
    });
  }

  it("sits on the status line's first row, after the clock, and above the book (2026-12-17)", async () => {
    await page.viewport(1440, 900);
    await show();
    const pills = document.querySelector<HTMLElement>(".nx .nx-pills")!;
    const clock = document.querySelector(".nx .nx-status-clock")!.getBoundingClientRect();
    const rest = document.querySelector(".nx .nx-status-rest")!.getBoundingClientRect();
    const book = document.querySelector(".nx [data-ref]")!.getBoundingClientRect();
    // in the header's status line, beside the clock — left, never right-aligned under the buttons
    expect(pills.closest(".nx-status-main")).toBeTruthy();
    const first = stripLines().items[0]!.getBoundingClientRect();
    expect(first.left).toBeGreaterThan(clock.right);
    expect(first.left - clock.right, "the first pill right after the clock").toBeLessThan(200);
    expect(Math.abs((first.top + first.bottom) / 2 - (clock.top + clock.bottom) / 2)).toBeLessThan(4);
    const last = stripLines().items.at(-1)!.getBoundingClientRect();
    expect(last.bottom).toBeLessThanOrEqual(rest.top + 0.5);
    expect(last.bottom).toBeLessThanOrEqual(book.top);
    expect(overflowsSideways()).toBe(false);
  });
});
