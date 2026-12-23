/** Adding a rule from a detail (the owner, 2026-12-24): "add rule" beside the Rules heading of anything
 *  held or watched, in the desk's inspector and the phone's sheet. What it starts on, what it sends, what
 *  the service's refusals look like, and that the rule is then in the list it was added to. Its size on
 *  a phone is the browser suite's (`__browser__/NextRuleWrites.iphone.test.tsx`). */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { SpreadsIn } from "backend/schemas";
import { addRuleBody, addRuleSpot, heldTwiceWords, newRuleOn, structureOfEntry, structureOfHolding } from "../add-rule";
import { Next } from "../Next";
import type { Entry } from "../shared/api";
import { HOLDINGS, QUOTES } from "../testing/ownerBook";
import { serveRuleEdits, type Refusals } from "../testing/ruleEdits";

afterEach(cleanup);

const quote = (id: string) => QUOTES.find((q) => q.id === id)!;
const SPREAD = quote("w-dec18");
const LONE = quote("w-lone");
const CALLS = HOLDINGS.find((h) => h.id === "h-calls")!;

const sent = (on: NonNullable<ReturnType<typeof structureOfEntry>>, threshold = "3.5", change = {}) => {
  const out = addRuleBody(on, { ...newRuleOn(on, "x").draft, threshold, ...change });
  if ("error" in out) throw new Error(out.error);
  return out.body;
};

describe("what a new rule is on", () => {
  it("is a watched spread's own legs under its own name, watched and never held", () => {
    const body = sent(structureOfEntry(SPREAD)!);
    expect(body).toEqual({
      strike_date: "2026-12-18",
      spreads: [{
        name: "1218_P7150", held: false,
        legs: [{ side: "short", option_type: "PUT", strike: 7150 }, { side: "long", option_type: "PUT", strike: 7100 }],
        monitors: [{ field: "mid_price", threshold: 3.5, direction: "above", compare: "abs" }],
      }],
    });
    expect(SpreadsIn.safeParse(body).success).toBe(true);
  });

  it("keeps a leg's quantity, and leaves a 1 unsaid", () => {
    const ratio = { ...SPREAD, legs: [{ sign: -1, option_type: "PUT", strike: 7150, qty: 2 }, { sign: 1, option_type: "PUT", strike: 7100, qty: 1 }] } as Entry;
    const body = sent(structureOfEntry(ratio)!);
    expect(body.spreads[0]!.legs).toEqual([
      { side: "short", option_type: "PUT", strike: 7150, qty: 2 }, { side: "long", option_type: "PUT", strike: 7100 }]);
    expect(SpreadsIn.safeParse(body).success).toBe(true);
  });

  it("is one contract by its leg, on its Δ until changed", () => {
    const body = sent(structureOfEntry(LONE)!, "0.2");
    expect(body.spreads[0]!.legs).toHaveLength(1);
    const { option_type, strike } = body.spreads[0]!.legs[0]!;
    expect(body.spreads[0]!.monitors).toEqual([
      { option_type, strike, field: "option_delta", threshold: 0.2, direction: "above", compare: "abs" }]);
    expect(SpreadsIn.safeParse(body).success).toBe(true);
  });

  it("is a holding's legs, under the name its whole-structure rule has, else the holding's", () => {
    expect(structureOfHolding(CALLS, []).name).toBe("1218_C7300");
    const renamed = { ...quote("r-calls"), code: "my-calls" };
    expect(structureOfHolding(CALLS, [renamed]).name).toBe("my-calls");
    // a rule on other legs, or on the same strikes the other way round, names something else
    const flipped = { ...renamed, legs: renamed.legs!.map((l) => ({ ...l, sign: -l.sign })) } as Entry;
    expect(structureOfHolding(CALLS, [flipped]).name).toBe("1218_C7300");
    expect(structureOfHolding(CALLS, []).legs).toEqual(CALLS.legs.map((l) => ({ side: l.side, option_type: l.option_type, strike: l.strike })));
  });

  it("is nothing for a code that names no contract", () => {
    expect(structureOfEntry({ ...LONE, code: "US.AAPL" })).toBeNull();
  });
});

describe("a holding that shares a contract with another", () => {
  it("is said, since the service then links a rule on it to neither", () => {
    const other = { ...CALLS, id: "h-roll", name: "1218_roll", legs: [CALLS.legs[0]!] };
    const strike = `C${CALLS.legs[0]!.strike}`;
    expect(heldTwiceWords(CALLS, [CALLS, other])).toBe(
      `${strike} is also in 1218_roll, so a rule on this is linked to neither holding: it is listed on its own in the book.`);
    expect(heldTwiceWords(CALLS, [CALLS])).toBeNull();
    // the same strike at another expiry is another contract
    expect(heldTwiceWords(CALLS, [CALLS, { ...other, strike_date: "2027-01-15" }])).toBeNull();
    expect(heldTwiceWords(CALLS, null)).toBeNull();
  });
});

describe("what a new rule refuses before it is sent, and where the service's refusals are said", () => {
  const on = structureOfEntry(SPREAD)!;
  const draft = newRuleOn(on, "x").draft;
  it.each([
    ["", "abs", "type a threshold"], ["three", "abs", "the threshold is not a number"],
    ["-3", "abs", "|x| compares the size, so the threshold is above 0"],
    ["0", "signed", "a signed threshold is never exactly 0: use e.g. ±0.01"],
  ])("refuses %j compared %s beside the threshold", (threshold, compare, error) => {
    expect(addRuleBody(on, { ...draft, threshold, compare })).toEqual({ error, at: "threshold" });
  });

  it("files each refusal beside what would change it", () => {
    expect(addRuleSpot("monitor for (1218_P7150, mid_price) already exists: value ≥ 6.00")).toBe("threshold");
    expect(addRuleSpot("holding 'x' already has the rule value ≥ 6.00 on (x, mid_price): give this one a different threshold")).toBe("threshold");
    expect(addRuleSpot("option_implied_volatility is not additive across legs")).toBe("field");
    // there is no name box here
    expect(addRuleSpot("'1218_P7150' already names a combo with other legs")).toBe("form");
    expect(addRuleSpot("the Provider is down")).toBe("form");
  });
});

/** The page on the phone, or on the desk, with `name`'s detail open. */
async function open(surface: "phone" | "desk", name: string, refuse: Refusals = {}) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  if (surface === "desk") {
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
  }
  const writes = serveRuleEdits(refuse);
  render(<Next />);
  if (surface === "desk") {
    fireEvent.click(await screen.findByRole("button", { name }));
    return { writes, detail: screen.getByRole("complementary", { name: /^inspector/ }) };
  }
  fireEvent.click(await screen.findByRole("button", { name: `details of ${name}` }));
  return { writes, detail: await screen.findByRole("dialog") };
}

const threshold = (form: HTMLElement, value: string) =>
  fireEvent.change(within(form).getByLabelText("threshold"), { target: { value } });
const rulesOf = (detail: HTMLElement) => detail.querySelectorAll('[data-section="rules"] li').length;

