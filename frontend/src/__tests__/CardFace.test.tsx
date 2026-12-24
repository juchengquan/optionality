/** One card, in the book and opened, held or not (the owner, 2026-12-24): the opened detail starts with
 *  the title, the chips and the main line its card in the book draws, on the phone's sheet and the
 *  desk's inspector alike, from `CardFace.tsx`. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Entry, Holding } from "../shared/api";
import type { BookProps } from "../Book";
import { DeskBook } from "../desk/DeskBook";
import { PhoneBook } from "../phone/PhoneBook";
import { heldOrNot } from "../testing/held";
import { legMarks } from "../testing/legs";
import { HOLDINGS, MONITORS, QUOTES } from "../testing/ownerBook";

afterEach(cleanup);

const SCHEDULE = {
  on_pace: 1.5, pace_gap: 0.3, target: 1, stop: 4, target_dte: 10, manage_by_dte: 21,
  reached: "target", manage_by_due: false, dte_at_open: 45,
};
const AUTO_H = { ...HOLDINGS[0]!, id: "h-auto", name: "20261218_P6400_P6350", schedule: SCHEDULE } as Holding;
const AUTO_W = { ...QUOTES[0]!, id: "w-auto", code: "20261204_P6900_P6850", strike_date: "2026-12-04", triggered: true } as Entry;

/** the watched condor the Add form named: a side on every leg (the owner, 2026-12-24) */
const AUTO_IC = { ...QUOTES.find((q) => q.id === "r-ic")!, id: "w-auto-ic", code: "20261231_+P6250_-P6300_-C7400_+C7450",
  held: false, scope: null, positions: [] } as Entry;

const props = (over: Partial<BookProps> = {}): BookProps => ({
  quotes: [...QUOTES, AUTO_W, AUTO_IC], monitors: MONITORS, holdings: [...HOLDINGS, AUTO_H], holdingsError: null,
  holdingsAt: null, session: true, privacy: false, entryStyle: "opportunity",
  writes: { edited: () => {}, closed: () => {}, deleted: () => {} }, ...over,
});

const byRef = (selector: string, ref: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.dataset.ref === ref)!;

/** What a card, a sheet or an inspector opens with: its title, its chips and its main line. */
function face(root: Element) {
  const head = root.querySelector(".nxp-head")!;
  const hero = root.querySelector(".nxp-hero, .nxd-hero")!;
  const name = head.querySelector(".nxp-name")!;
  return {
    title: name.classList.contains("nxp-title-legs") ? legMarks(name) : name.textContent!.replace(/ held$/, ""),
    held: head.querySelector(".nx-held") !== null,
    chips: [...head.querySelectorAll(".nx-chip")].map((c) => c.textContent),
    legs: legMarks(head.querySelector(".nxp-legs") ?? document.createElement("i")),
    hero: hero.textContent,
  };
}

async function onPhone(ref: string, over: Partial<BookProps> = {}) {
  render(<div className="nx"><PhoneBook {...props(over)} /></div>);
  const card = byRef("article[data-ref]", ref);
  const outside = face(card);
  fireEvent.click(card.querySelector(".nxp-open")!);
  const sheet = await screen.findByRole("dialog");
  return { outside, sheet, inside: face(sheet) };
}

function onDesk(ref: string, name: string, over: Partial<BookProps> = {}): HTMLElement {
  render(<DeskBook {...props(over)} />);
  fireEvent.click(within(byRef(".nxd-row[data-ref]", ref)).getByRole("button", { name: heldOrNot(name) }));
  return screen.getByRole("complementary", { name: `inspector: ${name}` });
}

async function shut() {
  act(() => { window.history.back(); });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  cleanup();
}

