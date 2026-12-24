/** Adding a spread on the phone (#293), MEASURED under Playwright's iPhone profile: the Add tab
 *  opens the form as a bottom sheet, the condor the audit timed is entered as two spreads with its
 *  four Monitors and its actions COUNTED, nothing in the sheet is pushed past the screen's edge,
 *  every target is 44pt with 16px text, a refusal is said in the sheet where it can be read, and
 *  Back closes it. Runs in the suite's `iphone` instance only; the desk is `NextAdd.test.tsx`.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { firstRow, titleDrawn, topFaults } from "./addTop";
import { asIos, dateBoxes, dateFaults, EXPIRY, labelOf, NOW, placesOf } from "./dateRows";
import { overflowsSideways, serveAdding, settle } from "./nextBook";
import { hitBox } from "./targets";
import { directionButton } from "../testing/direction";
import { kindsDrawn, openNotes, saveInSight } from "../testing/addShape";
import { flipMovesNothing } from "../testing/flips";

afterEach(cleanup);

const ADDED = {
  positions: [{ id: "p1", name: "a" }, { id: "p2", name: "b" }],
  monitors: ["m1", "m2", "m3", "m4"].map((id) => ({ id, code: id, field: "mid_price" })),
};

/** A dialog slides in, and a box measured mid-animation is not where it will be. */
async function animationsDone(): Promise<void> {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  await new Promise((r) => setTimeout(r, 50));
}

/** What it took, as the audit counted it: every tap on a button, every field typed into. */
function counter() {
  const n = { taps: 0, typed: 0 };
  return {
    n,
    tap: async (el: Element) => { n.taps += 1; await userEvent.click(el); },
    type: async (label: string, text: string) => { n.typed += 1; await userEvent.fill(screen.getByLabelText(label), text); },
  };
}

async function openPhone(spreads = { status: 201, body: ADDED as object }) {
  const sent = serveAdding(spreads);
  render(<Next />);
  await settle();
  return sent;
}

const addTab = () => screen.getByRole("button", { name: "add" });

async function openSheet() {
  await userEvent.click(addTab());
  const sheet = await screen.findByRole("dialog", { name: "Add a spread or contract" });
  await animationsDone();
  return sheet;
}

/** Every control a finger has to hit inside `root`, under 44pt. */
function tooSmall(root: Element): string[] {
  return [...root.querySelectorAll<HTMLElement>("button, select, input, a")]
    .filter((el) => el.getClientRects().length > 0)
    .flatMap((el) => {
      const r = hitBox(el);
      return r.width < 44 || r.height < 44
        ? [`${el.tagName.toLowerCase()} "${el.getAttribute("aria-label") ?? el.textContent?.trim()}" ${Math.round(r.width)}×${Math.round(r.height)}`]
        : [];
    });
}

/** Anything in the sheet reaching past the screen's right edge. */
function pastTheEdge(root: Element): string[] {
  const edge = document.documentElement.clientWidth;
  return [...root.querySelectorAll<HTMLElement>("*")]
    .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
    .map((el) => `${el.tagName.toLowerCase()}.${el.className} right=${Math.round(el.getBoundingClientRect().right)}`);
}

