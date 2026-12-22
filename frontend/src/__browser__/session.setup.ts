/** Every browser test starts IN New York's session, at a pinned instant (#371).
 *
 *  Since #371 what the page fetches, and the few words that say when a figure was read, follow the
 *  session: outside it every Reference reading carries a time, the market-closed
 *  line is drawn above the book, and a Level's chip says when it was valued. This suite used to
 *  read the machine's real clock and pick a view by hand, which was enough while that switch
 *  decided; with the session deciding (and since #375 no switch at all), the same test would
 *  measure a different page at 11:00 and at 21:00 New York.
 *  So the clock is pinned here, and a test that measures the page outside the session pins its own
 *  with `vi.setSystemTime`. Only `Date`: the suite's timers stay real. */
import { afterEach, beforeEach, vi } from "vitest";

/** Thursday 12 November 2026, 12:00 New York */
const IN_SESSION = new Date("2026-11-12T17:00:00Z");

// Fake `Date` installed here, so a test file pins ANOTHER instant with `vi.setSystemTime`. A second
// `vi.useFakeTimers({ now })` on top of this one replaces it since vitest 4 (`openPage`'s does, and
// its page is read on its Monday); under vitest 3 it was a silent no-op, and a test's first page was
// read at this instant instead.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: IN_SESSION }); });

// Every test starts with no viewer preferences: no cookie and nothing in storage. A browser tab runs
// several files one after another, and a preference one leaves behind reaches the next — measured on
// 2026-12-17: a test that opened the price map left `ui_price_map=open`, and a later file's payoff
// chart was pushed below the 900px viewport, where its mouse readout never came (#508). Each file
// that sets a cookie still clears its own; this makes the start clean whoever forgot.
beforeEach(() => {
  for (const c of document.cookie.split(";")) {
    const name = c.split("=")[0]!.trim();
    if (name) document.cookie = `${name}=;path=/;max-age=0`;
  }
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });
