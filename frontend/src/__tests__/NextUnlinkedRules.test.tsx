/** What the book says over the rules on held contracts that sit under no holding (#559), on the desk,
 *  the phone and the saved view: one line for those linked to none, true of both reasons — a watch rule
 *  kept beside the holding's own (#501) and a contract two holdings share — another for those last seen
 *  linked to a holding the page is not showing, and a third for those whose holding's record cannot be
 *  read, which no refresh brings back (#572). That the words fit a 320px phone is the browser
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
import { HOLDINGS, MONITORS, QUOTES } from "../testing/ownerBook";
import {
  ALL_THREE, BOTH, DAMAGED, HALF_DAMAGED, KEPT, NOT_SHOWN, SHARED, type UnlinkedBook,
} from "../testing/unlinkedBook";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "clipboard");
  document.cookie = "ui_arrangement=;path=/;max-age=0";
});

const HEADING = "Rules on held contracts";
const UNLINKED = "rules on contracts last seen held, linked to no holding: "
  + "kept as watch rules, or on a contract two holdings share";
const DROPPED = "rules last seen linked to a holding this page is not showing: refresh to update";
const UNREAD = "rules last seen linked to a holding whose record cannot be read: see the notice above the book";
const NOT_VALUED = "the holdings are not valued, so the rules about them are listed on their own";

/** The owner's book as it is, every rule under its holding. */
const OWNED: UnlinkedBook = { holdings: HOLDINGS, quotes: QUOTES };

const props = (book: UnlinkedBook, valued: boolean): BookProps => ({
  quotes: book.quotes, monitors: MONITORS, holdings: valued ? book.holdings : null, holdingsError: null,
  ...(book.unreadable ? { unreadable: book.unreadable } : {}),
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
  ["a rule linked to a holding whose record cannot be read", DAMAGED, [[UNREAD, "r-calls", "1218_C7300"]]],
  ["one linked to a damaged holding and to one only not shown", HALF_DAMAGED, [[DROPPED, "r-calls", "1218_C7300"]]],
  ["one of each of the three", ALL_THREE,
    [[UNLINKED, "w-kept", "1218_P6400"], [DROPPED, "r-puts", "1218_P6400"], [UNREAD, "r-calls", "1218_C7300"]]],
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
  const walked = (b: UnlinkedBook, n: number) => tableRows(placeBook(b.quotes, b.holdings, [], b.unreadable)).slice(-n)
    .map((r) => r.kind === "rule" && r.entry.id);
  expect(walked(BOTH, 2)).toEqual(["w-kept", "r-calls"]);
  expect(walked(ALL_THREE, 3)).toEqual(["w-kept", "r-puts", "r-calls"]);
});

// what the service lists as unreadable reaches the lists, on the page and in what it saves; and once the
// damaged holding is deleted here nothing is above the book to see, so its rule goes back to the other line
it.each(["desk", "phone"] as const)("on the %s, a rule on a holding served as unreadable is under the damaged line until it is deleted", async (arrangement) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-15T17:00:00Z") });
  document.cookie = `ui_arrangement=${arrangement};path=/`;
  const s = holdingService({
    holdings: HOLDINGS.map((h) => (h.id === "h-calls" ? { ...h, legs: [], unreadable: "legs must be JSON" } : h)),
    quotes: QUOTES,
  });
  vi.stubGlobal("fetch", s.fetch);
  render(<Next />);
  await waitFor(() => expect(drawn()).toEqual([{ words: UNREAD, rules: ["r-calls"] }]));
  const notice = screen.getByRole("status", { name: "holdings that cannot be read" });
  expect(notice.textContent).toContain("1218_C7300");
  expect(notice.compareDocumentPosition(screen.getByTestId("unplaced"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

  const written: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: (t: string) => { written.push(t); return Promise.resolve(); } }, configurable: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "copy as text" }));
  expect(written.map((t) => t.includes(`| ${HEADING} — ${UNREAD} |`))).toEqual([true]);

  s.refuse.set("GET /quotes", { status: 502, detail: "moomoo call failed" });
  fireEvent.click(within(notice).getByRole("button", { name: "delete…" }));
  fireEvent.click(within(notice).getByRole("button", { name: /^delete it/ }));
  await waitFor(() => expect(drawn()).toEqual([{ words: DROPPED, rules: ["r-calls"] }]));
});

// A holding closed or deleted here leaves the page at once, while a rule's link, and whether its
// contract is held, are only as new as the last `/quotes`: while that is refused — the market closed
// and the Provider down, the closes still valuing the rest — the rules stay listed, on contracts that
// may be held no longer, and the words must be true of them too
describe.each(["desk", "phone"] as const)("on the %s, the rules left while the prices are refused", (arrangement) => {
  it.each([
    ["close", "a holding with a rule of its own", OWNED, "h-calls", [], [[DROPPED, "r-calls"]]],
    ["delete", "a holding with a rule of its own", OWNED, "h-calls", [], [[DROPPED, "r-calls"]]],
    ["close", "a holding with a watch rule kept beside its own", KEPT, "h-puts",
      [[UNLINKED, "w-kept"]], [[UNLINKED, "w-kept"], [DROPPED, "r-puts"]]],
    ["close", "one of two holdings that share a contract", SHARED, "h-rolled",
      [[UNLINKED, "r-shared"]], [[UNLINKED, "r-shared"]]],
  ] as const)("by the %s here of %s are under words true of them", async (write, _what, book, id, before, after) => {
    const lists = (of: readonly (readonly [string, string])[]) => of.map(([words, rule]) => ({ words, rules: [rule] }));
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-15T17:00:00Z") });
    document.cookie = `ui_arrangement=${arrangement};path=/`;
    const s = holdingService({ holdings: book.holdings, quotes: book.quotes });
    vi.stubGlobal("fetch", s.fetch);
    render(<Next />);
    await waitFor(() => expect(document.querySelector(`[data-ref="${id}"]`)).not.toBeNull());
    if (before.length === 0) expect(screen.queryByTestId("unplaced")).toBeNull();
    else expect(drawn()).toEqual(lists(before));

    let detail: HTMLElement;
    if (arrangement === "desk") {
      fireEvent.click(document.querySelector<HTMLElement>(`.nxd-row[data-ref="${id}"] .nxd-name`)!);
      detail = screen.getByRole("complementary", { name: /^inspector:/ });
    } else {
      fireEvent.click(within(document.querySelector<HTMLElement>(`article[data-ref="${id}"]`)!).getAllByRole("button")[0]!);
      detail = await screen.findByRole("dialog");
    }
    s.refuse.set("GET /quotes", { status: 502, detail: "moomoo call failed" });
    fireEvent.click(within(detail).getByRole("button", { name: `${write}…` }));
    const form = within(detail).getByRole(write === "close" ? "form" : "group", { name: new RegExp(`^${write} `) });
    fireEvent.click(within(form).getByRole("button", { name: write === "close" ? "close it" : /^delete/ }));

    await waitFor(() => expect(document.querySelector(`[data-ref="${id}"]`)).toBeNull());
    const left = lists(after);
    await waitFor(() => expect(drawn()).toEqual(left));
    // and pressing refresh, which the words ask for, keeps them true while the prices are still refused
    const asked = () => s.sent.filter((x) => x.path === "/quotes").length;
    const asks = asked();
    fireEvent.click(screen.getAllByRole("button", { name: /refresh/i })[0]!);
    await waitFor(() => expect(asked()).toBeGreaterThan(asks));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(s.writes()).toHaveLength(1);
    expect(drawn()).toEqual(left);
  });
});
