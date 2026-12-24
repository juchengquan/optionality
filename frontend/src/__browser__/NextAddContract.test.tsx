/** Adding one contract on the desk (#331), in a real layout engine: a Monitor on each of the six
 *  fields from the "+" panel, a lone contract recorded as held reaching the book's holdings, a
 *  refusal said in the form where it can be read, and the panel fitting from a 900px desk up.
 *  The phone's half is `NextAddContract.iphone.test.tsx`; the behaviour is the jsdom suite's.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { ruleField } from "../needs";
import { overflowsSideways, serveContract, settle } from "./nextBook";
import { directionButton } from "../testing/direction";
import { flipMovesNothing } from "../testing/flips";

afterEach(cleanup);

/** In the order the box offers them, its value first (#405), in the words it uses. */
const FIELDS: [field: string, words: string][] = [
  "mid_price", "option_delta", "option_implied_volatility", "option_theta", "option_vega", "option_gamma",
].map((f) => [f, ruleField(f)]);

const box = () => screen.getByLabelText("added rule 1 what it watches") as HTMLSelectElement;

async function openDesk(width = 1440, spreads?: Parameters<typeof serveContract>[0]) {
  await page.viewport(width, 900);
  const writes = serveContract(spreads);
  render(<Next />);
  await settle();
  return writes;
}

const panel = () => screen.getByRole("dialog", { name: "Add a spread or contract" });

/** "+", then one contract: the expiry, the strike, its delta alone watched. */
async function startContract(threshold = "0.15") {
  await userEvent.click(screen.getByRole("button", { name: "add" }));
  await userEvent.click(within(panel()).getByRole("button", { name: "contract" }));
  await userEvent.fill(screen.getByLabelText("expiry"), "2026-12-18");
  await userEvent.fill(screen.getByLabelText("strike"), "7150");
  await userEvent.click(screen.getByRole("switch", { name: "price rule" }));
  await userEvent.fill(screen.getByLabelText("delta threshold"), threshold);
}

/** The one rule added with "+ rule" and neither line: what it watches, and its figure. */
async function onlyAdded(words: string, threshold: string) {
  await userEvent.click(screen.getByRole("switch", { name: "delta rule" }));
  await userEvent.click(screen.getByRole("button", { name: "add a rule" }));
  await userEvent.selectOptions(box(), words);
  await userEvent.fill(screen.getByLabelText("added rule 1 threshold"), threshold);
}

