/** For the browser suites carried over from the old page before the swap (#337, #301). Not a test file, so it
 *  may not import `testing/` (`make check-test-support`). */
import { serveBook } from "./nextBook";

/** Three References in the widest shapes the strip can draw, carried from `References.test.tsx`: a label, a vendor, up to two
 *  freshness marks, a five-digit figure and a signed percentage — more text than a 390px screen has
 *  room for on one line. */

export const REFERENCES = [
  {
    id: "r1", code: "SPX", label: "SPX", source: "ibkr", name: "S&P 500",
    // the longest line the strip can draw: a vendor AND both freshness flags
    delayed: true, last_known: true, delayed_by_minutes: null,
    figure: 7587.3, field: "mid_price", change: 0.003982956650611325, error: null,
    // when the service read it (#371): drawn on every reading outside the session
    fetched_at: "2026-11-16 01:00:15+08:00",
  },
  {
    id: "r2", code: "^NDX", label: "Nasdaq 100", source: "yahoo", name: "NASDAQ-100",
    // and the other long shape: stated minutes rather than a bare tier
    delayed: true, last_known: true, delayed_by_minutes: 15,
    figure: 14962.5, field: "last_price", change: -0.0123, error: null,
    fetched_at: "2026-11-16 01:00:15+08:00",
  },
  {
    id: "r3", code: "US.VIXY", label: null, source: "moomoo", name: "ProShares VIX Short-Term",
    delayed: null, last_known: null, delayed_by_minutes: null,
    figure: 42.18, field: "mid_price", change: 0.0415, error: null,
    fetched_at: "2026-11-16 01:00:15+08:00",
  },
];

/** The layout book (`serveBook`), with `REFERENCES` as what `/references` answers. */
export function serveReferences(): void {
  serveBook();
  const book = window.fetch;
  window.fetch = ((url: string, init?: RequestInit) => (String(url).endsWith("/references")
    ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(REFERENCES) })
    : book(url, init))) as typeof fetch;
}

/** The References' pills (2026-12-17; the strip's items before), and how many lines they took. */
export function stripLines(): { items: HTMLElement[]; lines: number } {
  const items = [...document.querySelectorAll<HTMLElement>(".nx .nx-pills .nx-pill")];
  return { items, lines: new Set(items.map((i) => Math.round(i.getBoundingClientRect().top))).size };
}