describe("adding a rule from a detail", () => {
  for (const surface of ["phone", "desk"] as const) {
    it(`adds a second rule to a watched spread on the ${surface}, and lists both`, async () => {
      const { writes, detail } = await open(surface, "1218_P7150");
      expect(rulesOf(detail)).toBe(1);
      const add = within(detail).getByRole("button", { name: "add rule to 1218_P7150" });
      fireEvent.click(add);
      const form = within(detail).getByRole("form", { name: "adding a rule to 1218_P7150" });
      // the name is the spread's, and not this form's to change
      expect(within(form).queryByLabelText("name")).toBeNull();
      expect(document.activeElement).toBe(within(form).getByLabelText("threshold"));
      threshold(form, "3.5");
      fireEvent.click(within(form).getByRole("button", { name: "add" }));
      await waitFor(() => expect(rulesOf(detail)).toBe(2));
      expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]);
      expect(within(detail).queryByRole("form")).toBeNull();
      expect(within(detail).getAllByRole("button", { name: "edit 1218_P7150 value" })).toHaveLength(2);
      expect(document.activeElement).toBe(add);
      expect(within(detail).getByText("rule added")).toBeTruthy();
    });

    it(`adds a rule to a holding on the ${surface}, linked to it, and records no holding`, async () => {
      const { writes, detail } = await open(surface, "1218_C7300 held");
      const before = rulesOf(detail);
      fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_C7300" }));
      const form = within(detail).getByRole("form", { name: "adding a rule to 1218_C7300" });
      threshold(form, "9");
      fireEvent.click(within(form).getByRole("button", { name: "add" }));
      await waitFor(() => expect(rulesOf(detail)).toBe(before + 1));
      const [spread] = (writes[0]!.body as { spreads: Record<string, unknown>[] }).spreads;
      expect(spread).toMatchObject({ name: "1218_C7300", held: false });
      expect(Object.keys(spread!).sort()).toEqual(["held", "legs", "monitors", "name"]);
    });
  }

  it("adds to a single contract, which may watch its IV where a spread may not", async () => {
    const { writes, detail } = await open("phone", "20261231 C8000");
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 20261231 C8000" }));
    const form = within(detail).getByRole("form");
    fireEvent.change(within(form).getByLabelText("what it watches"), { target: { value: "option_implied_volatility" } });
    threshold(form, "25");
    fireEvent.click(within(form).getByRole("button", { name: "add" }));
    await waitFor(() => expect(rulesOf(detail)).toBe(2));
    expect((writes[0]!.body as { spreads: { monitors: unknown[] }[] }).spreads[0]!.monitors).toEqual([
      { option_type: "CALL", strike: 8000, field: "option_implied_volatility", threshold: 25, direction: "above", compare: "abs" }]);
  });

  it("says an exact copy beside the threshold, keeps what was typed, and sends it once changed", async () => {
    const { writes, detail } = await open("phone", "1218_P7150");
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    const form = within(detail).getByRole("form");
    threshold(form, String(SPREAD.threshold));
    fireEvent.click(within(form).getByRole("button", { name: "add" }));
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).toContain("already exists");
    const box = within(form).getByLabelText<HTMLInputElement>("threshold");
    expect(box.closest(".nx-mon-field")!.contains(alert)).toBe(true);
    expect(box.value).toBe(String(SPREAD.threshold));
    threshold(form, "4");
    expect(within(form).queryByRole("alert")).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "add" }));
    await waitFor(() => expect(rulesOf(detail)).toBe(2));
    expect(writes).toHaveLength(2);
  });

  it("sends one rule for two submits in one tick, and nothing closes it on the way", async () => {
    const { writes, detail } = await open("phone", "1218_P7150");
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    const form = within(detail).getByRole("form");
    threshold(form, "3.5");
    act(() => { fireEvent.submit(form); fireEvent.submit(form); });
    fireEvent.keyDown(within(form).getByLabelText("threshold"), { key: "Escape" });
    expect(within(detail).queryByRole("form")).not.toBeNull();
    await waitFor(() => expect(rulesOf(detail)).toBe(2));
    expect(writes).toHaveLength(1);
  });

  it("is cancelled by Escape with nothing sent, the sheet still open and the focus on its button", async () => {
    const { writes, detail } = await open("phone", "1218_P7150");
    const add = within(detail).getByRole("button", { name: "add rule to 1218_P7150" });
    fireEvent.click(add);
    threshold(within(detail).getByRole("form"), "3.5");
    fireEvent.keyDown(within(detail).getByLabelText("threshold"), { key: "Escape" });
    expect(within(detail).queryByRole("form")).toBeNull();
    expect(screen.getByRole("dialog")).toBe(detail);
    expect(document.activeElement).toBe(add);
    expect(writes).toEqual([]);
    // opened again it starts blank
    fireEvent.click(add);
    expect(within(detail).getByLabelText<HTMLInputElement>("threshold").value).toBe("");
  });
});
