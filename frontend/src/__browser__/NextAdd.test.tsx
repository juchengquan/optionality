/** Adding a spread on the desk (#293), in a real layout engine: the condor the audit timed entered
 *  as two spreads with its four Monitors, its actions COUNTED; the preview turning over as a leg's
 *  side is flipped; a refusal said in the form where it can be seen; and the panel fitting from a
 *  900px desk to a wide one, with each spread's payoff beside its fields once there is room.
 *  The phone's half is `NextAdd.iphone.test.tsx`; the behaviour is the jsdom suite's.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { firstRow, titleDrawn, topFaults } from "./addTop";
import { dateBoxes, dateFaults, EXPIRY, labelOf, NOW, placesOf } from "./dateRows";
import { overflowsSideways, serveAdding, settle } from "./nextBook";
import { directionButton } from "../testing/direction";
import { kindsDrawn, openNotes, saveInSight } from "../testing/addShape";
import { flipMovesNothing } from "../testing/flips";

afterEach(cleanup);

const ADDED = {
  positions: [{ id: "p1", name: "a" }, { id: "p2", name: "b" }],
  monitors: ["m1", "m2", "m3", "m4"].map((id) => ({ id, code: id, field: "mid_price" })),
};

/** What it took, as the audit counted it: every press of a button, every field typed into. */
function counter() {
  const n = { clicks: 0, typed: 0 };
  return {
    n,
    click: async (el: Element) => { n.clicks += 1; await userEvent.click(el); },
    type: async (label: string, text: string) => { n.typed += 1; await userEvent.fill(screen.getByLabelText(label), text); },
  };
}

async function openDesk(width = 1440, spreads = { status: 201, body: ADDED as object }) {
  await page.viewport(width, 900);
  const sent = serveAdding(spreads);
  render(<Next />);
  await settle();
  return sent;
}

const panel = () => screen.getByRole("dialog", { name: "Add a spread or contract" });
/** The panel, open and come to rest, on a screen of any height. */
async function openPanel(width = 1440, height = 900, spreads?: { status: number; body: object }): Promise<HTMLElement> {
  await openDesk(width, spreads);
  await page.viewport(width, height);
  await userEvent.click(screen.getByRole("button", { name: "add" }));
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  return panel();
}
/** What a spread's preview says its maximum loss is. */
const maxLoss = (n: number) => [...document.querySelectorAll(`[data-spread="${n}"] .nx-payoff-kv div`)]
  .find((d) => d.querySelector("dt")?.textContent === "max loss")?.querySelector("dd")?.textContent ?? null;
const curveOf = (n: number) =>
  document.querySelector(`[data-spread="${n}"] [data-curve]`)?.getAttribute("d") ?? null;

describe("adding a condor on the desk", () => {
  it("takes 5 clicks and 7 typed fields where the audit measured 34 and 16, the expiry typed once", async () => {
    const sent = await openDesk();
    const { n, click, type } = counter();
    await click(screen.getByRole("button", { name: "add" }));
    await click(within(panel()).getByRole("button", { name: "I hold it" }));
    await type("expiry", "2026-12-18");
    await type("spread 1, leg 1 strike", "7150");
    await type("spread 1, leg 2 strike", "7100");
    await type("spread 1 entry", "1.50");
    await click(within(panel()).getByRole("button", { name: "add another spread" }));
    await click(within(panel()).getByRole("button", { name: "spread 2: call spread" }));
    await type("spread 2, leg 1 strike", "7700");
    await type("spread 2, leg 2 strike", "7750");
    await type("spread 2 entry", "1.25");
    await click(within(panel()).getByRole("button", { name: "Record 2 holdings + 4 rules" }));
    await waitFor(() => expect(sent).toHaveLength(1));

    expect(n).toEqual({ clicks: 5, typed: 7 });
    expect(n.clicks).toBeLessThan(34);
    expect(n.typed).toBeLessThan(16);
    const body = sent[0] as { strike_date: string; spreads: { held: boolean; monitors: unknown[] }[] };
    expect(body.strike_date).toBe("2026-12-18");
    expect(body.spreads.map((s) => [s.held, s.monitors.length])).toEqual([[true, 2], [true, 2]]);
    // saved: the panel closes and the page says what it made
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    expect(await screen.findByText("added 2 holdings and 4 rules")).toBeTruthy();
  });
});

