/** Adding one contract on the phone (#331), MEASURED under Playwright's iPhone profile: the Add tab's
 *  sheet adds a Monitor on each of the six fields, records a lone contract as held and shows it in
 *  the book, says a refusal in the sheet where it can be read, and with the held form open pushes
 *  nothing past the screen's edge and gives every control a 44pt target with 16px text. Runs in the
 *  suite's `iphone` instance only; the desk is `NextAddContract.test.tsx`.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { page, userEvent } from "vitest/browser";
import { afterEach, describe, expect, it } from "vitest";

import { Next } from "../Next";
import { ruleField } from "../needs";
import { overflowsSideways, serveContract, settle } from "./nextBook";
import { hitBox } from "./targets";
import { directionButton } from "../testing/direction";
import { flipMovesNothing } from "../testing/flips";

afterEach(cleanup);

/** In the order the box offers them, its value first (#405), in the words it uses. */
const FIELDS: [field: string, words: string][] = [
  "mid_price", "option_delta", "option_implied_volatility", "option_theta", "option_vega", "option_gamma",
].map((f) => [f, ruleField(f)]);

/** A dialog slides in, and a box measured mid-animation is not where it will be. */
async function animationsDone(): Promise<void> {
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  await new Promise((r) => setTimeout(r, 50));
}

async function openPhone(spreads?: Parameters<typeof serveContract>[0]) {
  const writes = serveContract(spreads);
  render(<Next />);
  await settle();
  return writes;
}

const addTab = () => screen.getByRole("button", { name: "add" });
const sheet = () => screen.getByRole("dialog", { name: "Add a spread or contract" });
const box = () => screen.getByLabelText("added rule 1 what it watches") as HTMLSelectElement;

/** The Add tab, then one contract: the expiry, the strike, its delta alone watched. */
async function startContract(threshold = "0.15") {
  await userEvent.click(addTab());
  await screen.findByRole("dialog", { name: "Add a spread or contract" });
  await animationsDone();
  await userEvent.click(within(sheet()).getByRole("button", { name: "contract" }));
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

describe("a single-contract Monitor on the phone", () => {
  it("can be added on each of the six fields", async () => {
    const writes = await openPhone();
    for (const [field, words] of FIELDS) {
      await startContract();
      await onlyAdded(words, "0.15");
      await userEvent.click(within(sheet()).getByRole("button", { name: "Watch it + 1 rule" }));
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
      // the toast saying so sits over the tab bar until it goes: closed, as a thumb would
      for (const close of document.querySelectorAll('[data-slot="toast-close"]')) await userEvent.click(close);
      await waitFor(() => expect(document.querySelector('[data-slot="toast-content"]')).toBeNull());
      await animationsDone();
    }
    expect(writes.map((w) => w.what)).toEqual(FIELDS.map(() => "POST /spreads"));
    // six sheets opened, filled, saved and closed, each with its toast: longer than one test's default
  }, 45_000);
});

describe("its direction on the phone (#405)", () => {
  it("is one ≥ / ≤ button, a 44pt target that moves nothing, the value listed first, posted at or below", async () => {
    const writes = await openPhone();
    await startContract();
    await onlyAdded(ruleField("mid_price"), "0.50");
    expect(box().options[0]!.value).toBe("mid_price");
    await flipMovesNothing(sheet(), "added rule 1 direction");
    expect(tooSmall(sheet())).toEqual([]);
    expect(pastTheEdge(sheet())).toEqual([]);
    expect(overflowsSideways()).toBe(false);
    await userEvent.click(within(sheet()).getByRole("button", { name: "Watch it + 1 rule" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0]!.body as { spreads: { monitors: unknown[] }[] }).spreads[0]!.monitors).toEqual([
      { option_type: "PUT", strike: 7150, field: "mid_price", threshold: 0.5, direction: "below", compare: "abs" },
    ]);
  });
});

describe("each line's one direction button on the phone (2026-12-24)", () => {
  it("flips with nothing moved, a 44pt target, watched and held", async () => {
    await openPhone();
    await startContract();
    await userEvent.click(screen.getByRole("switch", { name: "price rule" }));
    for (const line of ["price direction", "delta direction"]) {
      await flipMovesNothing(sheet(), line);
      await userEvent.click(directionButton(sheet(), line));
    }
    expect(tooSmall(sheet())).toEqual([]);
    await userEvent.click(within(sheet()).getByRole("button", { name: "I hold it" }));
    // the price's figure typed: twice the Entry is offered at or above alone
    await userEvent.fill(screen.getByLabelText("price threshold"), "4.80");
    // nor does the word after the note's icon, which goes where the rule is no stop: its place is kept
    const word = () => within(sheet()).getByText("price", { selector: ".nx-add-monitor > span" }).getBoundingClientRect().left;
    const [was, note] = [word(), () => within(sheet()).queryByRole("button", { name: "about price rule" })];
    expect(note()).not.toBeNull();
    for (const line of ["price direction", "delta direction"]) await flipMovesNothing(sheet(), line);
    expect(note()).toBeNull();
    expect(word()).toBe(was);
    expect(tooSmall(sheet())).toEqual([]);
    expect(pastTheEdge(sheet())).toEqual([]);
  });
});

describe("a lone contract held, on the phone", () => {
  it("is recorded with its Monitor, and appears among the holdings", async () => {
    const writes = await openPhone();
    await startContract();
    await userEvent.click(within(sheet()).getByRole("button", { name: "I hold it" }));
    await userEvent.click(within(sheet()).getByRole("button", { name: "side: short — flip" }));
    await userEvent.fill(screen.getByLabelText("entry"), "5.20");
    await userEvent.click(within(sheet()).getByRole("button", { name: "Record holding + 1 rule" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a spread or contract" })).toBeNull());
    expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]);
    expect((writes[0]!.body as { spreads: object[] }).spreads[0])
      .toMatchObject({ held: true, entry: -5.2, legs: [{ side: "long", option_type: "PUT", strike: 7150 }] });
    // the book read again: the holding is a card of it — a name that only spells out its expiry and
    // strike draws the leg itself as the title (2026-12-23), the holding's name still the card's target
    const open = await screen.findByRole("button", { name: "details of 20261218_P7150 held" });
    expect(open.closest(".nx-main")).not.toBeNull();
    expect(open.closest("article")!.querySelector(".nxp-title-legs")!.textContent).toBe("+P7150");
  });
});

describe("the one-contract sheet", () => {
  it("says a refusal inside the sheet, where it can be read", async () => {
    await openPhone({ status: 422, body: { detail: "contract does not exist: US.SPXW261218P7150000 — check strike and expiry" } });
    await startContract();
    await userEvent.click(within(sheet()).getByRole("button", { name: "Watch it + 1 rule" }));
    const alert = await within(sheet()).findByRole("alert");
    expect(alert.textContent).toMatch(/^contract does not exist/);
    alert.scrollIntoView({ block: "center" });
    const r = alert.getBoundingClientRect();
    expect(r.left).toBeGreaterThanOrEqual(0);
    expect(r.right).toBeLessThanOrEqual(document.documentElement.clientWidth + 0.5);
    expect(alert.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).toBe(true);
  });

  it("held, with its preview and a signed 0 said, pushes nothing sideways; every target 44pt, every box 16px", async () => {
    await openPhone();
    await startContract();
    await userEvent.click(within(sheet()).getByRole("button", { name: "I hold it" }));
    await onlyAdded("Δ", "0");
    await userEvent.selectOptions(screen.getByLabelText("added rule 1 compare"), "signed");
    await userEvent.fill(screen.getByLabelText("entry"), "2.40");
    await waitFor(() => expect(sheet().querySelector("[data-curve]")).not.toBeNull());
    expect(within(sheet()).getByRole("status").textContent).toBe("a signed threshold is never exactly 0: use e.g. ±0.01");
    await settle();
    expect(overflowsSideways()).toBe(false);
    expect(pastTheEdge(sheet())).toEqual([]);
    expect(tooSmall(sheet())).toEqual([]);
    const small = [...sheet().querySelectorAll("input, select")]
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.getAttribute("aria-label"));
    expect(small).toEqual([]);
  });
});

describe("the contract's leg and rules at every width and text size (2026-12-24)", () => {
  afterEach(async () => { document.documentElement.style.fontSize = ""; await page.viewport(390, 664); });
  for (const width of [390, 320]) for (const size of ["", "24px"]) {
    it(`at ${width}px${size ? ` with ${size} text` : ""}: nothing past the edge or over another, every target 44pt, three rules on`, async () => {
      await page.viewport(width, 664);
      await openPhone();
      document.documentElement.style.fontSize = size;
      await startContract();
      await userEvent.click(within(sheet()).getByRole("button", { name: "I hold it" }));
      await userEvent.fill(screen.getByLabelText("entry"), "2.40");
      await userEvent.click(screen.getByRole("switch", { name: "price rule" }));
      await userEvent.click(screen.getByRole("button", { name: "add a rule" }));
      await userEvent.selectOptions(screen.getByLabelText("added rule 1 compare"), "signed");
      await userEvent.fill(screen.getByLabelText("added rule 1 threshold"), "-12.50");
      await settle();
      expect(within(sheet()).getAllByLabelText(/threshold$/)).toHaveLength(3);
      expect(overflowsSideways()).toBe(false);
      expect(pastTheEdge(sheet())).toEqual([]);
      const form = screen.getByRole("form", { name: "add one contract" });
      expect(tooSmall(form)).toEqual([]);
      const parts = [...form.querySelectorAll<HTMLElement>(".nx-add-leg > *, .nx-add-rules button, .nx-add-rules input, .nx-add-rules select")]
        .map((el) => [el.getAttribute("aria-label") ?? el.className, el.getBoundingClientRect()] as const);
      expect(parts).toHaveLength(16);
      const over = parts.flatMap(([a, r], i) => parts.slice(i + 1)
        .filter(([, q]) => Math.min(r.right, q.right) - Math.max(r.left, q.left) > 0.5 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 0.5)
        .map(([b]) => `${a} / ${b}`));
      expect(over).toEqual([]);
      // the strike and the figures read whole: what is typed is no wider than its box
      const cut = [...form.querySelectorAll<HTMLInputElement>(".nx-add-leg input, .nx-add-rules input")]
        .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.getAttribute("aria-label"));
      expect(cut).toEqual([]);
    });
  }
});
