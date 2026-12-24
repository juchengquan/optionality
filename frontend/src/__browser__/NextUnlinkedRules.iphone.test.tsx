/** The words over the rules no holding is linked to (#559), the book's longest line of its kind, under
 *  Playwright's iPhone profile: said whole at 320px and at 390px, wrapped inside the card column,
 *  never pushing the page sideways. */
import { cleanup, render, screen } from "@testing-library/react";
import { page } from "vitest/browser";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import { PhoneBook } from "../phone/PhoneBook";
import { MONITORS } from "../testing/ownerBook";
import { KEPT } from "../testing/unlinkedBook";
import "../next.css";
import { overflowsSideways, settle } from "./nextBook";

afterEach(cleanup);

describe("the words over the rules linked to no holding", () => {
  for (const width of [320, 390]) {
    it(`wrap inside a ${width}px phone, nothing sideways`, async () => {
      onTestFinished(async () => { await page.viewport(390, 664); });
      await page.viewport(width, 664);
      render(<div className="nx"><main className="nx-main">
        <PhoneBook quotes={KEPT.quotes} monitors={MONITORS} holdings={KEPT.holdings} holdingsError={null}
                   holdingsAt={null} session privacy={false} entryStyle="opportunity" />
      </main></div>);
      await settle();
      const words = screen.getByTestId("unplaced").querySelector("p")!;
      expect(words.textContent).toMatch(/^rules on contracts you hold .* two holdings share$/);
      const box = words.getBoundingClientRect();
      // more than one line, each inside the screen
      expect(box.height).toBeGreaterThan(parseFloat(getComputedStyle(words).lineHeight) * 1.5);
      expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(document.documentElement.clientWidth).toBe(width);
      expect(overflowsSideways()).toBe(false);
    });
  }
});