describe("one card, in the book and opened (2026-12-24)", () => {
  it.each([
    ["a held spread named by its legs", "h-auto", "20261218_P6400_P6350"],
    ["a held spread with a chosen name", "h-calls", "1218_C7300"],
    ["a held condor", "h-ic", "1231_IC"],
    ["a watched spread named by its legs", "w-auto", "20261204_P6900_P6850"],
    ["a watched condor named by its legs", "w-auto-ic", "20261231_+P6250_-P6300_-C7400_+C7450"],
    ["a watched spread with a chosen name", "w-dec31", "1231_C7600"],
    ["a single contract", "w-lone", null],
  ])("opens %s with the card it was opened from, on the phone and the desk", async (_, ref, known) => {
    const { outside, inside, sheet } = await onPhone(ref);
    expect(inside).toEqual(outside);
    const name = known ?? within(sheet).getAllByRole("heading")[0]!.textContent!;
    // the title names the dialog in full, whatever it draws
    expect(screen.getByRole("dialog", { name })).toBe(sheet);
    await shut();
    expect(face(onDesk(ref, name))).toEqual(outside);
  });

  it("draws an unnamed spread's legs as its title inside too, its chips beside them", async () => {
    const { inside } = await onPhone("h-auto");
    expect(inside.title).toEqual(["−P6400 short PUT", "+P6350 long PUT"]);
    expect(inside.held).toBe(true);
    expect(inside.chips).toEqual(["at target"]);
  });

  it("draws a condor's legs as its title where the Add form named it, shorts first, its expiry on the line below inside (2026-12-24)", async () => {
    const { outside, sheet } = await onPhone("w-auto-ic");
    expect(outside.title).toEqual(["−C7400 short CALL", "−P6300 short PUT", "+C7450 long CALL", "+P6250 long PUT"]);
    expect(outside.legs).toEqual([]);
    expect(sheet.textContent).toContain("20261231 · 38 DTE");
    await shut();
    expect(onDesk("w-auto-ic", AUTO_IC.code).textContent).toContain("20261231 · 38 DTE");
  });

  it("does not list the legs again in words", async () => {
    const { sheet } = await onPhone("h-calls");
    expect(within(sheet).queryByRole("list", { name: "legs" })).toBeNull();
    expect(sheet.textContent).not.toContain("short CALL 7300");
    await shut();
    expect(onDesk("h-calls", "1218_C7300").textContent).not.toContain("short CALL 7300");
  });

  it("gives a watched card the held card's main line: its value large, its Δ at the right", async () => {
    const { sheet } = await onPhone("w-dec18");
    for (const root of [byRef("article[data-ref]", "w-dec18"), sheet]) {
      const hero = root.querySelector(".nxp-hero")!;
      expect(hero.querySelector("[data-value] dt")!.textContent).toBe("value");
      expect(hero.querySelector("[data-value] dd .nxp-figure")!.textContent).toBe("−2.40");
      expect(hero.querySelector("[data-delta] dt")!.textContent).toBe("Δ");
    }
  });

  it("draws only the price large out of the session, when it was from beside it", async () => {
    const at = "2026-11-14 05:14:59+08:00";
    const quotes = QUOTES.map((q) => (q.id === "w-dec18" ? { ...q, last_price: { value: -4.12, at } } : q)) as Entry[];
    render(<div className="nx"><PhoneBook {...props({ quotes, session: false })} /></div>);
    const dd = byRef("article[data-ref]", "w-dec18").querySelector("[data-value] dd")!;
    expect(dd.querySelector(".nxp-figure")!.textContent).toBe("−4.12");
    expect(dd.querySelector(".nxp-figure-when")!.textContent).toMatch(/^ \(.*16:14 ET\)$/);
  });

  it("keeps in the detail what only it says: when a Level was valued, 'watch only' and the labelled share", async () => {
    const { sheet, inside } = await onPhone("h-auto", { session: false });
    expect(inside.chips).toEqual(["at target"]);
    expect(sheet.querySelector("[data-section='level'] [data-level-when]")!.textContent).toMatch(/^as (last )?valued/);
    const share = [...sheet.querySelectorAll("[data-section='figures'] dt")].find((d) => d.textContent === "captured")!;
    expect(share.nextElementSibling!.textContent).toMatch(/^\d+%$/);
    await shut();
    const watched = await onPhone("w-dec18");
    expect(watched.sheet.querySelector("[data-section='level']")!.textContent).toContain("watch only");
  });
});
