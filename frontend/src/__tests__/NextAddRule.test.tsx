/** Adding a rule from a detail (the owner, 2026-12-24): "add rule" beside the Rules heading of anything
 *  held or watched, in the desk's inspector and the phone's sheet. What it starts on, what it sends, what
 *  the service's refusals look like, and that the rule is then in the list it was added to. Its size on
 *  a phone is the browser suite's (`__browser__/NextRuleWrites.iphone.test.tsx`). */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { SpreadsIn } from "backend/schemas";
import {
  addRuleBody, addRuleSpot, copyWords, heldTwiceWords, linkedWords, newRuleOn, structureOfEntry, structureOfHolding,
} from "../add-rule";
import { RulesWithAdd } from "../AddRule";
import { MonitorActionsContext, type MonitorActions } from "../MonitorEdit";
import { holdOnDesk } from "../desk/keys";
import { Next } from "../Next";
import type { Entry, Holding, Monitor, Recorded } from "../shared/api";
import { HOLDINGS, MONITORS, QUOTES } from "../testing/ownerBook";
import { READ_WAIT_MS } from "../shared/answered";
import { serveRuleEdits, type Reads, type Refusals } from "../testing/ruleEdits";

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

  it("is under the name a muted rule of the holding has, which is in no quotes", () => {
    const muted = { code: "my-calls", strike_date: CALLS.strike_date, enabled: false,
      legs: quote("r-calls").legs!, positions: [{ id: CALLS.id, name: CALLS.name }] };
    expect(structureOfHolding(CALLS, [], [muted]).name).toBe("my-calls");
    // another holding's says nothing of this one
    expect(structureOfHolding(CALLS, [], [{ ...muted, positions: [] }]).name).toBe("1218_C7300");
  });

  it("is nothing for a code that names no contract", () => {
    expect(structureOfEntry({ ...LONE, code: "US.AAPL" })).toBeNull();
  });
});

describe("a spread stored with one contract in it twice, which the service takes no rule on", () => {
  const legs = (...signs: number[]) => signs.map((sign) => ({ sign, option_type: "PUT", strike: 7100 }));
  const stored = (more: ReturnType<typeof legs>) => ({ ...SPREAD, legs: [SPREAD.legs![0]!, ...more] }) as Entry;
  const twice = "P7100 is in this spread twice, and the service adds no rule to a spread stored so. "
    + "Add the spread again under another name, with P7100 as one leg with a quantity.";
  const bothWays = "P7100 is in this spread both short and long, and the service adds no rule to a spread stored so.";

  it("is refused in plain words before anything else is asked of the form, and its legs are never summed", () => {
    for (const [entry, words] of [[stored(legs(1, 1)), twice], [stored(legs(1, -1)), bothWays]] as const) {
      const on = structureOfEntry(entry)!;
      expect(on.legs).toHaveLength(3);
      for (const threshold of ["", "3.5"]) {
        expect(addRuleBody(on, { ...newRuleOn(on, "x").draft, threshold })).toEqual({ error: words, at: "form" });
      }
    }
    // the same strike as a call and as a put is two contracts
    const straddle = structureOfEntry({ ...SPREAD, legs: [{ sign: -1, option_type: "PUT", strike: 7100 }, { sign: -1, option_type: "CALL", strike: 7100 }] } as Entry)!;
    expect("body" in addRuleBody(straddle, { ...newRuleOn(straddle, "x").draft, threshold: "3.5" })).toBe(true);
  });

  it("says so as the form opens, and again to an \"add\", with nothing sent", async () => {
    const { writes, detail } = await open("phone", "1218_twice", {}, [{ ...stored(legs(1, 1)), id: "w-twice", code: "1218_twice" } as Entry]);
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_twice" }));
    const form = within(detail).getByRole("form");
    expect(within(form).getByRole("alert").textContent).toBe(twice);
    threshold(form, "3.5");
    fireEvent.click(within(form).getByRole("button", { name: "add" }));
    expect(within(form).getByRole("alert").textContent).toBe(twice);
    await act(async () => { await new Promise((done) => { setTimeout(done, 20); }); });
    expect(writes).toEqual([]);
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
    // not known is not "none"
    expect(heldTwiceWords(CALLS, null)).toBe("The holdings' values are not read yet, so whether another holding has one of its contracts "
      + "could not be checked. It is checked again as the rule is added.");
  });
});

