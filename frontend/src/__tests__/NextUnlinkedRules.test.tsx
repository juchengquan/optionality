/** What the book says over the rules on held contracts that no holding is linked to (#559): words true
 *  of both reasons, a watch rule kept beside the holding's own (#501) and a contract two holdings share,
 *  on the desk, the phone and the saved view. That they fit a 320px phone is the browser suite's
 *  (`__browser__/NextUnlinkedRules.iphone.test.tsx`).
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { BookProps } from "../Book";
import { DeskBook } from "../desk/DeskBook";
import { PhoneBook } from "../phone/PhoneBook";
import { plainView, toMarkdown } from "../snapshot/plain";
import { MONITORS } from "../testing/ownerBook";
import { KEPT, SHARED, type UnlinkedBook } from "../testing/unlinkedBook";

afterEach(cleanup);

const UNLINKED = "rules on contracts you hold that are linked to no holding: "
  + "kept as watch rules, or on a contract two holdings share";
const NOT_VALUED = "the holdings are not valued, so the rules about them are listed on their own";

const props = (book: UnlinkedBook, valued: boolean): BookProps => ({
  quotes: book.quotes, monitors: MONITORS, holdings: valued ? book.holdings : null, holdingsError: null,
  holdingsAt: null, session: true, privacy: false, entryStyle: "opportunity",
});

/** The list as a drawn book has it: its heading, its words, and the rules under them. */
function drawn() {
  const list = screen.getByTestId("unplaced");
  return {
    heading: list.querySelector("h3")!.textContent,
    words: list.querySelector("p")!.textContent,
    rules: [...list.querySelectorAll<HTMLElement>("[data-ref]")].map((el) => el.dataset.ref),
  };
}

const view = (book: UnlinkedBook, valued: boolean) => plainView({
  ...props(book, valued), needs: [], health: null, polledAt: null, error: null, references: [],
  hidden: new Set(), takenAt: new Date("2026-11-16T15:00:00Z"),
});

describe.each([
  ["a watch rule kept beside the holding's own", KEPT, "1218_P6400"],
  ["a rule on a contract two holdings share", SHARED, "1218_C7300"],
] as const)("%s", (_, book, name) => {
  it.each([["desk", DeskBook], ["phone", PhoneBook]] as const)("is listed on the %s under words true of it", (_where, Book) => {
    render(<Book {...props(book, true)} />);
    expect(drawn()).toEqual({ heading: "Rules on held contracts", words: UNLINKED, rules: [book.rule] });
  });

  it("is listed in the saved view, and the text copied, under the same words", () => {
    const saved = view(book, true);
    const heading = `Rules on held contracts — ${UNLINKED}`;
    const group = saved.sections.flatMap((s) => s.groups).find((g) => g.heading?.startsWith("Rules on held contracts"));
    expect(group?.heading).toBe(heading);
    expect(group?.rows.map((r) => r[0])).toEqual([name]);
    expect(toMarkdown(saved)).toContain(`| ${heading} |`);
  });

  it("is listed under the other words while the holdings are not valued, as before", () => {
    for (const Book of [DeskBook, PhoneBook]) {
      render(<Book {...props(book, false)} />);
      expect(drawn().words).toBe(NOT_VALUED);
      cleanup();
    }
    expect(view(book, false).sections.flatMap((s) => s.groups).map((g) => g.heading))
      .toContain(`Rules on held contracts — ${NOT_VALUED}`);
  });
});
