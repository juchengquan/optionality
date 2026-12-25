/** The words over the rules on held contracts that sit under no holding (#559), the book's longest
 *  lines of their kind, under Playwright's iPhone profile: each said whole at 320px and at 390px,
 *  wrapped inside the card column, clear of the cards before it, never pushing the page sideways. */
import { cleanup, render, screen } from "@testing-library/react";
import { page } from "vitest/browser";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import { PhoneBook } from "../phone/PhoneBook";
import { MONITORS } from "../testing/ownerBook";
import { ALL_THREE } from "../testing/unlinkedBook";
import "../next.css";
import { overflowsSideways, settle } from "./nextBook";

afterEach(cleanup);

describe("the words over the rules under no holding", () => {
  for (const width of [320, 390]) {
    it(`wrap inside a ${width}px phone, nothing sideways`, async () => {
      onTestFinished(async () => { await page.viewport(390, 664); });
      await page.viewport(width, 664);
      render(<div className="nx"><main className="nx-main">
        <PhoneBook quotes={ALL_THREE.quotes} monitors={MONITORS} holdings={ALL_THREE.holdings}
                   unreadable={ALL_THREE.unreadable!} holdingsError={null}
                   holdingsAt={null} session privacy={false} entryStyle="opportunity" />
      </main></div>);
      await settle();
      const [unlinked, notShown, unread, ...more] = screen.getByTestId("unplaced").querySelectorAll<HTMLElement>(":scope > p");
      expect(more).toEqual([]);
      expect(unlinked!.textContent).toBe("rules on contracts last seen held, linked to no holding: "
        + "kept as watch rules, or on a contract two holdings share");
      expect(notShown!.textContent).toBe("rules last seen linked to a holding this page is not showing: refresh to update");
      expect(unread!.textContent).toBe("rules last seen linked to a holding whose record cannot be read: "
        + "see the notice above the book");
      for (const words of [unlinked!, notShown!, unread!]) {
        const box = words.getBoundingClientRect();
        // more than one line, each inside the screen
        expect(box.height).toBeGreaterThan(parseFloat(getComputedStyle(words).lineHeight) * 1.5);
        expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
      }
      // each line after the first reads as the words of the cards under it, not of the card above
      for (const words of [notShown!, unread!]) {
        const above = words.previousElementSibling!.getBoundingClientRect().bottom;
        const below = words.nextElementSibling!.querySelector("article")!.getBoundingClientRect().top;
        const box = words.getBoundingClientRect();
        expect(box.top - above).toBeGreaterThan(below - box.bottom + 4);
      }
      expect(document.documentElement.clientWidth).toBe(width);
      expect(overflowsSideways()).toBe(false);
    });
  }
});