describe("a watched row whose contracts are held, its own rule linked to nothing (#501)", () => {
  const linked = (entry: Entry, holdings: Parameters<typeof linkedWords>[2]) => linkedWords(structureOfEntry(entry)!, entry.positions, holdings);
  const legs = (...strikes: number[]) => strikes.map((strike) => ({ side: "long", option_type: "PUT", strike }));
  const holds = (id: string, ...strikes: number[]) => ({ ...CALLS, id, name: id, strike_date: SPREAD.strike_date, legs: legs(...strikes) }) as Holding;

  it("is told which holding a new rule would be linked to, as the service links it", () => {
    expect(linked(SPREAD, [CALLS])).toBeNull();
    expect(linked(SPREAD, [CALLS, holds("a", 7150, 7100)])).toBe("P7150 and P7100 are held in a, so a rule added here is linked to that holding.");
    expect(linked(SPREAD, [holds("a", 7150, 7000)])).toBe("P7150 is held in a, so a rule added here is linked to that holding.");
    expect(linked(SPREAD, [holds("a", 7100), holds("b", 7150)]))
      .toBe("P7150 and P7100 are held in b and a, so a rule added here is linked to those holdings.");
    // the same strike at another expiry is another contract
    expect(linked(SPREAD, [{ ...holds("a", 7150), strike_date: "2027-01-15" }])).toBeNull();
  });

  it("is told nothing where a contract is in two holdings, which links it to none, and nothing of one its own rule has", () => {
    expect(linked(SPREAD, [holds("a", 7150), holds("b", 7150)])).toBeNull();
    // one contract twice over takes the link from the other too
    expect(linked(SPREAD, [holds("a", 7150), holds("b", 7150), holds("c", 7100)])).toBeNull();
    expect(linked(SPREAD, [holds("a", 7100, 7100)])).toBeNull();
    const own = { ...SPREAD, positions: [{ id: "a", name: "a" }] } as Entry;
    expect(linked(own, [holds("a", 7150)])).toBeNull();
    expect(linked(own, [holds("a", 7150), holds("b", 7100)])).toBe("P7100 is held in b, so a rule added here is linked to that holding.");
  });

  it("is told that it is not known where the page has no holdings", () => {
    expect(linked(SPREAD, null)).toBe("The holdings' values are not read yet, so whether a holding has one of its contracts "
      + "could not be checked. It is checked again as the rule is added.");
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

  it("says an exact copy in the owner's words, and that the one there is muted", () => {
    const { rule } = newRuleOn(on, "x");
    const there = { ...MONITORS[0]!, code: "1218_P7150", field: "mid_price", direction: "above", compare: "abs", threshold: 6,
      legs: SPREAD.legs!, enabled: true, disabled_reason: null } as Monitor;
    const refusal = "monitor for (1218_P7150, mid_price) already exists: |value| ≥ 6.00";
    const typed = { ...draft, threshold: "6" };
    expect(copyWords(refusal, rule, typed, [there])).toBe("this rule already exists: price ≥ 6.00");
    expect(copyWords(refusal, rule, typed, [{ ...there, enabled: false, disabled_reason: "manual" }]))
      .toBe("this rule already exists: price ≥ 6.00. It is muted: switch it back on instead");
    expect(copyWords(refusal, rule, typed, [{ ...there, enabled: false, disabled_reason: "expired" }]))
      .toBe("this rule already exists: price ≥ 6.00. It has expired");
    // a signed stop as its own line draws it, not as it was typed
    const stop = { ...there, compare: "signed", direction: "below", threshold: -4.05 };
    expect(copyWords(refusal, rule, { ...typed, compare: "signed", direction: "below", threshold: "-4.05" }, [stop]))
      .toBe("this rule already exists: price ≥ 4.05");
    // not found, or another refusal: the service's own words
    expect(copyWords(refusal, rule, typed, [])).toBe(refusal);
    expect(copyWords("the Provider is down", rule, typed, [there])).toBe("the Provider is down");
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
async function open(surface: "phone" | "desk", name: string, refuse: Refusals = {}, extra: Entry[] = [], nth = 0, reads: Reads = {}) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T15:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  if (surface === "desk") {
    document.cookie = "ui_arrangement=desk;path=/";
    onTestFinished(() => { document.cookie = "ui_arrangement=;path=/;max-age=0"; });
  }
  const writes = serveRuleEdits(refuse, extra, reads);
  render(<Next />);
  if (surface === "desk") {
    fireEvent.click((await screen.findAllByRole("button", { name }))[nth]!);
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
      // two on one figure are told apart by the whole rule, on every control and in the question
      expect(within(detail).getAllByRole("button", { name: /^edit / }).map((b) => b.getAttribute("aria-label")))
        .toEqual(["edit 1218_P7150 price ≥ 6.00", "edit 1218_P7150 price ≥ 3.50"]);
      expect(document.activeElement).toBe(add);
      expect(within(detail).getByText("rule added")).toBeTruthy();
      fireEvent.click(within(detail).getByRole("button", { name: "delete 1218_P7150 price ≥ 3.50" }));
      expect(within(detail).getByRole("group", { name: "delete 1218_P7150 price ≥ 3.50?" }).textContent)
        .toContain("Delete the rule price ≥ 3.50 for good?");
      fireEvent.click(within(detail).getByRole("button", { name: "keep it" }));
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

  const SECOND = { ...SPREAD, id: "w-second", threshold: 3.25 } as Entry;

  it("opens the SELECTED rule's editor from the palette where the spread has two", async () => {
    const { detail } = await open("desk", "1218_P7150", {}, [SECOND], 1);
    expect(rulesOf(detail)).toBe(2);
    const user = userEvent.setup({ advanceTimers: () => undefined });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(within(await screen.findByRole("dialog", { name: "commands" })).getByRole("combobox"), "edit the selected");
    await user.keyboard("{Enter}");
    const form = await within(detail).findByRole("form", { name: "editing 1218_P7150 price ≥ 3.25" });
    expect(within(form).getByLabelText<HTMLInputElement>("threshold").value).toBe("3.25");
  });

  it("reads a holding's muted rule: a new one goes under its name, and a copy of it is said to be muted", async () => {
    const refusal: [number, string] = [409, "holding '1218_C7300' already has the rule |value| ≥ 4.00 on (my-calls, mid_price)"];
    const { writes, detail } = await open("desk", "1218_C7300 held", {
      spreads: (b) => ((b as { spreads: { monitors: { threshold: number }[] }[] }).spreads[0]!.monitors[0]!.threshold === 4 ? refusal : null),
    });
    fireEvent.click(within(detail).getByRole("button", { name: "edit 1218_C7300 price" }));
    const edit = within(detail).getByRole("form", { name: "editing 1218_C7300 price" });
    fireEvent.change(within(edit).getByLabelText("name"), { target: { value: "my-calls" } });
    fireEvent.click(within(edit).getByRole("button", { name: "save" }));
    fireEvent.click(await within(detail).findByRole("button", { name: "mute my-calls price" }));
    await waitFor(() => expect(within(detail).queryByRole("button", { name: /my-calls price/ })).toBeNull());
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_C7300" }));
    threshold(within(detail).getByRole("form"), "4");
    fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    expect((await within(detail).findByRole("alert")).textContent)
      .toBe("this rule already exists: price ≥ 4.00. It is muted: switch it back on instead");
    threshold(within(detail).getByRole("form"), "9");
    fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    await waitFor(() => expect(within(detail).queryByRole("form")).toBeNull());
    expect((writes.at(-1)!.body as { spreads: { name: string }[] }).spreads[0]!.name).toBe("my-calls");
  });

  it("follows a rename made while it is open", async () => {
    const { writes, detail } = await open("phone", "1218_P7150");
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    threshold(within(detail).getByRole("form"), "3.5");
    fireEvent.click(within(detail).getByRole("button", { name: "edit 1218_P7150 price" }));
    const edit = within(detail).getByRole("form", { name: "editing 1218_P7150 price" });
    fireEvent.change(within(edit).getByLabelText("name"), { target: { value: "dec-put" } });
    fireEvent.click(within(edit).getByRole("button", { name: "save" }));
    const form = await within(detail).findByRole("form", { name: "adding a rule to dec-put" });
    expect(within(form).getByLabelText<HTMLInputElement>("threshold").value).toBe("3.5");
    fireEvent.click(within(form).getByRole("button", { name: "add" }));
    await waitFor(() => expect(rulesOf(detail)).toBe(2));
    expect((writes.at(-1)!.body as { spreads: { name: string }[] }).spreads[0]!.name).toBe("dec-put");
  });

  /** "add rule" on its own, for what the page's service cannot be made to do. */
  function alone(add: (body: unknown) => Promise<void>, over: Partial<MonitorActions> = {}) {
    // the service has what is drawn, unless a test says otherwise
    let held = [CALLS];
    const readHoldings = () => Promise.resolve(held.map((h) => ({ ...h, closed_on: null, unreadable: null })) as unknown as Recorded[]);
    const drawn = (on: typeof CALLS, holdings = [on], listed = ["r"]) => (
      <MonitorActionsContext value={{ patch: () => Promise.resolve(), remove: () => Promise.resolve(), addRule: add,
        readRules: () => Promise.resolve([]), readHoldings, reread: () => Promise.resolve(), ...over,
        book: { monitors: [], holdings, privacy: false }, retentionDays: null }}>
        <div className="nxd"><aside className="nxd-inspector">
          <RulesWithAdd heading={<h4>Rules</h4>} on={structureOfHolding(on, [])} label={on.name} of={{ holding: on }} listed={listed}>rules</RulesWithAdd>
        </aside></div>
      </MonitorActionsContext>
    );
    const { rerender } = render(drawn(CALLS));
    return (on: typeof CALLS, holdings?: (typeof CALLS)[], listed?: string[]) => { held = holdings ?? [on]; rerender(drawn(on, holdings, listed)); };
  }
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

  it("is not taken by the palette for the selected rule's editor, where there is no rule yet", () => {
    alone(() => Promise.resolve());
    press(/^add rule/);
    expect(holdOnDesk(document.querySelector(".nxd"))).toBe("other");
  });

  it("says that the quantities changed under it before it sends anything, then adds on the new ones", async () => {
    const add = vi.fn<(body: unknown) => Promise<void>>(() => Promise.resolve());
    const draw = alone(add);
    press(/^add rule/);
    threshold(screen.getByRole("form"), "9");
    draw({ ...CALLS, legs: CALLS.legs.map((l, i) => (i === 0 ? { ...l, qty: 3 } : l)) });
    press("add");
    expect(screen.getByRole("alert").textContent).toBe("its quantities changed while this was open: check the threshold, then add again");
    expect(add).not.toHaveBeenCalled();
    press("add");
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect((add.mock.calls[0]![0] as { spreads: { legs: { qty?: number }[] }[] }).spreads[0]!.legs.map((l) => l.qty)).toEqual([3, undefined]);
  });

  it("tells the eye it was added where no line of its own comes", async () => {
    const draw = alone(() => Promise.resolve());
    press(/^add rule/);
    threshold(screen.getByRole("form"), "9");
    press("add");
    const said = await screen.findByText("rule added: it is listed here once the page is read again");
    expect(said.className).toBe("nx-meta");
    // its line comes, and it is deleted later: the words do not come back
    draw(CALLS, undefined, ["r", "new"]);
    expect(said.className).toBe("sr-only");
    draw(CALLS, undefined, ["r"]);
    expect(said.className).toBe("sr-only");
  });

  it("draws, before and after, that a rule on a contract held twice goes to neither", async () => {
    const draw = alone(() => Promise.resolve());
    draw(CALLS, [CALLS, { ...CALLS, id: "h-roll", name: "1218_roll" }]);
    press(/^add rule/);
    expect(screen.getByText(/also in 1218_roll, so a rule on this is linked to neither holding/)).toBeTruthy();
    threshold(screen.getByRole("form"), "9");
    press("add");
    expect(await screen.findByText(/^rule added: .*linked to neither holding/)).toBeTruthy();
  });

  it("says a change of link once and then adds it, though the page never comes to draw it", async () => {
    const add = vi.fn<(body: unknown) => Promise<void>>(() => Promise.resolve());
    const roll = { ...CALLS, id: "h-roll", name: "1218_roll", legs: [CALLS.legs[0]!] };
    const stored = [CALLS, roll].map((h) => ({ ...h, closed_on: null, unreadable: null })) as unknown as Recorded[];
    alone(add, { readHoldings: () => Promise.resolve(stored) });
    press(/^add rule/);
    threshold(screen.getByRole("form"), "9");
    press("add");
    expect((await screen.findByRole("alert")).textContent).toContain("C7300 is also in 1218_roll");
    expect(add).not.toHaveBeenCalled();
    press("add");
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
  });

  it("takes its refusal with it once the page is read again and has the links it had, never having drawn the change", async () => {
    const add = vi.fn<(body: unknown) => Promise<void>>(() => Promise.resolve());
    const roll = { ...CALLS, id: "h-roll", name: "1218_roll", legs: [CALLS.legs[0]!] };
    const stored = [CALLS, roll].map((h) => ({ ...h, closed_on: null, unreadable: null })) as unknown as Recorded[];
    const draw = alone(add, { readHoldings: () => Promise.resolve(stored) });
    press(/^add rule/);
    threshold(screen.getByRole("form"), "9");
    press("add");
    expect((await screen.findByRole("alert")).textContent).toContain("C7300 is also in 1218_roll");
    // the roll deleted and the page read, then the roll recorded again
    draw(CALLS, [CALLS]);
    expect(screen.queryByRole("alert")).toBeNull();
    press("add");
    expect((await screen.findByRole("alert")).textContent).toContain("C7300 is also in 1218_roll");
    expect(add).not.toHaveBeenCalled();
  });

  it("sends nothing where the service does not answer the reading, and can be pressed again", async () => {
    const add = vi.fn<(body: unknown) => Promise<void>>(() => Promise.resolve());
    let silent = true;
    alone(add, { readRules: () => (silent ? new Promise(() => undefined) : Promise.resolve([])) });
    press(/^add rule/);
    threshold(screen.getByRole("form"), "9");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => { vi.useRealTimers(); });
    press("add");
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_WAIT_MS - 1); });
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByRole("alert").textContent).toContain("the service did not answer in 8 seconds");
    expect(add).not.toHaveBeenCalled();
    silent = false;
    press("add");
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(add).toHaveBeenCalledTimes(1);
  });
});

