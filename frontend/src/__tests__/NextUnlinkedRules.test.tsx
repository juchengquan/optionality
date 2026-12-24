/** What the book says over the rules on held contracts that sit under no holding (#559), on the desk,
 *  the phone and the saved view: one line for those linked to none, true of both reasons — a watch rule
 *  kept beside the holding's own (#501) and a contract two holdings share — and another for those last
 *  seen linked to a holding the page is not showing. That the words fit a 320px phone is the browser
 *  suite's (`__browser__/NextUnlinkedRules.iphone.test.tsx`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BookProps } from "../Book";
import { DeskBook } from "../desk/DeskBook";
import { tableRows } from "../desk/columns";
import { Next } from "../Next";
import { PhoneBook } from "../phone/PhoneBook";
import { placeBook } from "../placement";
import { plainView, toMarkdown } from "../snapshot/plain";
import { holdingService } from "../testing/holdingService";
import { MONITORS } from "../testing/ownerBook";
import { BOTH, KEPT, NOT_SHOWN, SHARED, type UnlinkedBook } from "../testing/unlinkedBook";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.cookie = "ui_arrangement=;path=/;max-age=0";
});

const HEADING = "Rules on held contracts";
const UNLINKED = "rules on contracts you hold that are linked to no holding: "
  + "kept as watch rules, or on a contract two holdings share";
const DROPPED = "rules last seen linked to a holding this page is not showing: refresh to update";
const NOT_VALUED = "the holdings are not valued, so the rules about them are listed on their own";

const props = (book: UnlinkedBook, valued: boolean): BookProps => ({
  quotes: book.quotes, monitors: MONITORS, holdings: valued ? book.holdings : null, holdingsError: null,
  holdingsAt: null, session: true, privacy: false, entryStyle: "opportunity",
});

/** The lists as a drawn book has them, under their one heading: each one's words and its rules. */
function drawn() {
  const at = screen.getByTestId("unplaced");
  expect([...at.querySelectorAll("h3")].map((h) => h.textContent)).toEqual([HEADING]);
  const lists = [...at.querySelectorAll(":scope > ul")].map((ul) => ({
    words: ul.previousElementSibling!.textContent,
    rules: [...ul.querySelectorAll<HTMLElement>("[data-ref]")].map((el) => el.dataset.ref),
  }));
  // no words over nothing
  expect(at.querySelectorAll(":scope > p").length).toBe(lists.length);
  return lists;
}

const view = (book: UnlinkedBook, valued: boolean) => plainView({
  ...props(book, valued), needs: [], health: null, polledAt: null, error: null, references: [],
  hidden: new Set(), takenAt: new Date("2026-11-16T15:00:00Z"),
});

/** The lists as the saved view has them: a heading row each, and the names under it. */
const saved = (book: UnlinkedBook, valued: boolean) => view(book, valued).sections.flatMap((s) => s.groups)
  .filter((g) => g.heading?.startsWith(HEADING)).map((g) => ({ heading: g.heading, names: g.rows.map((r) => r[0]) }));

describe.each([
  ["a watch rule kept beside the holding's own", KEPT, [[UNLINKED, "w-kept", "1218_P6400"]]],
  ["a rule on a contract two holdings share", SHARED, [[UNLINKED, "r-shared", "1218_C7300"]]],
  ["a rule linked to a holding the page is not showing", NOT_SHOWN, [[DROPPED, "r-calls", "1218_C7300"]]],
  ["one linked to none beside one whose holding is not shown", BOTH,
    [[UNLINKED, "w-kept", "1218_P6400"], [DROPPED, "r-calls", "1218_C7300"]]],
] as const)("%s", (_, book, lists) => {
  it.each([["desk", DeskBook], ["phone", PhoneBook]] as const)("is listed on the %s under words true of it", (_where, Book) => {
    render(<Book {...props(book, true)} />);
    expect(drawn()).toEqual(lists.map(([words, rule]) => ({ words, rules: [rule] })));
  });

  it("is listed in the saved view, and the text copied, under the same words", () => {
    expect(saved(book, true)).toEqual(lists.map(([words, , name]) => ({ heading: `${HEADING} — ${words}`, names: [name] })));
    const text = toMarkdown(view(book, true));
    for (const [words] of lists) expect(text).toContain(`| ${HEADING} — ${words} |`);
  });

  it("is listed under the one other sentence while the holdings are not valued, as before", () => {
    for (const Book of [DeskBook, PhoneBook]) {
      render(<Book {...props(book, false)} />);
      expect(drawn().map((l) => l.words)).toEqual([NOT_VALUED]);
      cleanup();
    }
    expect(saved(book, false).map((g) => g.heading)).toEqual([`${HEADING} — ${NOT_VALUED}`]);
  });
});

it("j and k walk the lists in the order they are drawn, whatever order the rules arrived in", () => {
  expect(BOTH.quotes.findIndex((q) => q.id === "r-calls")).toBeLessThan(BOTH.quotes.findIndex((q) => q.id === "w-kept"));
  const rows = tableRows(placeBook(BOTH.quotes, BOTH.holdings, []));
  expect(rows.slice(-2).map((r) => r.kind === "rule" && r.entry.id)).toEqual(["w-kept", "r-calls"]);
});

// The holding leaves the page at once, and its rule's link is only as new as the last `/quotes`: while
// that is refused — the market closed and the Provider down, the closes still valuing the rest — the
// rule stays listed, and its holding is neither held nor unread
describe.each(["desk", "phone"] as const)("on the %s, the rule left by a holding", (arrangement) => {
  it.each(["close", "delete"] as const)("%sd here while the prices are refused is said to be of one not shown", async (write) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-15T17:00:00Z") });
    document.cookie = `ui_arrangement=${arrangement};path=/`;
    const s = holdingService();
    vi.stubGlobal("fetch", s.fetch);
    render(<Next />);
    await waitFor(() => expect(document.querySelector('[data-ref="h-calls"]')).not.toBeNull());
    expect(screen.queryByTestId("unplaced")).toBeNull();

    let detail: HTMLElement;
    if (arrangement === "desk") {
      fireEvent.click(document.querySelector<HTMLElement>('.nxd-row[data-ref="h-calls"] .nxd-name')!);
      detail = screen.getByRole("complementary", { name: /^inspector:/ });
    } else {
      fireEvent.click(within(document.querySelector<HTMLElement>('article[data-ref="h-calls"]')!).getAllByRole("button")[0]!);
      detail = await screen.findByRole("dialog");
    }
    s.refuse.set("GET /quotes", { status: 502, detail: "moomoo call failed" });
    fireEvent.click(within(detail).getByRole("button", { name: `${write}…` }));
    const form = within(detail).getByRole(write === "close" ? "form" : "group", { name: new RegExp(`^${write} `) });
    fireEvent.click(within(form).getByRole("button", { name: write === "close" ? "close it" : /^delete/ }));

    const left = [{ words: DROPPED, rules: ["r-calls"] }];
    await waitFor(() => expect(drawn()).toEqual(left));
    // and pressing refresh, which the words ask for, keeps them true while the prices are still refused
    const asked = () => s.sent.filter((x) => x.path === "/quotes").length;
    const before = asked();
    fireEvent.click(screen.getAllByRole("button", { name: /refresh/i })[0]!);
    await waitFor(() => expect(asked()).toBeGreaterThan(before));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(s.writes()).toHaveLength(1);
    expect(drawn()).toEqual(left);
  });
});