describe("the preview beside the form", () => {
  it("draws as the legs are typed, and turns over when a leg's side is flipped", async () => {
    await openDesk();
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    await userEvent.fill(screen.getByLabelText("spread 1, leg 1 strike"), "7150");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 2 strike"), "7100");
    await userEvent.fill(screen.getByLabelText("spread 1 entry"), "1.50");
    await waitFor(() => expect(curveOf(1)).not.toBeNull());
    await waitFor(() => expect(maxLoss(1)).toBe("−48.50"));
    const credit = curveOf(1);

    // a wider spread moves the curve: it follows the legs as they change
    await userEvent.fill(screen.getByLabelText("spread 1, leg 2 strike"), "7050");
    await waitFor(() => expect(curveOf(1)).not.toBe(credit));
    await waitFor(() => expect(maxLoss(1)).toBe("−98.50"));

    // the long leg flipped to short: two short puts can lose without a floor, and the curve says so
    const wide = curveOf(1);
    await userEvent.click(screen.getByRole("button", { name: "spread 1, leg 2 side: long — flip" }));
    await waitFor(() => expect(curveOf(1)).not.toBe(wide));
    await waitFor(() => expect(maxLoss(1)).toBe("no floor"));
  });
});

/** A combo of `n` legs, entered in `root` as the owner would: legs added to two, each strike typed,
 *  the last leg made a short call — its own side and type — and the Entry of a holding. */
async function enterCombo(root: HTMLElement, n: number): Promise<void> {
  await userEvent.click(within(root).getByRole("button", { name: "I hold it" }));
  await userEvent.fill(screen.getByLabelText("expiry"), "2026-12-18");
  for (let i = 2; i < n; i++) await userEvent.click(within(root).getByRole("button", { name: "spread 1: add a leg" }));
  const strikes = ["7150", "7100", "7050", "7000", "6950"].slice(0, n - 1).concat("7700");
  for (const [i, k] of strikes.entries()) await userEvent.fill(screen.getByLabelText(`spread 1, leg ${i + 1} strike`), k);
  await userEvent.click(within(root).getByRole("button", { name: `spread 1, leg ${n} side: long — flip` }));
  await userEvent.click(within(root).getByRole("button", { name: `spread 1, leg ${n} type: PUT — change` }));
  await userEvent.fill(screen.getByLabelText("spread 1 entry"), "3");
}

/** The legs a body sent, as side, type and strike. */
const legsSent = (body: unknown) => (body as { spreads: { legs: { side: string; option_type: string; strike: number }[] }[] })
  .spreads[0]!.legs.map((l) => `${l.side[0]}${l.option_type[0]}${l.strike}`);

