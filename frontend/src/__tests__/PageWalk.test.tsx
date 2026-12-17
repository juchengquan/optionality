/** The page's guards over the WHOLE page (review of #418; the owner's standards of 2026-11-16 and
 *  2026-11-17; ADR 0023): every place `testing/pageWalk.tsx` opens, on the desk and the phone, in
 *  session, out of it, and out of it with SPX the last close's level — each state walked ONCE, and
 *  every guard applied to every place the walk reads:
 *
 *  - no figure signed with a hyphen-minus (`testing/hyphens.ts`): text and every title and
 *    aria-label alike (`saidBy`). Copy as text is NOT walked: it writes a figure's minus as the
 *    hyphen on purpose (the owner, 2026-11-16, `MARKDOWN_FIGURE_MINUS`), and
 *    `NextPlainView.test.tsx` holds it to that;
 *  - the page's words (`testing/words.ts`, self-tested in `WordsPage.test.tsx`): "rule", never
 *    "Monitor"; a zone on every clock; no ISO date and no date but YYYYMMDD; no raw error;
 *  - each thing said once (`testing/saidOnce.ts`, self-tested in `SaidOnce.test.tsx`): no sentence
 *    drawn twice in one place, and no bar toward a rule's threshold.
 *
 *  These were three files walking the page twelve times through six states, each walk five to seven
 *  seconds. Each guard's findings are kept apart and asserted softly, so one guard failing never
 *  hides another, and each failure names its guard, the state (the test's name) and the place.
 */
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { hyphenSigns, saidBy } from "../testing/hyphens";
import { MONDAY, stale, SUNDAY, walkDesk, walkPhone, type Read } from "../testing/pageWalk";
import { saidTwice } from "../testing/saidOnce";
import { CHECKS, DATE_CHECKS, textsOf, wordsOf } from "../testing/words";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const n of ["ui_arrangement", "ui_price_map", "ui_privacy"]) document.cookie = `${n}=;path=/;max-age=0`;
});

/** What each guard finds in a place, kept with where it was read. */
interface Findings { hyphens: string[]; words: string[]; saidTwice: string[] }

function reading(): { found: Findings; read: Read } {
  const found: Findings = { hyphens: [], words: [], saidTwice: [] };
  const read: Read = (where, root) => {
    found.hyphens.push(...hyphenSigns(saidBy(root)).map((s) => `${where}: ${s}`));
    const text = wordsOf(root, saidBy);
    for (const [name, check] of Object.entries(CHECKS)) found.words.push(...check(text).map((s) => `${where} — ${name}: ${s}`));
    // a date's checks read the whole and each node apart, where text run together hides six digits
    const nodes = textsOf(root);
    for (const [name, check] of Object.entries(DATE_CHECKS)) {
      found.words.push(...[...new Set([...check(text), ...check(nodes)])].map((s) => `${where} — ${name}: ${s}`));
    }
    found.saidTwice.push(...saidTwice(root).map((s) => `${where}: ${s}`));
  };
  return { found, read };
}

describe("the page's guards, everywhere it draws figures and words", () => {
  for (const [when, now, shape] of [["in session", MONDAY, undefined], ["outside the session", SUNDAY, undefined],
    ["outside the session, SPX the last close's level", SUNDAY, stale]] as const) {
    for (const [arrangement, walk] of [["desk", walkDesk], ["phone", walkPhone]] as const) {
      it(`on the ${arrangement}, ${when}`, async () => {
        const { found, read } = reading();
        await walk(read, now, shape);
        expect.soft(found.hyphens, "a figure signed with a hyphen-minus").toEqual([]);
        expect.soft(found.words, "the page's words").toEqual([]);
        expect.soft(found.saidTwice, "said twice, or a bar toward a threshold").toEqual([]);
      }, 60_000);
    }
  }
});