describe("a single-contract Monitor on the desk", () => {
  it("can be added on each of the six fields", async () => {
    const writes = await openDesk();
    for (const [field, words] of FIELDS) {
      await startContract();
      await onlyAdded(words, "0.15");
      await userEvent.click(within(panel()).getByRole("button", { name: "Watch it + 1 rule" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
      expect(writes.at(-1)).toEqual({
        what: "POST /spreads",
        body: {
          strike_date: "2026-12-18",
          spreads: [{
            name: "20261218_P7150", held: false, legs: [{ side: "short", option_type: "PUT", strike: 7150 }],
            monitors: [{ option_type: "PUT", strike: 7150, field, threshold: 0.15, direction: "above", compare: "abs" }],
          }],
        },
      });
    }
    expect(writes.map((w) => w.what)).toEqual(FIELDS.map(() => "POST /spreads"));
    expect(await screen.findAllByText("added 1 rule")).not.toHaveLength(0);
  });
});

describe("its field and direction on the desk (#405)", () => {
  it("lists the value first, and posts it at or below from the one ≥ / ≤ button, which moves nothing", async () => {
    const writes = await openDesk();
    await startContract();
    await onlyAdded(ruleField("mid_price"), "0.50");
    expect([...box().options].map((o) => o.value)).toEqual(FIELDS.map(([f]) => f));
    await flipMovesNothing(panel(), "added rule 1 direction");
    await userEvent.click(within(panel()).getByRole("button", { name: "Watch it + 1 rule" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0]!.body as { spreads: { monitors: unknown[] }[] }).spreads[0]!.monitors).toEqual([
      { option_type: "PUT", strike: 7150, field: "mid_price", threshold: 0.5, direction: "below", compare: "abs" },
    ]);
  });
});

describe("each line's one direction button on the desk (2026-12-24)", () => {
  it("flips with nothing moved, watched and held", async () => {
    await openDesk();
    await startContract();
    await userEvent.click(screen.getByRole("switch", { name: "price rule" }));
    for (const line of ["price direction", "delta direction"]) {
      await flipMovesNothing(panel(), line);
      await userEvent.click(directionButton(panel(), line));
    }
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    // the price's figure typed: twice the Entry is offered at or above alone
    await userEvent.fill(screen.getByLabelText("price threshold"), "4.80");
    // nor does the word after the note's icon, which goes where the rule is no stop: its place is kept
    const word = () => within(panel()).getByText("price", { selector: ".nx-add-monitor > span" }).getBoundingClientRect().left;
    const [was, note] = [word(), () => within(panel()).queryByRole("button", { name: "about price rule" })];
    expect(note()).not.toBeNull();
    for (const line of ["price direction", "delta direction"]) await flipMovesNothing(panel(), line);
    expect(note()).toBeNull();
    expect(word()).toBe(was);
  });
});

describe("a lone contract held, on the desk", () => {
  it("is recorded with its Monitor, and appears among the holdings", async () => {
    const writes = await openDesk();
    await startContract();
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    await userEvent.fill(screen.getByLabelText("entry"), "2.40");
    await userEvent.click(within(panel()).getByRole("button", { name: "Record holding + 1 rule" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]);
    expect(await screen.findByText("added 1 holding and 1 rule")).toBeTruthy();
    // the book read again: the holding is a row of it, by the name the form gave it
    const row = await screen.findByText("20261218_P7150");
    expect(row.closest(".nx-main")).not.toBeNull();
  });
});

describe("a refused contract", () => {
  it("is said in the form, where it can be read, and the panel stays open", async () => {
    await openDesk(1440, { status: 422, body: { detail: "contract does not exist: US.SPXW261218P7150000 — check strike and expiry" } });
    await startContract();
    await userEvent.click(within(panel()).getByRole("button", { name: "Watch it + 1 rule" }));
    const alert = await within(panel()).findByRole("alert");
    expect(alert.textContent).toMatch(/^contract does not exist/);
    alert.scrollIntoView({ block: "center" });
    const r = alert.getBoundingClientRect();
    expect(alert.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).toBe(true);
  });

  it("says a signed 0 beside the threshold, in view, before anything is sent", async () => {
    const writes = await openDesk();
    await startContract();
    await onlyAdded("Δ", "0");
    await userEvent.selectOptions(screen.getByLabelText("added rule 1 compare"), "signed");
    const note = within(panel()).getByRole("status");
    expect(note.textContent).toBe("a signed threshold is never exactly 0: use e.g. ±0.01");
    // beside the box: directly under its line, not at the foot of the form
    const figure = screen.getByLabelText("added rule 1 threshold").getBoundingClientRect();
    expect(note.getBoundingClientRect().top - figure.bottom).toBeLessThan(40);
    await userEvent.click(within(panel()).getByRole("button", { name: "Watch it + 1 rule" }));
    expect(writes).toEqual([]);
  });
});

describe("the one-contract panel's fit", () => {
  for (const width of [900, 1280, 1920]) {
    it(`pushes nothing sideways at ${width}px, held, with its preview`, async () => {
      await openDesk(width);
      await startContract();
      await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
      await userEvent.fill(screen.getByLabelText("entry"), "2.40");
      await userEvent.click(screen.getByRole("button", { name: "add a rule" }));
      await waitFor(() => expect(panel().querySelector("[data-curve]")).not.toBeNull());
      await settle();
      expect(overflowsSideways()).toBe(false);
      const edge = panel().getBoundingClientRect().right;
      for (const el of panel().querySelectorAll("input, select, button, svg")) {
        expect(el.getBoundingClientRect().right, el.outerHTML.slice(0, 80)).toBeLessThanOrEqual(edge + 0.5);
      }
    });
  }
});

describe("its leg and its rules, as a spread's are drawn (2026-12-24)", () => {
  /** each part's place in the line and its size, and what it is drawn in */
  const drawn = (el: Element) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return [Math.round(r.height), s.fontSize, s.color, s.backgroundColor, s.borderTopStyle, s.borderTopColor].join(" ");
  };
  it("draws the side, the type and the strike as a spread's leg does, and each rule's line as a spread's", async () => {
    await openDesk();
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    const look = (of: string, rule: string) => [
      screen.getByRole("button", { name: `${of}side: short — flip` }), screen.getByRole("button", { name: `${of}type: PUT — change` }),
      screen.getByLabelText(`${of}strike`), ...screen.getByRole("switch", { name: rule }).closest(".nx-add-monitor")!.querySelectorAll("button, small, input"),
    ].map(drawn);
    const spread = look("spread 1, leg 1 ", "spread 1 delta rule");
    await userEvent.click(within(panel()).getByRole("button", { name: "contract" }));
    expect(look("", "delta rule")).toEqual(spread);
    expect(spread).toHaveLength(7);
  });
});

describe("a date's box with no date on the desk (2026-12-24)", () => {
  it("is left to the browser's own dd/mm/yyyy: \"choose date\" is drawn on an iPhone alone", async () => {
    await openDesk();
    await userEvent.click(screen.getByRole("button", { name: "add" }));
    const box = screen.getByLabelText("expiry").closest(".nx-add-datebox")!;
    expect(box.hasAttribute("data-empty")).toBe(true);
    expect(CSS.supports("-webkit-touch-callout", "none")).toBe(false);
    expect(getComputedStyle(box, "::after").content).toBe("none");
  });
});

describe("privacy, for one contract", () => {
  afterEach(() => { document.cookie = "ui_privacy=;path=/;max-age=0"; });

  it("draws the contract count as dots, not digits", async () => {
    document.cookie = "ui_privacy=on;path=/";
    await openDesk();
    await startContract();
    await userEvent.click(within(panel()).getByRole("button", { name: "I hold it" }));
    const count = screen.getByLabelText("contracts") as HTMLInputElement;
    await userEvent.fill(count, "12");
    expect(getComputedStyle(count).getPropertyValue("-webkit-text-security")).toBe("disc");
  });
});