describe("the dates, as iOS sizes them", () => {
  afterEach(async () => {
    vi.useRealTimers();
    document.documentElement.style.fontSize = "";
    await page.viewport(390, 664);
  });

  for (const what of ["put spread", "contract"]) {
    for (const [width, size] of [[390, ""], [320, ""], [390, "24px"], [320, "24px"]] as const) {
      it(`gives each date a line, its box and then its label, and moves nothing when one is chosen: ${what}, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: NOW });
        await page.viewport(width, 664);
        document.documentElement.style.fontSize = size;
        await openPhone();
        const sheet = await openSheet();
        await userEvent.click(within(sheet).getByRole("button", { name: what }));
        for (const [choice, names] of [["Watch it", ["expiry"]], ["I hold it", ["expiry", "opened"]]] as const) {
          await userEvent.click(within(sheet).getByRole("button", { name: choice }));
          await userEvent.fill(within(sheet).getByLabelText("expiry"), "");
          const boxes = dateBoxes(sheet);
          expect(boxes.map((b) => b.getAttribute("aria-label"))).toEqual(names);
          asIos(boxes);
          expect(boxes.map((b) => labelOf(b).textContent)).toEqual(names);
          // a label may go under its box only where the text is 24px
          expect(dateFaults(sheet, size !== "")).toEqual([]);
          const before = placesOf(sheet);
          await userEvent.fill(within(sheet).getByLabelText("expiry"), EXPIRY);
          expect(labelOf(boxes[0]!).textContent).toBe("expiry · 38 DTE");
          expect(dateFaults(sheet, size !== "")).toEqual([]);
          expect(placesOf(sheet)).toEqual(before);
          // the dates' card alone: at 320px and a 24px text size a leg's strike box is past the edge
          const card = boxes[0]!.closest(".nx-add-card")!;
          expect(tooSmall(card)).toEqual([]);
          expect(pastTheEdge(card)).toEqual([]);
          expect(overflowsSideways()).toBe(false);
        }
      });
    }
  }
});

describe("the foot of the sheet", () => {
  afterEach(async () => {
    document.documentElement.style.fontSize = "";
    await page.viewport(390, 664);
  });

  for (const [width, size] of [[390, ""], [320, ""], [390, "24px"], [320, "24px"]] as const) {
    it(`keeps the longest save button in the sheet and in sight, no box under it, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
      await page.viewport(width, 664);
      document.documentElement.style.fontSize = size;
      await openPhone();
      const sheet = await openSheet();
      await userEvent.click(within(sheet).getByRole("button", { name: "condor" }));
      await userEvent.click(within(sheet).getByRole("button", { name: "I hold it" }));
      await userEvent.click(within(sheet).getByRole("button", { name: "add another spread" }));
      const save = within(sheet).getByRole("button", { name: "Record 2 holdings + 6 rules" });
      expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
      const foot = save.closest(".nx-add-actions")!;
      expect(pastTheEdge(foot)).toEqual([]);
      expect(tooSmall(foot)).toEqual([]);
      // its words are inside it, whole, on as many lines as they need
      const words = document.createRange();
      words.selectNodeContents(save);
      const w = words.getBoundingClientRect(), b = save.getBoundingClientRect();
      expect(w.left >= b.left && w.right <= b.right && w.top >= b.top && w.bottom <= b.bottom, "words in the button").toBe(true);
      expect(b.bottom).toBeLessThanOrEqual(window.innerHeight);
      for (const box of sheet.querySelectorAll<HTMLElement>(".nx-add input")) {
        box.focus();
        expect(box.getBoundingClientRect().bottom, box.getAttribute("aria-label")!).toBeLessThanOrEqual(foot.getBoundingClientRect().top + 0.5);
      }
    });
  }
});

