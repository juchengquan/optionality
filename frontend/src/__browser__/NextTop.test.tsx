/** The top of the page at a desk (2026-12-17), measured: the status line under the title, the
 *  References beside its clock, the needs-you line with no filled box, and the price map and the
 *  column picker in the headings' row — no band of their own under it. The behaviour is
 *  `__tests__/NextTop.test.tsx`'s. */
import { cleanup, render, screen } from "@testing-library/react";
import { page } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { inkHeight } from "./ink";
import { overflowsSideways, providerDown, serveBook, settle } from "./nextBook";

async function show(width: number, down = false) {
  await page.viewport(width, 900);
  serveBook();
  if (down) providerDown();
  render(<Next />);
  await settle();
}

afterEach(async () => { cleanup(); await page.viewport(1280, 900); });

const box = (el: Element) => el.getBoundingClientRect();

describe("the top of the desk", () => {
  for (const [width, outside] of [[900, false], [1440, false], [1440, true], [2560, false]] as const) {
    const when = outside ? "outside the session" : "in session";
    it(`at ${width}px ${when}: no band between the column headings and the book`, async () => {
      if (outside) vi.setSystemTime(new Date("2026-11-15T17:00:00Z")); // a Sunday
      await show(width);
      const head = document.querySelector(".nxd-head")!;
      const toggle = screen.getByRole("button", { name: "price map" });
      const picker = document.querySelector<HTMLElement>(".nxd-picker")!;
      // both in the headings' row, inside it top to bottom, at its right side
      expect(head.contains(toggle)).toBe(true);
      expect(box(picker).top).toBeGreaterThanOrEqual(box(head).top - 0.5);
      expect(box(picker).bottom).toBeLessThanOrEqual(box(head).bottom + 0.5);
      expect(box(picker).right).toBeLessThanOrEqual(box(head).right + 0.5);
      // at the end of the column that takes the slack: the rule's, the last, or the name's where the
      // rule has dropped — after that column's label, either way
      const beside = head.querySelector("[data-beside-picker]")!;
      expect(box(picker).left).toBeGreaterThanOrEqual(box(beside).right);
      if (head.querySelector("[data-col='alarm']")) expect(box(head).right - box(picker).right).toBeLessThan(2);
      // and each reachable where it is drawn: nothing sits on top of it
      for (const b of picker.querySelectorAll("button")) {
        const r = box(b);
        expect(b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), b.textContent ?? "picker").toBe(true);
      }
      // no heading under it: each label's words are its own to the last pixel
      for (const label of head.querySelectorAll<HTMLElement>(":scope > [data-col]")) {
        const r = box(label);
        if (r.width < 6) continue;
        expect(label.contains(document.elementFromPoint(r.right - 2, r.top + r.height / 2)), `${label.textContent} covered`).toBe(true);
      }
      // the book starts right under the headings: the first section's heading, no band before it
      const first = document.querySelector(".nxd-part-head, .nxd-note")!;
      expect(box(first).top - box(head).bottom, "a band between the headings and the book").toBeLessThan(24);
      expect(overflowsSideways()).toBe(false);
    });
  }

  it("draws the status line under the title: the dot, the clock, then the screen's age and cadences under them", async () => {
    await show(1440);
    const status = document.querySelector(".nx-head .nx-status")!;
    const dot = status.querySelector(".nx-dot")!;
    const clock = status.querySelector(".nx-status-clock")!;
    const rest = status.querySelector(".nx-status-rest")!;
    expect(box(dot).width).toBeGreaterThan(5);
    expect(box(dot).right).toBeLessThanOrEqual(box(clock).left);
    expect(box(rest).top).toBeGreaterThanOrEqual(box(clock).bottom - 0.5);
    // quieter: smaller than the clock
    expect(parseFloat(getComputedStyle(rest).fontSize)).toBeLessThan(parseFloat(getComputedStyle(clock).fontSize));
    expect(rest.textContent).toMatch(/^screen \d+s ago · page \d+s · service \d+s$/);
  });

  /** Its small capitals are the font's own in the system face, and SYNTHESIZED in Geist, which has
   *  none: the same 0.75rem drew 6.25px of ink where it had drawn 7.75 (measured at 4×, 2026-12-17).
   *  Held against the words as they were drawn before — the system face at 0.75rem, beside them on
   *  the same page — rather than a number of pixels, which is the machine's. The words alone, not
   *  the count beside them. */
  it("draws the needs-you label's words as tall as they were before Geist", async () => {
    await show(1440, true);
    await document.fonts.ready;
    const label = screen.getByRole("status", { name: "needs you" }).querySelector(".nx-needs-label")!;
    const words = document.createElement("span");
    words.textContent = label.firstChild!.textContent;
    label.replaceChild(words, label.firstChild!);
    const before = words.cloneNode(true) as HTMLElement;
    Object.assign(before.style, { fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif', fontSize: "0.75rem" });
    label.append(before);
    const [now, then] = [await inkHeight(words), await inkHeight(before)];
    expect(now, `${now}px of ink, where the system face drew ${then}px`).toBeGreaterThanOrEqual(then - 0.5);
  });

  it("draws needs-you as a line with a thin bar, no filled box, its count in a chip", async () => {
    await show(1440, true);
    const line = screen.getByRole("status", { name: "needs you" });
    const style = getComputedStyle(line);
    expect(style.backgroundColor, "a filled box").toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
    expect(parseFloat(style.borderLeftWidth)).toBeLessThanOrEqual(2);
    expect(parseFloat(style.borderLeftWidth)).toBeGreaterThan(0);
    // one line at this width: the label and every named item share a row
    const parts = [line.querySelector(".nx-needs-label")!, ...line.querySelectorAll(".nx-need")];
    expect(new Set(parts.map((p) => Math.round(box(p).top + box(p).height / 2))).size).toBe(1);
    // each item's state in its kind's colour, apart from its name's
    for (const item of line.querySelectorAll(".nx-need")) {
      const name = item.querySelector(".nx-need-name")!;
      const state = item.querySelector(".nx-need-state")!;
      expect(getComputedStyle(state).color).not.toBe(getComputedStyle(name).color);
      expect(Number(getComputedStyle(name).fontWeight)).toBeGreaterThanOrEqual(600);
    }
  });
});
