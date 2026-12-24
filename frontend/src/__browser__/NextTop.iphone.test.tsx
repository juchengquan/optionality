/** The top of the page on a phone (2026-12-17), measured at 320px and an iPhone 13's 390px, in
 *  session and out of it: the status line and the References under the header, the needs-you rows,
 *  none past the screen and every one a 44pt target. The behaviour is `__tests__/NextTop.test.tsx`'s. */
import { cleanup, render, screen } from "@testing-library/react";
import { page } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { headerBottom, overflowsSideways, serveBook, settle } from "./nextBook";
import { serveReferences } from "./nextCarried";
import { tooSmall } from "./targets";

afterEach(async () => { cleanup(); await page.viewport(390, 664); });

const box = (el: Element) => el.getBoundingClientRect();

/** Every element of the top drawn past the screen's right edge, or cut inside its own box. */
function pastTheScreen(root: Element, width: number): string[] {
  return [root, ...root.querySelectorAll<HTMLElement>("*")].flatMap((el) => {
    if (el.closest(".sr-only") || el.getClientRects().length === 0) return [];
    const r = box(el);
    return r.right > width + 0.5 ? [`${el.className || el.tagName} "${el.textContent}" ends at ${Math.round(r.right)}`] : [];
  });
}

describe("the top of the phone", () => {
  for (const [width, height, outside] of [[320, 568, false], [390, 664, false], [320, 568, true], [390, 664, true]] as const) {
    const when = outside ? "outside the session" : "in session";
    it(`at ${width}px ${when}: under the header, inside the screen, every target 44pt`, async () => {
      if (outside) vi.setSystemTime(new Date("2026-11-15T17:00:00Z")); // a Sunday
      await page.viewport(width, height);
      serveReferences();
      render(<Next />);
      await settle();
      await settle();
      const status = document.querySelector(".nx-main > .nx-status")!;
      const pills = document.querySelector(".nx-main > .nx-pills")!;
      const needs = screen.getByRole("status", { name: "needs you" });
      // the header is its buttons alone, as it was: the status line is the page's first line
      expect(document.querySelector(".nx-head .nx-status")).toBeNull();
      expect(box(status).top).toBeGreaterThanOrEqual(headerBottom() - 0.5);
      expect(box(pills).top).toBeGreaterThanOrEqual(box(status).bottom - 0.5);
      expect(box(needs).top).toBeGreaterThanOrEqual(box(pills).bottom - 0.5);
      for (const el of [status, pills, needs]) expect(pastTheScreen(el, width)).toEqual([]);
      // one row and the others' count, then every row: each pill, row and the count a finger can hit
      const more = needs.querySelector<HTMLElement>(".nx-needs-rest")!;
      expect(needs.querySelectorAll("li")).toHaveLength(1);
      expect(box(more).right).toBeLessThanOrEqual(width);
      more.click();
      await settle();
      expect(needs.querySelectorAll("li").length).toBeGreaterThan(1);
      expect(pastTheScreen(needs, width)).toEqual([]);
      const rows = [...needs.querySelectorAll<HTMLElement>("li button")];
      expect(rows.length).toBeGreaterThan(0);
      expect(tooSmall([...pills.querySelectorAll<HTMLElement>("button"), more, ...rows])).toEqual([]);
      // a row is its glyph, name, state and the chevron that says it leads somewhere, on one box
      for (const row of rows) {
        const go = row.querySelector(".nx-need-go")!;
        expect(box(go).right).toBeLessThanOrEqual(box(row).right);
        expect(box(go).left).toBeGreaterThan(box(row.querySelector(".nx-need-state")!).right - 0.5);
      }
      expect(overflowsSideways()).toBe(false);
    });
  }

  it("keeps the session's words on the status line outside the session, and none in it", async () => {
    vi.setSystemTime(new Date("2026-11-15T17:00:00Z"));
    await page.viewport(390, 664);
    serveBook();
    render(<Next />);
    await settle();
    expect(document.querySelector(".nx-status .nx-status-session [aria-hidden]")!.textContent).toMatch(/^market closed/);
    expect(document.querySelector(".nx-status .nx-dot")!.getAttribute("data-dot")).toBe("closed");
  });
});

/** Two readings of one name, as the owner's SPX is read: yahoo's last known, and ibkr's. */
const TWO_SPX = [
  { id: "y", code: "^GSPC", label: "SPX", source: "yahoo", name: "S&P 500", figure: 6974.08, field: "mid_price",
    change: -0.0015, error: null, delayed: false, last_known: true, delayed_by_minutes: null, fetched_at: "2026-11-16 01:00:15+08:00" },
  { id: "i", code: "SPX", label: "SPX", source: "ibkr", name: "S&P 500", figure: 6974.08, field: "last_price",
    change: 0.0117, error: null, delayed: true, last_known: true, delayed_by_minutes: 15, fetched_at: "2026-11-16 01:00:15+08:00" },
];

describe("a pill of several readings on the phone (the owner, 2026-12-17)", () => {
  for (const width of [320, 390]) {
    it(`puts each reading on a line of its own, under the first, none starting with a separator, at ${width}px`, async () => {
      await page.viewport(width, 664);
      serveBook();
      const book = window.fetch;
      window.fetch = ((url: string, init?: RequestInit) => (String(url).endsWith("/references")
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(TWO_SPX) })
        : book(url, init))) as typeof fetch;
      render(<Next />);
      await settle();
      const pill = document.querySelector<HTMLElement>(".nx-main > .nx-pills .nx-pill")!;
      const name = pill.querySelector(".nx-pill-name")!;
      const readings = [...pill.querySelectorAll<HTMLElement>(".nx-pill-reading")];
      expect(readings).toHaveLength(2);
      const [first, second] = readings.map(box);
      expect(second!.top, "the second reading shares the first's line").toBeGreaterThanOrEqual(first!.bottom - 0.5);
      expect(Math.abs(second!.left - first!.left), "the second reading not under the first").toBeLessThan(1);
      expect(first!.left).toBeGreaterThan(box(name).right);
      // no separator drawn, so no line starts with one; a reader still hears them apart
      for (const sep of pill.querySelectorAll<HTMLElement>(".nx-pill-sep")) expect(sep.getClientRects()).toHaveLength(0);
      expect(pill.querySelector(".sr-only")!.textContent).toContain("; ");
      expect(readings[0]!.querySelector(".nx-pill-mark")!.textContent).toBe("(last known)");
      expect(pastTheScreen(pill, width)).toEqual([]);
      expect(tooSmall([pill])).toEqual([]);
      expect(overflowsSideways()).toBe(false);
    });
  }
});