describe("a rule that was stored, and the page that could not be read again after it", () => {
  it.each([["does not answer", { monitorsSilent: true }], ["fails", { monitorsFail: true }]] as const)(
    "is said to be added where the service %s the reading, and the form closes", async (_, then) => {
      const reads: Reads = {};
      // taken, and from then on the rules are not served
      const { writes, detail } = await open("desk", "1218_P7150", { spreads: () => { Object.assign(reads, then); return null; } }, [], 0, reads);
      const button = within(detail).getByRole("button", { name: "add rule to 1218_P7150" });
      fireEvent.click(button);
      threshold(within(detail).getByRole("form"), "9");
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-11-10T15:00:00Z") });
      fireEvent.click(within(detail).getByRole("button", { name: "add" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(READ_WAIT_MS); });
      expect(writes.map((w) => w.what)).toEqual(["POST /spreads"]);
      expect(within(detail).queryByRole("form")).toBeNull();
      expect(within(detail).getByText(/^rule added/)).toBeTruthy();
      expect(within(detail).queryByRole("alert")).toBeNull();
      expect(document.activeElement).toBe(button);
    });
});

describe("an \"add\" whose outcome is not known, and one the service refused", () => {
  /** "add" pressed on a watched spread, its detail closed as the request leaves or left open */
  async function pressed(refuse: Refusals, closed: boolean) {
    let leaves = () => undefined as void;
    const now = <A extends unknown[], R>(f?: (...a: A) => R) => f && ((...a: A) => { leaves(); return f(...a); });
    const page = await open("desk", "1218_P7150", { spreads: now(refuse.spreads), spreadsLost: now(refuse.spreadsLost) });
    if (closed) leaves = () => { fireEvent.click(within(page.detail).getByRole("button", { name: /^close/i })); };
    fireEvent.click(within(page.detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    threshold(within(page.detail).getByRole("form"), "9");
    fireEvent.click(within(page.detail).getByRole("button", { name: "add" }));
    return page;
  }
  const LOST = "the service did not answer; add it again only if it is not there";

  it("may have been added where the answer was lost: the form says so, the rules are read again, and it is not sent twice", async () => {
    const { writes, detail } = await pressed({ spreadsLost: () => true }, false);
    const alert = await within(detail).findByRole("alert");
    expect(alert.textContent).toContain(`The rule may have been added, so check the rules: ${LOST}`);
    expect(alert.textContent).not.toContain("othing was added");
    // it was stored, and the list to check has it
    expect(rulesOf(detail)).toBe(2);
    expect(within(detail).getByLabelText<HTMLInputElement>("threshold").value).toBe("9");
    await act(async () => { await new Promise((done) => { setTimeout(done, 20); }); });
    expect(writes).toHaveLength(1);
  });

  it("may have been added where the answer was lost and the rules are not answered after it either: said after 8 seconds", async () => {
    const reads: Reads = {};
    const { writes, detail } = await open("desk", "1218_P7150", { spreadsLost: () => { reads.monitorsSilent = true; return true; } }, [], 0, reads);
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    threshold(within(detail).getByRole("form"), "9");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: new Date("2026-11-10T15:00:00Z") });
    onTestFinished(() => { vi.useRealTimers(); });
    fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_WAIT_MS - 1); });
    expect(writes).toHaveLength(1);
    expect(within(detail).queryByRole("alert")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(within(detail).getByRole("alert").textContent).toContain(`The rule may have been added, so check the rules: ${LOST}`);
    expect(within(detail).getByRole<HTMLButtonElement>("button", { name: "add" }).disabled).toBe(false);
    expect(writes).toHaveLength(1);
  });

  it("is said by the page to be unknown where the detail has closed", async () => {
    const { writes } = await pressed({ spreadsLost: () => true }, true);
    expect(await screen.findByText(`a rule may have been added to 1218_P7150, so check its rules: ${LOST}`)).toBeTruthy();
    expect(screen.queryByText(/nothing was added/)).toBeNull();
    expect(writes).toHaveLength(1);
  });

  it.each([false, true])("may have been added where the service failed (5xx), its detail closed: %s", async (closed) => {
    const { writes } = await pressed({ spreads: () => [500, "the threshold could not be stored: the database is locked"] }, closed);
    const words = closed ? "a rule may have been added to 1218_P7150, so check its rules" : "The rule may have been added, so check the rules";
    expect(await screen.findByText(`${words}: the threshold could not be stored: the database is locked`)).toBeTruthy();
    expect(screen.queryByText(/othing was added/)).toBeNull();
    // by the button, whatever its words name: changing the threshold is not the cure
    if (!closed) expect(screen.getByRole("alert").closest(".nx-mon-field")).toBeNull();
    expect(writes).toHaveLength(1);
  });

  it("was not added where the service refused it (4xx): the page says so, and the form gives its reason", async () => {
    const refuse: Refusals = { spreads: () => [422, "expiry 2026-12-18 is not listed"] };
    await pressed(refuse, true);
    expect(await screen.findByText("nothing was added to 1218_P7150: expiry 2026-12-18 is not listed")).toBeTruthy();
    cleanup();
    const { detail } = await pressed(refuse, false);
    expect((await within(detail).findByRole("alert")).textContent).toBe("expiry 2026-12-18 is not listed");
  });
});