describe("the top of the sheet (2026-12-24)", () => {
  afterEach(async () => {
    document.documentElement.style.fontSize = "";
    await page.viewport(390, 664);
  });

  for (const what of ["put spread", "contract"]) {
    for (const [width, size] of [[390, ""], [320, ""], [390, "24px"], [320, "24px"]] as const) {
      it(`draws no title, and its first row level with the close button and clear of it: ${what}, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
        await page.viewport(width, 664);
        document.documentElement.style.fontSize = size;
        await openPhone();
        const sheet = await openSheet();
        await userEvent.click(within(sheet).getByRole("button", { name: what }));
        expect(titleDrawn(sheet)).toBe("");
        expect(topFaults(sheet, 44)).toEqual([]);
        // the close button's 44pt and the row's own, under the grab handle, which is still there
        expect(sheet.querySelector('[data-slot="sheet-handle"]')!.getBoundingClientRect().height).toBeGreaterThanOrEqual(12);
        const grip = sheet.querySelector('[data-slot="sheet-grip"]')!.getBoundingClientRect();
        expect(firstRow(sheet).getBoundingClientRect().top - grip.bottom, "the grip touches the row").toBeGreaterThanOrEqual(3);
        const close = hitBox(within(sheet).getByRole("button", { name: "close sheet" }));
        expect(Math.min(close.width, close.height)).toBeGreaterThanOrEqual(44);
        expect(tooSmall(firstRow(sheet))).toEqual([]);
        expect(tooSmall(within(sheet).getByRole("group", { name: "add as" }))).toEqual([]);
      });
    }
  }

  it("shares its line with the grab handle: a button's taps are its own, the strip over it the handle's, scrolled or not", async () => {
    await openPhone();
    const sheet = await openSheet();
    const handle = sheet.querySelector('[data-slot="sheet-handle"]')!;
    const at = (x: number, y: number) => { const r = sheet.getBoundingClientRect(); return document.elementFromPoint(x, r.top + y)!; };
    const middle = document.documentElement.clientWidth / 2;
    // condor and contract are inside the 128px the handle reaches across, on either side of its middle
    for (const name of ["condor", "contract"]) {
      const b = within(sheet).getByRole("button", { name }), r = b.getBoundingClientRect();
      const x = Math.min(Math.max(r.left + r.width / 2, middle - 60), middle + 60);
      expect(x > r.left && x < r.right, `${name} is under the handle`).toBe(true);
      for (const y of [27, 32, 38, 52]) expect(b.contains(at(x, y)), `${name}, ${y}px down`).toBe(true);
      // drawn under the handle once it scrolls, since only its area is raised
      expect(getComputedStyle(b).zIndex).toBe("auto");
    }
    const strip = () => [-60, -30, 0, 30, 60].flatMap((x) => [2, 6, 10, 20].map((y) => handle.contains(at(middle + x, y))));
    expect(strip()).toEqual(Array(20).fill(true));
    sheet.scrollTop = 200;
    await settle();
    expect(strip()).toEqual(Array(20).fill(true));
  });

  it("offers the four shapes on one line at 390px, a word each, their names in full (2026-12-24)", async () => {
    await openPhone();
    const sheet = await openSheet();
    const buttons = within(firstRow(sheet)).getAllByRole("button");
    expect(buttons.map((b) => b.innerText)).toEqual(["put", "call", "condor", "contract"]);
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["put spread", "call spread", "condor", "contract"]);
    expect(new Set(buttons.map((b) => b.getBoundingClientRect().top)).size).toBe(1);
  });

  for (const [width, size] of [[390, ""], [320, ""], [390, "24px"], [320, "24px"]] as const) {
    it(`gives every shape its 44pt, on a wrapped line and in an added spread's card too, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
      await page.viewport(width, 664);
      document.documentElement.style.fontSize = size;
      await openPhone();
      const sheet = await openSheet();
      const more = within(sheet).getByRole("button", { name: "add another spread" });
      await userEvent.click(more);
      const own = within(sheet).getByRole("group", { name: "spread 2's shape" });
      for (const row of [firstRow(sheet), own]) {
        row.scrollIntoView({ block: "center" });
        expect(tooSmall(row)).toEqual([]);
        expect(pastTheEdge(row)).toEqual([]);
        // the row wraps between its buttons, never inside a word: "pu / t"
        expect([...row.querySelectorAll("button")].filter((b) => {
          const words = document.createRange();
          words.selectNodeContents(b);
          return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size > 1;
        }).map((b) => b.innerText)).toEqual([]);
      }
      expect(overflowsSideways()).toBe(false);
      await userEvent.click(within(own).getByRole("button", { name: "spread 2: condor" }));
      expect(within(sheet).getAllByLabelText(/^spread 2, leg \d strike$/)).toHaveLength(4);
      expect(tooSmall(own)).toEqual([]);
    });
  }

  for (const [width, size] of [[320, ""], [390, "24px"], [320, "24px"]] as const) {
    it(`keeps a condor's strikes clear of their remove buttons, wide enough to read, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
      await page.viewport(width, 664);
      document.documentElement.style.fontSize = size;
      await openPhone();
      const sheet = await openSheet();
      expect(pastTheEdge(sheet.querySelector(".nx-add-legs")!)).toEqual([]);
      await userEvent.click(within(sheet).getByRole("button", { name: "condor" }));
      for (const n of [1, 2, 3, 4]) {
        const box = within(sheet).getByLabelText<HTMLInputElement>(`spread 1, leg ${n} strike`);
        await userEvent.fill(box, "7150");
        const remove = within(sheet).getByRole("button", { name: `remove spread 1, leg ${n}` });
        const b = box.getBoundingClientRect(), r = remove.getBoundingClientRect();
        expect(b.right <= r.left || b.top >= r.bottom, `leg ${n}`).toBe(true);
        expect(box.scrollWidth, `leg ${n} drawn whole`).toBeLessThanOrEqual(box.clientWidth);
      }
      const legs = sheet.querySelector(".nx-add-legs")!;
      expect(tooSmall(legs)).toEqual([]);
      expect(pastTheEdge(legs)).toEqual([]);
      expect(overflowsSideways()).toBe(false);
    });
  }

  for (const [width, size] of [[320, ""], [390, "24px"], [320, "24px"]] as const) {
    it(`draws a two-leg spread's strikes whole at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
      await page.viewport(width, 664);
      document.documentElement.style.fontSize = size;
      await openPhone();
      const sheet = await openSheet();
      for (const n of [1, 2]) {
        const box = within(sheet).getByLabelText<HTMLInputElement>(`spread 1, leg ${n} strike`);
        await userEvent.fill(box, "7150");
        expect(box.scrollWidth, `leg ${n} drawn whole`).toBeLessThanOrEqual(box.clientWidth);
      }
      const legs = sheet.querySelector(".nx-add-legs")!;
      expect(tooSmall(legs)).toEqual([]);
      expect(pastTheEdge(legs)).toEqual([]);
    });
  }

  for (const [width, size] of [[390, ""], [320, ""], [390, "24px"], [320, "24px"]] as const) {
    it(`offers the nearest strikes under their own leg, a finger wide and over nothing else, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
      await page.viewport(width, 664);
      document.documentElement.style.fontSize = size;
      await openPhone();
      const sheet = await openSheet();
      await userEvent.click(within(sheet).getByRole("button", { name: "condor" }));
      const strikes = ["7160", "7110", "7700", "10"];
      for (const [i, k] of strikes.entries()) await userEvent.fill(within(sheet).getByLabelText(`spread 1, leg ${i + 1} strike`), k);
      await userEvent.tab();
      const offers = () => [...sheet.querySelectorAll<HTMLElement>(".nx-add-offer")];
      await waitFor(() => expect(offers()).toHaveLength(3));
      expect(offers().map((o) => within(o).getAllByRole("button").map((b) => b.textContent))).toEqual([["7150", "7175"], ["7100", "7125"], ["25"]]);
      const legs = [...sheet.querySelectorAll(".nx-add-leg")].map((l) => l.getBoundingClientRect());
      for (const [i, l] of legs.entries()) expect(l.bottom, `leg ${i + 1}`).toBeLessThanOrEqual(legs[i + 1]?.top ?? Infinity);
      for (const o of offers()) {
        const r = o.getBoundingClientRect();
        for (const other of o.parentElement!.children) {
          if (other !== o) expect(other.getBoundingClientRect().bottom, other.getAttribute("aria-label") ?? "").toBeLessThanOrEqual(r.top);
        }
      }
      expect(tooSmall(sheet.querySelector(".nx-add-legs")!)).toEqual([]);
      expect(pastTheEdge(sheet.querySelector(".nx-add-legs")!)).toEqual([]);
      expect(overflowsSideways()).toBe(false);
      await userEvent.click(within(sheet).getByRole("button", { name: "spread 1, leg 2 strike: use 7125" }));
      expect(within(sheet).getByLabelText<HTMLInputElement>("spread 1, leg 2 strike").value).toBe("7125");
      expect(offers()).toHaveLength(2);
      // the keyboard stays down: a finger's press puts the focus in no box
      expect(document.activeElement?.tagName).not.toBe("INPUT");
      await userEvent.click(within(sheet).getByRole("button", { name: "contract" }));
      await userEvent.fill(within(sheet).getByLabelText("strike"), "7160");
      await userEvent.tab();
      await waitFor(() => expect(offers()).toHaveLength(1));
      expect(tooSmall(offers()[0]!)).toEqual([]);
      expect(pastTheEdge(sheet)).toEqual([]);
    });
  }

  it("brings a strike it refuses to save for into sight, clear of the sheet's foot", async () => {
    const sent = await openPhone();
    const sheet = await openSheet();
    await userEvent.fill(within(sheet).getByLabelText("expiry"), EXPIRY);
    await userEvent.fill(within(sheet).getByLabelText("spread 1, leg 1 strike"), "7160");
    await userEvent.fill(within(sheet).getByLabelText("spread 1, leg 2 strike"), "7100");
    await userEvent.fill(within(sheet).getByLabelText("spread 1 value threshold"), "0.4");
    await userEvent.fill(within(sheet).getByLabelText("spread 1 delta threshold"), "0.12");
    sheet.scrollTop = sheet.scrollHeight;
    await settle();
    await userEvent.click(within(sheet).getByRole("button", { name: "Watch it + 2 rules" }));
    const said = within(sheet).getByRole("alert");
    expect(said.textContent).toBe("7160 is not a multiple of 25");
    await waitFor(() => {
      const offer = said.parentElement!.getBoundingClientRect();
      expect(offer.top).toBeGreaterThan(sheet.getBoundingClientRect().top + 12);
      expect(offer.bottom).toBeLessThan(sheet.querySelector(".nx-add-actions")!.getBoundingClientRect().top);
    });
    expect(sent).toEqual([]);
  });

  it("leaves Settings its title", async () => {
    await openPhone();
    await userEvent.click(screen.getByRole("button", { name: "settings" }));
    const sheet = await screen.findByRole("dialog", { name: "Settings" });
    await animationsDone();
    expect(titleDrawn(sheet)).toBe("Settings");
  });
});

describe("adding a condor on the phone", () => {
  it("takes 5 taps and 7 typed fields where the audit measured about 40 and 16, the expiry typed once", async () => {
    const sent = await openPhone();
    const { n, tap, type } = counter();
    await tap(addTab());
    const sheet = await screen.findByRole("dialog", { name: "Add a spread or contract" });
    await animationsDone();
    await tap(within(sheet).getByRole("button", { name: "I hold it" }));
    await type("expiry", "2026-12-18");
    await type("spread 1, leg 1 strike", "7150");
    await type("spread 1, leg 2 strike", "7100");
    await type("spread 1 entry", "1.50");
    await tap(within(sheet).getByRole("button", { name: "add another spread" }));
    await tap(within(sheet).getByRole("button", { name: "spread 2: call spread" }));
    await type("spread 2, leg 1 strike", "7700");
    await type("spread 2, leg 2 strike", "7750");
    await type("spread 2 entry", "1.25");
    await tap(within(sheet).getByRole("button", { name: "Record 2 holdings + 4 rules" }));
    await waitFor(() => expect(sent).toHaveLength(1));

    expect(n).toEqual({ taps: 5, typed: 7 });
    expect(n.taps).toBeLessThan(34);
    expect(n.typed).toBeLessThan(16);
    const body = sent[0] as { strike_date: string; spreads: { held: boolean; monitors: unknown[] }[] };
    expect(body.strike_date).toBe("2026-12-18");
    expect(body.spreads.map((s) => [s.held, s.monitors.length])).toEqual([[true, 2], [true, 2]]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
  });
});

describe("the Add sheet", () => {
  it("pushes nothing sideways, with a condor's four legs and its preview in it", async () => {
    await openPhone();
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole("button", { name: "I hold it" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "add another spread" }));
    await userEvent.click(within(sheet).getByRole("button", { name: "spread 2: condor" }));
    for (const [i, k] of ["7150", "7100", "7700", "7750"].entries()) {
      await userEvent.fill(screen.getByLabelText(`spread 2, leg ${i + 1} strike`), k);
    }
    await userEvent.fill(screen.getByLabelText("spread 2 entry"), "2.75");
    await waitFor(() => expect(sheet.querySelector('[data-spread="2"] [data-curve]')).not.toBeNull());
    await settle();
    expect(overflowsSideways()).toBe(false);
    expect(pastTheEdge(sheet)).toEqual([]);
  });

  it("flips a held debit's value rule with nothing moved, its note there only at or below, where it is the stop", async () => {
    await openPhone();
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole("button", { name: "I hold it" }));
    await userEvent.fill(screen.getByLabelText("spread 1 entry"), "-1.50");
    await userEvent.click(screen.getByRole("switch", { name: "spread 1 value rule" }));
    const word = () => within(sheet).getByText("price", { selector: ".nx-add-monitor > span" }).getBoundingClientRect().left;
    const note = () => within(sheet).queryByRole("button", { name: "about spread 1 value rule" });
    const was = word();
    expect(note()).not.toBeNull();
    // a debit's starts at or below, so the first press takes the note away and the second brings it back
    await userEvent.click(directionButton(sheet, "spread 1 value direction"));
    expect(note()).toBeNull();
    expect(word()).toBe(was);
    await flipMovesNothing(sheet, "spread 1 value direction");
    expect(note()).not.toBeNull();
    expect(word()).toBe(was);
    expect(tooSmall(sheet)).toEqual([]);
    expect(pastTheEdge(sheet)).toEqual([]);
  });

  it("gives a watched spread's rules one ≥ / ≤ button each, 44pt, inside the screen, moves nothing as they flip, and posts ≤ below (#405)", async () => {
    const sent = await openPhone();
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole("button", { name: "Watch it" }));
    await userEvent.fill(screen.getByLabelText("expiry"), "2026-12-18");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 1 strike"), "7150");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 2 strike"), "7100");
    await userEvent.fill(screen.getByLabelText("spread 1 value threshold"), "0.40");
    await userEvent.fill(screen.getByLabelText("spread 1 delta threshold"), "0.05");
    for (const which of ["value", "delta"]) {
      await flipMovesNothing(sheet, `spread 1 ${which} direction`);
    }
    await settle();
    expect(tooSmall(sheet)).toEqual([]);
    expect(pastTheEdge(sheet)).toEqual([]);
    expect(overflowsSideways()).toBe(false);
    await userEvent.click(within(sheet).getByRole("button", { name: "Watch it + 2 rules" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((sent[0] as { spreads: { monitors: unknown[] }[] }).spreads[0]!.monitors).toEqual([
      { threshold: 0.4, direction: "below" },
      { option_type: "PUT", strike: 7150, threshold: 0.05, direction: "below" },
    ]);
  });

  it("gives every control a 44pt target, and every box 16px text so iOS does not zoom", async () => {
    await openPhone();
    const sheet = await openSheet();
    for (const choice of ["Watch it", "I hold it"]) {
      await userEvent.click(within(sheet).getByRole("button", { name: choice }));
      expect(tooSmall(sheet)).toEqual([]);
      const small = [...sheet.querySelectorAll("input")]
        .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.getAttribute("aria-label"));
      expect(small).toEqual([]);
    }
  });

  it("says a refusal inside the sheet, where it can be read", async () => {
    await openPhone({ status: 422, body: { detail: "contract does not exist: US.SPXW261218P7100000 — check strike and expiry" } });
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole("button", { name: "I hold it" }));
    await userEvent.fill(screen.getByLabelText("expiry"), "2026-12-18");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 1 strike"), "7150");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 2 strike"), "7100");
    await userEvent.fill(screen.getByLabelText("spread 1 entry"), "1.50");
    await userEvent.click(within(sheet).getByRole("button", { name: /^Record/ }));
    const alert = await within(sheet).findByRole("alert");
    expect(alert.textContent).toMatch(/^contract does not exist/);
    alert.scrollIntoView({ block: "center" });
    const r = alert.getBoundingClientRect();
    expect(r.left).toBeGreaterThanOrEqual(0);
    expect(r.right).toBeLessThanOrEqual(document.documentElement.clientWidth + 0.5);
    expect(alert.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).toBe(true);
  });

  it("closes on the browser's Back without leaving the page", async () => {
    await openPhone();
    await openSheet();
    history.back();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    expect(document.querySelector(".nx")).toBeTruthy();
  });
});

/** A combo of `n` legs, entered in the sheet as the owner would: legs added to two, each strike
 *  typed, the last leg made a short call — its own side and type — and the Entry of a holding. */
async function enterCombo(sheet: HTMLElement, n: number): Promise<void> {
  await userEvent.click(within(sheet).getByRole("button", { name: "I hold it" }));
  await userEvent.fill(screen.getByLabelText("expiry"), "2026-12-18");
  for (let i = 2; i < n; i++) await userEvent.click(within(sheet).getByRole("button", { name: "spread 1: add a leg" }));
  const strikes = ["7150", "7100", "7050", "7000", "6950"].slice(0, n - 1).concat("7700");
  for (const [i, k] of strikes.entries()) await userEvent.fill(screen.getByLabelText(`spread 1, leg ${i + 1} strike`), k);
  await userEvent.click(within(sheet).getByRole("button", { name: `spread 1, leg ${n} side: long — flip` }));
  await userEvent.click(within(sheet).getByRole("button", { name: `spread 1, leg ${n} type: PUT — change` }));
  await userEvent.fill(screen.getByLabelText("spread 1 entry"), "3");
}

describe("combos of 3 to 6 legs on the phone (#334)", () => {
  for (const n of [3, 5, 6]) {
    it(`adds a ${n}-leg combo from the sheet, its preview drawn over every leg`, async () => {
      const sent = await openPhone();
      const sheet = await openSheet();
      await enterCombo(sheet, n);
      await waitFor(() => expect(sheet.querySelector('[data-spread="1"] [data-curve]')).not.toBeNull());
      await userEvent.click(within(sheet).getByRole("button", { name: "Record holding + 3 rules" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      const legs = (sent[0] as { spreads: { legs: { side: string; option_type: string; strike: number }[] }[] }).spreads[0]!.legs;
      expect(legs.map((l) => `${l.side[0]}${l.option_type[0]}${l.strike}`)).toEqual([
        "sP7150", "lP7100", ...["7050", "7000", "6950"].slice(0, n - 3).map((k) => `lP${k}`), "sC7700",
      ]);
    });
  }

  it("pushes nothing sideways at 390px with six legs, every target 44pt and every box 16px", async () => {
    await openPhone();
    const sheet = await openSheet();
    expect(document.documentElement.clientWidth).toBe(390);
    await enterCombo(sheet, 6);
    await waitFor(() => expect(sheet.querySelector('[data-spread="1"] [data-curve]')).not.toBeNull());
    await settle();
    expect(within(sheet).getAllByRole("button", { name: /^remove spread 1, leg \d$/ })).toHaveLength(6);
    expect(overflowsSideways()).toBe(false);
    expect(pastTheEdge(sheet)).toEqual([]);
    expect(tooSmall(sheet)).toEqual([]);
    const small = [...sheet.querySelectorAll("input")]
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.getAttribute("aria-label"));
    expect(small).toEqual([]);
  });
});

describe("what each choice does, said on it (#408)", () => {
  it("draws the pair on the iPhone, 44pt, side by side, inside the sheet, each still described — in both forms", async () => {
    await openPhone();
    const sheet = await openSheet();
    for (const form of ["put spread", "contract"]) {
      await userEvent.click(within(sheet).getByRole("button", { name: form }));
      await settle();
      const pair = within(sheet).getByRole("group", { name: "add as" });
      expect(tooSmall(pair)).toEqual([]);
      expect(pastTheEdge(pair)).toEqual([]);
      const [hold, watch] = ["I hold it", "Watch it"].map((name) => within(pair).getByRole("button", { name }));
      const said = (b: HTMLElement) => document.getElementById(b.getAttribute("aria-describedby")!)!;
      for (const b of [hold!, watch!]) {
        // its words inside what is drawn: measured on the words, since the button's invisible area
        // (its ::after) reaches past its box on purpose
        const words = document.createRange();
        words.selectNodeContents(b);
        const w = words.getBoundingClientRect(), box = b.getBoundingClientRect();
        expect(w.top).toBeGreaterThanOrEqual(box.top - 0.5);
        expect(w.bottom).toBeLessThanOrEqual(box.bottom + 0.5);
        expect(w.right).toBeLessThanOrEqual(box.right + 0.5);
        // drawn a phone button's 32px (2026-11-16), where it was 62
        expect(b.getBoundingClientRect().height).toBeLessThanOrEqual(32.5);
      }
      expect(said(hold!).textContent).toBe("records a holding; its rules become a stop and risk");
      expect(said(watch!).textContent).toBe("rules only, as entry signals");
      expect(Math.abs(hold!.getBoundingClientRect().top - watch!.getBoundingClientRect().top)).toBeLessThan(1);
      expect(tooSmall(sheet)).toEqual([]);
      expect(pastTheEdge(sheet)).toEqual([]);
      expect(overflowsSideways()).toBe(false);
    }
  });
});

describe("the form's shape (the owner, 2026-12-23)", () => {
  afterEach(async () => {
    document.documentElement.style.fontSize = "";
    await page.viewport(390, 664);
  });

  const REFUSED = { status: 422, body: { detail: "contract does not exist: US.SPXW261218P7100000 — check strike and expiry" } };
  /** The form filled in, so that only the service can refuse it. */
  async function fillIn(sheet: HTMLElement, form: "put spread" | "contract"): Promise<void> {
    await userEvent.click(within(sheet).getByRole("button", { name: form }));
    await userEvent.click(within(sheet).getByRole("button", { name: "I hold it" }));
    await userEvent.fill(within(sheet).getByLabelText("expiry"), EXPIRY);
    const strikes = form === "contract" ? { strike: "7150" } : { "spread 1, leg 1 strike": "7150", "spread 1, leg 2 strike": "7100" };
    for (const [box, k] of Object.entries(strikes)) await userEvent.fill(within(sheet).getByLabelText(box), k);
    await userEvent.fill(within(sheet).getByLabelText(form === "contract" ? "entry" : "spread 1 entry"), "1.50");
  }

  for (const form of ["put spread", "contract"] as const) {
    for (const [width, size] of [[390, ""], [320, ""], [390, "24px"], [320, "24px"]] as const) {
      it(`keeps Save in sight however far it is scrolled, and what the service refused: ${form}, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
        await page.viewport(width, 664);
        document.documentElement.style.fontSize = size;
        await openPhone(REFUSED);
        const sheet = await openSheet();
        await fillIn(sheet, form);
        const filled = await saveInSight(sheet);
        expect(filled.faults).toEqual([]);
        expect(filled.scrolled).toBeGreaterThan(40);
        await userEvent.click(within(sheet).getByRole("button", { name: /^Record/ }));
        await within(sheet).findByRole("alert");
        expect((await saveInSight(sheet)).faults).toEqual([]);
      });
    }

    it(`names each rule in its kind's colour, its switch too, and in neither when it is off: ${form}`, async () => {
      const sheet = await openPhone().then(openSheet);
      await userEvent.click(within(sheet).getByRole("button", { name: form }));
      expect(await kindsDrawn(sheet)).toEqual(["entry entry entry", "entry entry entry"]);
      await fillIn(sheet, form);
      expect(await kindsDrawn(sheet)).toEqual(["stop alarm alarm", "risk alarm alarm"]);
      for (const s of within(sheet).getAllByRole("switch")) await userEvent.click(s);
      expect(await kindsDrawn(sheet)).toEqual(["stop off off", "risk off off"]);
    });

    it(`opens every note over the form, which stays open with what was typed: ${form}`, async () => {
      const sheet = await openPhone().then(openSheet);
      await fillIn(sheet, form);
      expect(await openNotes(sheet)).toEqual(["I hold it or Watch it", "opened",
        form === "contract" ? "price rule" : "spread 1 value rule", "the payoff chart"]);
    });
  }
});