describe("combos of 3 to 6 legs on the desk (#334)", () => {
  for (const n of [3, 5, 6]) {
    it(`adds a ${n}-leg combo, its preview drawn over every leg`, async () => {
      const sent = await openDesk();
      await userEvent.click(screen.getByRole("button", { name: "add" }));
      await enterCombo(panel(), n);
      await waitFor(() => expect(curveOf(1)).not.toBeNull());
      // a short call with nothing above it: the preview says so, which it can only do over all n
      await waitFor(() => expect(maxLoss(1)).toBe("no floor"));
      await userEvent.click(within(panel()).getByRole("button", { name: "Record holding + 3 rules" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(legsSent(sent[0])).toEqual([
        "sP7150", "lP7100", ...["7050", "7000", "6950"].slice(0, n - 3).map((k) => `lP${k}`), "sC7700",
      ]);
    });
  }

  it("fits six legs in the panel at 900px, every remove button inside it", async () => {
    await openDesk(900);
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await enterCombo(panel(), 6);
    await settle();
    expect(overflowsSideways()).toBe(false);
    expect(within(panel()).queryByRole("button", { name: "spread 1: add a leg" })).toBeNull();
    const box = panel().getBoundingClientRect();
    for (const el of panel().querySelectorAll("input, button, svg")) {
      expect(el.getBoundingClientRect().right, el.outerHTML.slice(0, 80)).toBeLessThanOrEqual(box.right + 0.5);
    }
  });
});

describe("a refused request", () => {
  it("is said in the form, on top, where it can be read", async () => {
    await openDesk(1440, { status: 409, body: { detail: "position '1218_P7150_P7100' already exists" } });
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    await userEvent.fill(screen.getByLabelText("expiry"), "2026-12-18");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 1 strike"), "7150");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 2 strike"), "7100");
    await userEvent.fill(screen.getByLabelText("spread 1 entry"), "1.50");
    await userEvent.click(within(panel()).getByRole("button", { name: /^Record/ }));
    const alert = await within(panel()).findByRole("alert");
    expect(alert.textContent).toBe("position '1218_P7150_P7100' already exists");
    // nothing drawn over it: the point at its centre is the message itself
    alert.scrollIntoView({ block: "center" });
    const r = alert.getBoundingClientRect();
    expect(alert.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).toBe(true);
    expect(panel()).toBeTruthy();
  });
});

describe("the panel's fit", () => {
  for (const width of [900, 1280, 1920]) {
    it(`pushes nothing sideways at ${width}px, with two spreads open`, async () => {
      await openDesk(width);
      await userEvent.click(screen.getByRole("button", { name: "add" }));
      await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
      await userEvent.click(within(panel()).getByRole("button", { name: "add another spread" }));
      await userEvent.click(within(panel()).getByRole("button", { name: "spread 2: condor" }));
      await userEvent.fill(screen.getByLabelText("spread 2, leg 1 strike"), "7150");
      await settle();
      expect(overflowsSideways()).toBe(false);
      const box = panel().getBoundingClientRect();
      for (const el of panel().querySelectorAll("input, button, svg")) {
        expect(el.getBoundingClientRect().right, el.outerHTML.slice(0, 80)).toBeLessThanOrEqual(box.right + 0.5);
      }
    });
  }

  it("flips a held debit's value rule with nothing moved, its note there only at or below, where it is the stop", async () => {
    await openDesk();
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    await userEvent.fill(screen.getByLabelText("spread 1 entry"), "-1.50");
    await userEvent.click(screen.getByRole("switch", { name: "spread 1 value rule" }));
    const word = () => within(panel()).getByText("price", { selector: ".nx-add-monitor > span" }).getBoundingClientRect().left;
    const note = () => within(panel()).queryByRole("button", { name: "about spread 1 value rule" });
    const was = word();
    expect(note()).not.toBeNull();
    // a debit's starts at or below, so the first press takes the note away and the second brings it back
    await userEvent.click(directionButton(panel(), "spread 1 value direction"));
    expect(note()).toBeNull();
    expect(word()).toBe(was);
    await flipMovesNothing(panel(), "spread 1 value direction");
    expect(note()).not.toBeNull();
    expect(word()).toBe(was);
  });

  it("fits a watched spread's two ≥ / ≤ buttons at 900px, moves nothing as they flip, and posts their ≤ below (#405)", async () => {
    const sent = await openDesk(900);
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await userEvent.click(within(panel()).getByRole("button", { name: "Watch it" }));
    await userEvent.fill(screen.getByLabelText("expiry"), "2026-12-18");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 1 strike"), "7150");
    await userEvent.fill(screen.getByLabelText("spread 1, leg 2 strike"), "7100");
    await userEvent.fill(screen.getByLabelText("spread 1 value threshold"), "0.40");
    await userEvent.fill(screen.getByLabelText("spread 1 delta threshold"), "0.05");
    for (const which of ["value", "delta"]) {
      await flipMovesNothing(panel(), `spread 1 ${which} direction`);
    }
    await settle();
    expect(overflowsSideways()).toBe(false);
    const box = panel().getBoundingClientRect();
    for (const el of panel().querySelectorAll(".nx-dir")) {
      expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(box.right + 0.5);
    }
    await userEvent.click(within(panel()).getByRole("button", { name: "Watch it + 2 rules" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((sent[0] as { spreads: { monitors: unknown[] }[] }).spreads[0]!.monitors).toEqual([
      { threshold: 0.4, direction: "below" },
      { option_type: "PUT", strike: 7150, threshold: 0.05, direction: "below" },
    ]);
  });

  it("sets each spread's payoff beside its fields when there is room", async () => {
    await openDesk(1440);
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    const spread = document.querySelector<HTMLElement>('[data-spread="1"]')!;
    const fields = spread.querySelector(".nx-add-fields")!.getBoundingClientRect();
    const payoff = within(spread).getByRole("group", { name: "payoff at expiry" }).getBoundingClientRect();
    expect(payoff.left).toBeGreaterThanOrEqual(fields.right);
    expect(payoff.top).toBeLessThan(fields.bottom);
  });
});

describe("the top of the panel (2026-12-24)", () => {
  afterEach(() => { document.documentElement.style.fontSize = ""; });

  for (const [width, size] of [[900, ""], [1440, ""], [900, "24px"]] as const) {
    it(`draws no title, and its first row level with the close button and clear of it, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
      document.documentElement.style.fontSize = size;
      await openDesk(width);
      await userEvent.click(screen.getByRole("button", { name: "add" }));
      await settle();
      for (const what of ["contract", "condor", "put spread"]) {
        await userEvent.click(within(panel()).getByRole("button", { name: what }));
        expect(titleDrawn(panel())).toBe("");
        expect(topFaults(panel())).toEqual([]);
      }
    });
  }

  it("offers the four shapes in full on one line, at 900px and 1440px", async () => {
    for (const width of [900, 1440]) {
      await openDesk(width);
      await userEvent.click(screen.getByRole("button", { name: "add" }));
      const buttons = within(firstRow(panel())).getAllByRole("button");
      expect(buttons.map((b) => b.innerText)).toEqual(["put spread", "call spread", "condor", "contract"]);
      expect(new Set(buttons.map((b) => b.getBoundingClientRect().top)).size).toBe(1);
      cleanup();
    }
  });

  it("leaves Settings its title", async () => {
    await openDesk();
    await userEvent.click(screen.getByRole("button", { name: "settings" }));
    expect(titleDrawn(await screen.findByRole("dialog", { name: "Settings" }))).toBe("Settings");
  });
});

describe("a strike that is not a multiple of 25 (2026-12-24)", () => {
  it("is said under its leg, moving nothing from under the press that left its box", async () => {
    for (const width of [900, 1440]) {
      await openDesk(width);
      await userEvent.click(screen.getByRole("button", { name: "add" }));
      const strike = within(panel()).getByLabelText<HTMLInputElement>("spread 1, leg 1 strike");
      await userEvent.click(strike);
      await userEvent.keyboard("7160");
      expect(panel().querySelector(".nx-add-offer")).toBeNull();
      // straight from the box to the leg below, which what is said pushes down
      await userEvent.click(within(panel()).getByRole("button", { name: /^spread 1, leg 2 type: PUT/ }));
      expect(within(panel()).getByRole("button", { name: /^spread 1, leg 2 type: CALL/ })).toBeTruthy();
      await waitFor(() => expect(panel().querySelector(".nx-add-offer")).not.toBeNull());
      const offer = panel().querySelector(".nx-add-offer")!.getBoundingClientRect();
      expect(offer.top).toBeGreaterThanOrEqual(strike.getBoundingClientRect().bottom);
      expect(offer.bottom).toBeLessThanOrEqual(within(panel()).getByLabelText("spread 1, leg 2 strike").getBoundingClientRect().top);
      expect(overflowsSideways()).toBe(false);
      await userEvent.click(within(panel()).getByRole("button", { name: "spread 1, leg 1 strike: use 7150" }));
      expect(strike.value).toBe("7150");
      expect(panel().querySelector(".nx-add-offer")).toBeNull();
      cleanup();
    }
  });
});

describe("the dates (2026-12-24)", () => {
  afterEach(() => { vi.useRealTimers(); });

  for (const width of [900, 1440]) {
    for (const what of ["put spread", "contract"]) {
      it(`gives each a line, its box and then its label, and moves nothing when one is chosen: ${what}, at ${width}px`, async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: NOW });
        await openDesk(width);
        await userEvent.click(screen.getByRole("button", { name: "add" }));
        await userEvent.click(within(panel()).getByRole("button", { name: what }));
        for (const [choice, names] of [["Watch it", ["expiry"]], ["I hold it", ["expiry", "opened"]]] as const) {
          await userEvent.click(within(panel()).getByRole("button", { name: choice }));
          await userEvent.fill(screen.getByLabelText("expiry"), "");
          expect(dateBoxes(panel()).map((b) => labelOf(b).textContent)).toEqual(names);
          expect(dateFaults(panel())).toEqual([]);
          const before = placesOf(panel());
          await userEvent.fill(screen.getByLabelText("expiry"), EXPIRY);
          expect(labelOf(dateBoxes(panel())[0]!).textContent).toBe("expiry · 38 DTE");
          expect(dateFaults(panel())).toEqual([]);
          expect(placesOf(panel())).toEqual(before);
        }
      });
    }
  }
});

describe("privacy", () => {
  afterEach(() => { document.cookie = "ui_privacy=;path=/;max-age=0"; });

  it("draws the contract count as dots, not digits", async () => {
    document.cookie = "ui_privacy=on;path=/";
    await openDesk();
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    const count = screen.getByLabelText("spread 1 contracts") as HTMLInputElement;
    await userEvent.fill(count, "12");
    expect(count.value).toBe("12");
    expect(getComputedStyle(count).getPropertyValue("-webkit-text-security")).toBe("disc");
  });

  it("leaves it readable with privacy off", async () => {
    await openDesk();
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    expect(getComputedStyle(screen.getByLabelText("spread 1 contracts")).getPropertyValue("-webkit-text-security")).toBe("none");
  });
});

describe("what each choice does, said on it (#408)", () => {
  /** Each of the pair's buttons: its box, and whether its words are all drawn inside it. */
  const pairOf = () => ["I hold it", "Watch it"].map((name) => {
    const b = within(panel()).getByRole("button", { name });
    const r = b.getBoundingClientRect();
    // its consequence, behind the icon beside the pair since 2026-12-23, and still its description
    const small = document.getElementById(b.getAttribute("aria-describedby")!)!;
    return { r, clipped: b.scrollWidth > b.clientWidth + 0.5 || b.scrollHeight > b.clientHeight + 0.5, small };
  });

  for (const width of [900, 1440]) {
    it(`draws the pair side by side, both consequences behind the icon beside it, at ${width}px — in both forms`, async () => {
      await openDesk(width);
      await userEvent.click(screen.getByRole("button", { name: "add" }));
      for (const form of ["put spread", "contract"]) {
        await userEvent.click(within(panel()).getByRole("button", { name: form }));
        await settle();
        const [hold, watch] = pairOf();
        const box = panel().getBoundingClientRect();
        for (const b of [hold!, watch!]) {
          expect(b.clipped).toBe(false);
          expect(b.r.right).toBeLessThanOrEqual(box.right + 0.5);
          // a control's height (2026-11-16), where its two lines of small type made it 62px
          expect(b.r.height).toBeLessThanOrEqual(26.5);
        }
        expect(hold!.small.textContent).toBe("records a holding; its rules become a stop and risk");
        expect(watch!.small.textContent).toBe("rules only, as entry signals");
        // one row, the same width each
        expect(Math.abs(hold!.r.top - watch!.r.top)).toBeLessThan(1);
        expect(Math.abs(hold!.r.width - watch!.r.width)).toBeLessThan(1);
        const icon = within(panel()).getByRole("button", { name: "about I hold it or Watch it" });
        expect(Math.abs(icon.getBoundingClientRect().top - hold!.r.top)).toBeLessThan(2);
        await userEvent.click(icon);
        const note = await screen.findByRole("dialog", { name: "about I hold it or Watch it" });
        expect(note.textContent).toContain("records a holding; its rules become a stop and risk");
        expect(note.textContent).toContain("rules only, as entry signals");
        await userEvent.click(icon);
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "about I hold it or Watch it" })).toBeNull());
        expect(overflowsSideways()).toBe(false);
      }
    });
  }
});

describe("the form's shape (the owner, 2026-12-23)", () => {
  afterEach(async () => {
    await page.viewport(1440, 900);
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
    for (const [width, height] of [[1920, 1000], [1440, 600], [900, 600], [956, 440]] as const) {
      it(`keeps Save in sight however far it is scrolled, and what the service refused: ${form}, at ${width}×${height}`, async () => {
        const sheet = await openPanel(width, height, REFUSED);
        await fillIn(sheet, form);
        // two spreads, so there is something to scroll
        if (form === "put spread") await userEvent.click(within(sheet).getByRole("button", { name: "add another spread" }));
        const filled = await saveInSight(sheet);
        expect(filled.faults).toEqual([]);
        if (form === "put spread" && height < 900) expect(filled.scrolled).toBeGreaterThan(40);
        if (form === "put spread") await userEvent.click(within(sheet).getByRole("button", { name: "remove spread 2" }));
        await userEvent.click(within(sheet).getByRole("button", { name: /^Record/ }));
        await within(sheet).findByRole("alert");
        expect((await saveInSight(sheet)).faults).toEqual([]);
      });
    }

    it(`names each rule in its kind's colour, its switch too, and in neither when it is off: ${form}`, async () => {
      const sheet = await openPanel();
      await userEvent.click(within(sheet).getByRole("button", { name: form }));
      expect(await kindsDrawn(sheet)).toEqual(["entry entry entry", "entry entry entry"]);
      await fillIn(sheet, form);
      expect(await kindsDrawn(sheet)).toEqual(["stop alarm alarm", "risk alarm alarm"]);
      for (const s of within(sheet).getAllByRole("switch")) await userEvent.click(s);
      expect(await kindsDrawn(sheet)).toEqual(["stop off off", "risk off off"]);
    });

    it(`opens every note over the form, which stays open with what was typed: ${form}`, async () => {
      const sheet = await openPanel();
      await fillIn(sheet, form);
      expect(await openNotes(sheet)).toEqual(["I hold it or Watch it", "opened",
        form === "contract" ? "price rule" : "spread 1 value rule", "the payoff chart"]);
    });
  }

  it("switches a rule off and on from the keyboard, by Space and by Enter, saving nothing", async () => {
    await page.viewport(1440, 900);
    const sent = serveAdding({ status: 201, body: ADDED });
    render(<Next />);
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    for (const [form, name] of [["put spread", "spread 1 delta rule"], ["contract", "price rule"]] as const) {
      await userEvent.click(within(panel()).getByRole("button", { name: form }));
      const rule = () => within(panel()).getByRole("switch", { name });
      // reached by Tab, from the switch or the box before it
      const stops = [...panel().querySelectorAll<HTMLElement>("button, input")].filter((e) => !e.hasAttribute("disabled") && e.getClientRects().length > 0);
      stops[stops.indexOf(rule()) - 1]!.focus();
      await userEvent.keyboard("{Tab}");
      expect(document.activeElement).toBe(rule());
      // where the focus is, to be seen
      expect(rule().matches(":focus-visible")).toBe(true);
      const s = getComputedStyle(rule());
      expect(s.outlineStyle !== "none" || s.boxShadow !== "none", "the switch shows its focus").toBe(true);
      for (const [key, on] of [[" ", "false"], ["{Enter}", "true"]] as const) {
        await userEvent.keyboard(key);
        expect(rule().getAttribute("aria-checked")).toBe(on);
        expect(document.activeElement).toBe(rule());
        expect(rule().parentElement!.querySelector("input")!.disabled).toBe(on === "false");
      }
    }
    expect(sent).toEqual([]);
  });
});