describe("what changed elsewhere while the form was open", () => {
  /** the form open on `name` with a threshold typed; what `reads` is given then, the page has not read */
  async function typed(name: string, detailOf = name, extra: Entry[] = []) {
    const reads: Reads = {};
    const page = await open("desk", detailOf, {}, extra, 0, reads);
    fireEvent.click(within(page.detail).getByRole("button", { name: `add rule to ${name}` }));
    threshold(within(page.detail).getByRole("form"), "9");
    const add = () => fireEvent.click(within(page.detail).getByRole("button", { name: "add" }));
    const says = async () => (await within(page.detail).findByRole("alert")).textContent;
    return { ...page, reads, add, says };
  }
  const body = (w: { body: unknown }) => (w.body as { spreads: { name: string; legs: { qty?: number }[] }[] }).spreads[0]!;

  it("is a watched spread's new name: said, nothing sent, and the next \"add\" goes under it", async () => {
    const { writes, detail, reads, add, says } = await typed("1218_P7150");
    reads.rules = (served) => served.map((m) => (m.id === "w-dec18" ? { ...m, code: "dec-put" } : m));
    reads.quotes = (served) => served.map((q) => (q.id === "w-dec18" ? { ...q, code: "dec-put" } : q));
    add();
    expect(await says()).toBe("Nothing was added: it goes by the name dec-put now. Check the rule, then add again.");
    expect(writes).toEqual([]);
    // the page has read it again, and what was typed is kept
    const form = within(detail).getByRole("form", { name: "adding a rule to dec-put" });
    expect(within(form).getByLabelText<HTMLInputElement>("threshold").value).toBe("9");
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(body(writes[0]!).name).toBe("dec-put");
  });

  it("is a holding's corrected quantity: said, nothing sent, and the next \"add\" is on the new one", async () => {
    const { writes, reads, add, says } = await typed("1218_C7300", "1218_C7300 held");
    const more = (h: Holding) => (h.id === "h-calls" ? { ...h, legs: h.legs.map((l, i) => (i === 0 ? { ...l, qty: 3 } : l)) } : h);
    reads.holdings = (served) => served.map(more);
    add();
    expect(await says()).toBe("Nothing was added: its quantities changed. Check the rule, then add again.");
    expect(writes).toEqual([]);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(body(writes[0]!).legs.map((l) => l.qty)).toEqual([3, undefined]);
  });

  it("is another holding of one of its contracts: said, and the next \"add\" adds it so", async () => {
    const { writes, reads, add, says } = await typed("1218_C7300", "1218_C7300 held");
    reads.holdings = (served) => [...served, { ...CALLS, id: "h-roll", name: "1218_roll", legs: [CALLS.legs[0]!] }];
    add();
    expect(await says()).toMatch(/^Nothing was added: C7300 is also in 1218_roll, so a rule on this is linked to neither holding.* Check the rule, then add again\.$/);
    expect(writes).toEqual([]);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("is a watched spread recorded as held: said by the page, whose row is the holding's now", async () => {
    const HELD = [{ id: "h-new", name: "dec-put held" }];
    const { writes, reads, add } = await typed("1218_P7150");
    reads.rules = (served) => served.map((m) => (m.id === "w-dec18" ? { ...m, positions: HELD } : m));
    add();
    expect(await screen.findByText(/dec-put held has it now\. Its rules are added on the holding\./)).toBeTruthy();
    expect(writes).toEqual([]);
  });

  const KEPT = [
    ["spread", "1218_P7150", "w-dec18", { ...CALLS, id: "h-new", name: "dec-put", strike_date: "2026-12-18", legs: [
      { side: "short", option_type: "PUT", strike: 7150 }, { side: "long", option_type: "PUT", strike: 7100 }] },
    "P7150 and P7100 are held in dec-put, so a rule added here is linked to that holding."],
    ["contract", "20261231 C8000", "w-lone", { ...CALLS, id: "h-new", name: "jan-call", strike_date: "2026-12-31", legs: [
      { side: "short", option_type: "CALL", strike: 8000 }, { side: "long", option_type: "CALL", strike: 8050 }] },
    "C8000 is held in jan-call, so a rule added here is linked to that holding."],
  ] as unknown as [string, string, string, Holding, string][];
  /** recorded as held elsewhere, the watch rule kept beside the holding's own: linked to nothing (#501) */
  const kept = (reads: Reads, id: string, holding: Holding) => {
    reads.holdings = (served) => [...served, holding];
    reads.quotes = (served) => served.map((q) => (q.id === id ? { ...q, held: true, positions: [], scope: null } : q));
  };

  it.each(KEPT)("is a watched %s held elsewhere with its rule kept: said, nothing sent, and the next \"add\" adds it", async (_, name, id, holding, words) => {
    const { writes, reads, add, says } = await typed(name);
    kept(reads, id, holding);
    add();
    expect(await says()).toBe(`Nothing was added: ${words} Check the rule, then add again.`);
    expect(writes).toEqual([]);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it.each(KEPT)("is not that a watched %s was held already: the form says so as it opens, and the first \"add\" adds it", async (_, name, id, holding, words) => {
    const reads: Reads = {};
    kept(reads, id, holding);
    const { writes, detail } = await open("desk", name, {}, [], 0, reads);
    fireEvent.click(within(detail).getByRole("button", { name: `add rule to ${name}` }));
    expect(await within(detail).findByText(words)).toBeTruthy();
    threshold(within(detail).getByRole("form"), "9");
    fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(within(detail).queryByRole("alert")).toBeNull();
  });

  it.each([
    ["closed", { closed_on: "2026-11-09" }],
    ["unreadable", { unreadable: "its legs cannot be read" }],
  ])("is not a holding of a watched spread's contracts that is %s: no note, and the first \"add\" adds it", async (_, over) => {
    const reads: Reads = { holdings: (served) => [...served, { ...KEPT[0]![3], ...over } as Holding] };
    const { writes, detail } = await open("desk", "1218_P7150", {}, [], 0, reads);
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    threshold(within(detail).getByRole("form"), "9");
    expect(within(detail).queryByText(/linked to|not read yet/)).toBeNull();
    fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(within(detail).queryByRole("alert")).toBeNull();
  });

  const [, , , PUT] = KEPT[0]!;
  const ROLL = { ...PUT, id: "h-roll", name: "roll" } as Holding;
  const NEITHER = { ...CALLS, id: "h-roll", name: "1218_roll", legs: [CALLS.legs[0]!] } as Holding;
  const AGAIN = "Check the rule, then add again.";
  /** the form open with `was` held beside the book, then `is` in its place, which the page has not read:
   *  what is said to the first "add", with nothing sent, and the second sends */
  async function relinked(name: string, detailOf: string, was: Holding[], is: Holding[], drawn: string | null) {
    const reads: Reads = { holdings: (served) => [...served, ...was] };
    const { writes, detail } = await open("desk", detailOf, {}, [], 0, reads);
    fireEvent.click(within(detail).getByRole("button", { name: `add rule to ${name}` }));
    if (drawn !== null) expect(await within(detail).findByText(drawn, { exact: false })).toBeTruthy();
    threshold(within(detail).getByRole("form"), "9");
    reads.holdings = (served) => [...served, ...is];
    const add = () => fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    add();
    const said = (await within(detail).findByRole("alert")).textContent;
    expect(writes).toEqual([]);
    // the page has read it again: the form no longer says what stopped being true
    if (drawn !== null) expect(within(detail).queryByText(drawn, { exact: false })).toBeNull();
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
    return said;
  }

  it.each(KEPT)("is the holding a rule on a watched %s was to be linked to closed: said, and the next \"add\" adds it", async (_, name, _id, holding) => {
    const words = name === "1218_P7150" ? "P7150 and P7100 are" : "C8000 is";
    expect(await relinked(name, name, [holding], [{ ...holding, closed_on: "2026-11-09" } as Holding], `held in ${holding.name}`))
      .toBe(`Nothing was added: ${words} in no holding now, so a rule added here is linked to none. ${AGAIN}`);
  });

  it("is a second holding of the same contracts, which takes the link away: said, and the next \"add\" adds it", async () => {
    expect(await relinked("1218_P7150", "1218_P7150", [PUT], [PUT, ROLL], "are held in dec-put"))
      .toBe(`Nothing was added: P7150 and P7100 are held more than once now, in dec-put and roll, so a rule added here is linked to no holding. ${AGAIN}`);
  });

  it("is one of two holdings of the same contracts closed, which gives the link to the other", async () => {
    expect(await relinked("1218_P7150", "1218_P7150", [PUT, ROLL], [ROLL], null))
      .toBe(`Nothing was added: P7150 and P7100 are held in roll, so a rule added here is linked to that holding. ${AGAIN}`);
  });

  it("is the holding it shares a contract with closed, which gives a rule on it back its link", async () => {
    expect(await relinked("1218_C7300", "1218_C7300 held", [NEITHER], [{ ...NEITHER, closed_on: "2026-11-09" } as Holding], "linked to neither holding"))
      .toBe(`Nothing was added: C7300 and C7350 are in no other holding now, so a rule on this is linked to this holding. ${AGAIN}`);
  });

  it("is told against what was last said, where the page could not be read again after it", async () => {
    const reads: Reads = { holdings: (served) => [...served, PUT] };
    const { writes, detail } = await open("desk", "1218_P7150", {}, [], 0, reads);
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    threshold(within(detail).getByRole("form"), "9");
    const add = () => fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    reads.valuesFail = true;
    reads.holdings = (served) => served;
    add();
    expect(await within(detail).findByText(/are in no holding now/)).toBeTruthy();
    // held again meanwhile, as the form first had it: not what was said last
    reads.holdings = (served) => [...served, PUT];
    add();
    expect(await within(detail).findByText(/^Nothing was added: P7150 and P7100 are held in dec-put/)).toBeTruthy();
    expect(writes).toEqual([]);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  /** the form open on `name` with a threshold typed, `was` held beside the book as the page has it */
  async function opened(name: string, detailOf: string, was: Holding[], refuse: Refusals = {}) {
    const reads: Reads = { holdings: (served) => [...served, ...was] };
    const { writes, detail } = await open("desk", detailOf, refuse, [], 0, reads);
    const form = () => {
      fireEvent.click(within(detail).getByRole("button", { name: `add rule to ${name}` }));
      threshold(within(detail).getByRole("form"), "9");
    };
    form();
    return {
      reads, writes, form, alert: () => within(detail).queryByRole("alert"),
      add: () => fireEvent.click(within(detail).getByRole("button", { name: "add" })),
      cancel: () => fireEvent.click(within(detail).getByRole("button", { name: "cancel" })),
      says: async (words: string) => { await waitFor(() => expect(within(detail).getByRole("alert").textContent).toBe(`Nothing was added: ${words} ${AGAIN}`)); },
      /** the page read again, and what the form then says of its contracts, null for nothing */
      refreshed: async (note: RegExp | null) => {
        fireEvent.click(screen.getByRole("button", { name: "refresh now" }));
        await waitFor(() => {
          const drawn = detail.querySelector(".nx-rules-new > .nx-meta")?.textContent ?? null;
          if (note === null) expect(drawn).toBeNull(); else expect(drawn).toMatch(note);
        });
      },
    };
  }
  const NONE = "P7150 and P7100 are in no holding now, so a rule added here is linked to none.";
  const UNREAD = /^The holdings' values are not read yet/;

  it.each([
    ["watched spread", "1218_P7150", "1218_P7150", PUT, /linked to that holding/, NONE],
    ["holding", "1218_C7300", "1218_C7300 held", NEITHER, /linked to neither holding/,
      "C7300 and C7350 are in no other holding now, so a rule on this is linked to this holding."],
  ] as const)("is told of a %s against what the form last knew, its note gone as the values failed", async (_, name, detailOf, held, note, words) => {
    const { reads, writes, add, says, refreshed } = await opened(name, detailOf, [held]);
    await refreshed(note);
    reads.valuesFail = true;
    await refreshed(UNREAD);
    reads.holdings = (served) => [...served, { ...held, closed_on: "2026-11-09" } as Holding];
    add();
    await says(words);
    expect(writes).toEqual([]);
    // the values failing still: the same change is not said twice
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("takes its refusal with it once the page draws other links, and the next \"add\" is judged by those", async () => {
    const { reads, writes, add, says, refreshed, alert } = await opened("1218_P7150", "1218_P7150", [PUT]);
    reads.holdings = (served) => [...served, ROLL];
    add();
    const roll = "P7150 and P7100 are held in roll, so a rule added here is linked to that holding.";
    await says(roll);
    // the values failing draw no links at all: what was said stands
    reads.valuesFail = true;
    await refreshed(UNREAD);
    await says(roll);
    reads.valuesFail = false;
    reads.holdings = (served) => served;
    await refreshed(null);
    expect(alert()).toBeNull();
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("is said again where it was undone, the page read, and made again (#558)", async () => {
    const { reads, writes, add, says, refreshed, alert } = await opened("1218_P7150", "1218_P7150", [PUT]);
    reads.holdings = (served) => served;
    add();
    await says(NONE);
    reads.holdings = (served) => [...served, PUT];
    await refreshed(/held in dec-put/);
    // the note says which holding it goes to, and nothing beside it says none
    expect(alert()).toBeNull();
    reads.holdings = (served) => served;
    add();
    await says(NONE);
    expect(writes).toEqual([]);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("keeps a refusal that is not about the links, whatever links the page draws", async () => {
    const { reads, add, says, refreshed, alert } = await opened("1218_P7150", "1218_P7150", [PUT], { spreads: () => [422, "expiry 2026-12-18 is not listed"] });
    reads.holdings = (served) => served;
    add();
    await says(NONE);
    add();
    await waitFor(() => expect(alert()?.textContent).toBe("expiry 2026-12-18 is not listed"));
    reads.holdings = (served) => [...served, PUT];
    await refreshed(/held in dec-put/);
    expect(alert()?.textContent).toBe("expiry 2026-12-18 is not listed");
  });

  it("is judged by what the page has as the form opens again, and not by what the last one was told", async () => {
    const { reads, writes, form, add, says, cancel, refreshed } = await opened("1218_P7150", "1218_P7150", [PUT]);
    reads.holdings = (served) => served;
    add();
    await says(NONE);
    cancel();
    reads.holdings = (served) => [...served, PUT];
    form();
    await refreshed(/held in dec-put/);
    cancel();
    form();
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("is not what an earlier form knew, where this one opened with the values not read", async () => {
    const { reads, writes, form, add, cancel, refreshed } = await opened("1218_P7150", "1218_P7150", [PUT]);
    reads.valuesFail = true;
    await refreshed(UNREAD);
    cancel();
    reads.holdings = (served) => served;
    form();
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("is not what an earlier form was told, where the values have not been read since", async () => {
    const { reads, writes, form, add, says, cancel } = await opened("1218_P7150", "1218_P7150", []);
    reads.valuesFail = true;
    reads.holdings = (served) => [...served, PUT];
    add();
    await says("P7150 and P7100 are held in dec-put, so a rule added here is linked to that holding.");
    cancel();
    reads.holdings = (served) => served;
    form();
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("is told against values first read while the form was open, and not read since", async () => {
    const { reads, writes, form, add, says, cancel, refreshed } = await opened("1218_P7150", "1218_P7150", [PUT]);
    reads.valuesFail = true;
    await refreshed(UNREAD);
    cancel();
    // this form opens knowing nothing, learns the link, and loses the values again
    form();
    reads.valuesFail = false;
    await refreshed(/linked to that holding/);
    reads.valuesFail = true;
    await refreshed(UNREAD);
    reads.holdings = (served) => served;
    add();
    await says(NONE);
    expect(writes).toEqual([]);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("is said once where the values fail as the page is read again after it", async () => {
    const { reads, writes, add, says, refreshed } = await opened("1218_P7150", "1218_P7150", [PUT]);
    reads.holdings = (served) => served;
    reads.valuesFail = true;
    add();
    await says(NONE);
    await refreshed(UNREAD);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("is not that the values had not been read as the form opened, where nothing holds its contracts", async () => {
    const reads: Reads = { valuesFail: true };
    const { writes, detail } = await open("desk", "1218_P7150", {}, [], 0, reads);
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    expect(within(detail).getByText(/^The holdings' values/)).toBeTruthy();
    threshold(within(detail).getByRole("form"), "9");
    fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(within(detail).queryByRole("alert")).toBeNull();
  });

  it("is a holding of its contracts, found where the values had not been read as the form opened", async () => {
    const reads: Reads = { valuesFail: true, holdings: (served) => [...served, PUT] };
    const { writes, detail } = await open("desk", "1218_P7150", {}, [], 0, reads);
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_P7150" }));
    threshold(within(detail).getByRole("form"), "9");
    const add = () => fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    add();
    expect((await within(detail).findByRole("alert")).textContent).toContain("Nothing was added: P7150 and P7100 are held in dec-put");
    expect(writes).toEqual([]);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("is not a contract of a watched spread in two holdings, which a new rule is linked to neither of", async () => {
    const { writes, reads, add } = await typed("1218_P7150");
    const holding = KEPT[0]![3];
    reads.holdings = (served) => [...served, holding, { ...holding, id: "h-roll", name: "roll" }];
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it("cannot be told of a watched row where the holdings are not served: nothing is sent", async () => {
    const { writes, reads, add, says } = await typed("1218_P7150");
    reads.positionsFail = true;
    add();
    expect(await says()).toContain("Nothing was added: the holdings could not be read, so what changed elsewhere could not be checked: the service failed (503)");
    expect(writes).toEqual([]);
  });

  it.each([
    ["closed", (h: Holding) => [{ ...h, closed_on: "2026-11-09" }], "the holding was closed"],
    ["deleted", () => [], "the holding was deleted"],
  ])("is the holding %s: nothing is added to it, and the page says so", async (_, then, words) => {
    const { writes, reads, add } = await typed("1218_C7300", "1218_C7300 held");
    reads.holdings = (served) => served.flatMap((h) => (h.id === "h-calls" ? then(h) as Holding[] : [h]));
    add();
    expect(await screen.findByText(new RegExp(`(Nothing was added|nothing was added to 1218_C7300): ${words}`))).toBeTruthy();
    expect(writes).toEqual([]);
  });

  it("is a watched spread's rule deleted: nothing is added in its place", async () => {
    const { writes, reads, add } = await typed("1218_P7150");
    reads.rules = (served) => served.filter((m) => m.id !== "w-dec18");
    reads.quotes = (served) => served.filter((q) => q.id !== "w-dec18");
    add();
    expect(await screen.findByText(/nothing was added to 1218_P7150: its rule was deleted/)).toBeTruthy();
    expect(writes).toEqual([]);
  });

  it("cannot be told where the rules or the holdings are not served: it says which, and nothing is sent", async () => {
    for (const [fail, which] of [[{ monitorsFail: true }, "rules"], [{ positionsFail: true }, "holdings"]] as const) {
      const { writes, reads, add, says } = await typed("1218_C7300", "1218_C7300 held");
      Object.assign(reads, fail);
      add();
      expect(await says()).toContain(`Nothing was added: the ${which} could not be read, so what changed elsewhere could not be checked: the service failed (503)`);
      expect(writes).toEqual([]);
      cleanup();
    }
  });

  it("is not that a holding's values had not been read, where no other has its contracts: \"add\" adds it", async () => {
    const reads: Reads = {};
    const { writes, detail } = await open("desk", "1218_C7300 held", {}, [], 0, reads);
    reads.valuesFail = true;
    fireEvent.click(screen.getByRole("button", { name: "refresh now" }));
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_C7300" }));
    expect(await within(detail).findByText(/^The holdings' values/)).toBeTruthy();
    threshold(within(detail).getByRole("form"), "9");
    fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(within(detail).queryByRole("alert")).toBeNull();
  });

  it("is not known of a holding whose values could not be read: the form says so, and \"add\" looks", async () => {
    const reads: Reads = {};
    const { writes, detail } = await open("desk", "1218_C7300 held", {}, [], 0, reads);
    reads.valuesFail = true;
    fireEvent.click(screen.getByRole("button", { name: "refresh now" }));
    // the holding open is kept, from the last valuation that answered (`kept.ts`)
    await waitFor(() => expect(within(detail).getByRole("button", { name: "add rule to 1218_C7300" })).toBeTruthy());
    fireEvent.click(within(detail).getByRole("button", { name: "add rule to 1218_C7300" }));
    expect(await within(detail).findByText(/^The holdings' values are not read yet, so whether another holding/)).toBeTruthy();
    reads.holdings = (served) => [...served, { ...CALLS, id: "h-roll", name: "1218_roll", legs: [CALLS.legs[0]!] }];
    threshold(within(detail).getByRole("form"), "9");
    const add = () => fireEvent.click(within(detail).getByRole("button", { name: "add" }));
    add();
    expect((await within(detail).findByRole("alert")).textContent).toContain("C7300 is also in 1218_roll");
    expect(writes).toEqual([]);
    add();
    await waitFor(() => expect(writes).toHaveLength(1));
  });
});
