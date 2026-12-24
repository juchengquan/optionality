/** The add form's one-contract choice (#331): what it posts to `POST /spreads` — a spread of one
 *  leg and the Monitor naming it — where a refusal is said, what privacy hides, what it says it will
 *  replace, and that a save in flight cannot be sent twice. What the route then DOES with the body
 *  (the linking, what it keeps and attaches) is held by its door scenarios; that the form FITS, on the desk and
 *  the phone, and that a held one reaches the holdings, is the browser suite's. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SpreadsIn } from "backend/schemas";
import { AddSpread } from "../AddSpread";
import type { Monitor } from "../shared/api";
import { ruleField } from "../needs";
import { directionButton, setDirection } from "../testing/direction";

/** Every request, as `METHOD path` with its parsed body. */
let asked: { what: string; body: unknown }[] = [];
/** How `POST /spreads` is answered; a promise left pending holds a save in flight. */
let answer: { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;
const PAYOFF = {
  at_strikes: [{ spx: 7150, pnl: 2.4 }], slope_below: -1, slope_above: 0, breakevens: [7147.6],
  max_profit: 2.4, max_loss: null,
};
const ADDED = {
  positions: [], monitors: [{ id: "m9", code: "US.SPXW261218P7150000", field: "option_delta" }],
};

beforeEach(() => {
  asked = [];
  answer = { status: 201, body: ADDED };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api/, "");
    const what = `${init?.method ?? "GET"} ${path}`;
    asked.push({ what, body: init?.body ? JSON.parse(String(init.body)) : null });
    // every route this form calls, answered explicitly; anything else is a 404 in the error shape
    const a = what === "POST /positions/payoff" ? { status: 200, body: PAYOFF }
      : what === "POST /spreads" ? await answer
        : { status: 404, body: { detail: `${what} is not served here` } };
    return { ok: a.status < 400, status: a.status, json: () => Promise.resolve(a.body) };
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 09:30 on 11 November in Singapore, which is still the evening of the 10th in New York. */
const SGT_MORNING = new Date("2026-11-11T01:30:00Z");

function open(over: { privacy?: boolean; monitors?: Monitor[] } = {}) {
  const onSaved = vi.fn();
  render(<AddSpread privacy={over.privacy ?? false} spx={null} spxReason="no batch yet" onSaved={onSaved}
                    monitors={over.monitors ?? []} holdings={[]} onCancel={() => undefined} now={SGT_MORNING} />);
  fireEvent.click(screen.getByRole("button", { name: "contract" }));
  return { form: screen.getByRole("form", { name: "add one contract" }), onSaved };
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const posted = () => asked.filter((a) => a.what === "POST /spreads").map((a) => a.body);
const writes = () => asked.filter((a) => a.what !== "POST /positions/payoff");

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const line = (name: "price" | "delta") => screen.getByRole("switch", { name: `${name} rule` });
const isOn = (name: "price" | "delta") => line(name).getAttribute("aria-checked") === "true";
const shown = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

/** A put at 7150 on the 18 December expiry, its delta alone watched, at 0.15. */
function enterPut() {
  type("expiry", "2026-12-18");
  type("strike", "7150");
  if (isOn("price")) fireEvent.click(line("price"));
  type("delta threshold", "0.15");
}

/** One rule added with "+ rule", by its place among those added; what is not given stays as it starts. */
function addRule(n: number, r: { field?: string; compare?: string; way?: "above" | "below"; at?: string }) {
  press("add a rule");
  if (r.field) type(`added rule ${n} what it watches`, r.field);
  if (r.compare) type(`added rule ${n} compare`, r.compare);
  if (r.way) setDirection(document.body, r.way, `added rule ${n} direction`);
  if (r.at) type(`added rule ${n} threshold`, r.at);
}

function hold() {
  const opened = open();
  fireEvent.click(screen.getByRole("button", { name: "I hold it" }));
  enterPut();
  return opened;
}

const RULE = { option_type: "PUT", strike: 7150, field: "option_delta", threshold: 0.15, direction: "above", compare: "abs" };

describe("choosing what to add", () => {
  it("starts on a spread, and one contract is one press away, in the same form's place", () => {
    render(<AddSpread privacy={false} spx={null} spxReason={null} onSaved={vi.fn()} monitors={[]} holdings={[]}
                      onCancel={() => undefined} now={SGT_MORNING} />);
    expect(screen.getByRole("form", { name: "add a spread" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "put spread" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "contract" }));
    expect(screen.queryByRole("form", { name: "add a spread" })).toBeNull();
    expect(screen.getByRole("form", { name: "add one contract" })).toBeTruthy();
  });

  it("keeps each draft when switching back and forth", () => {
    render(<AddSpread privacy={false} spx={null} spxReason={null} onSaved={vi.fn()} monitors={[]} holdings={[]}
                      onCancel={() => undefined} now={SGT_MORNING} />);
    type("spread 1, leg 1 strike", "7150");
    fireEvent.click(screen.getByRole("button", { name: "contract" }));
    type("strike", "6800");
    fireEvent.click(screen.getByRole("button", { name: "put spread" }));
    expect((screen.getByLabelText("spread 1, leg 1 strike") as HTMLInputElement).value).toBe("7150");
    fireEvent.click(screen.getByRole("button", { name: "contract" }));
    expect((screen.getByLabelText("strike") as HTMLInputElement).value).toBe("6800");
  });
});

describe("the expiry's label", () => {
  it("says how far the expiry is on its label, counted from New York's day as the book's headings are, and nothing until there is one ahead (2026-12-24)", () => {
    // it is already the 11th in Singapore, whose count would be a day short of each of these
    open();
    const box = screen.getByLabelText("expiry");
    const label = () => box.closest("label")!.textContent;
    expect(label()).toBe("expiry");
    expect(box.getAttribute("aria-describedby")).toBeNull();
    for (const watched of [false, true]) {
      if (watched) fireEvent.click(screen.getByRole("button", { name: "Watch it" }));
      for (const [day, words] of [["2026-12-18", "expiry · 38 DTE"], ["2026-11-11", "expiry · 1 DTE"], ["2026-11-10", "expiry · 0 DTE"],
        ["2026-11-09", "expiry"], ["0002-12-18", "expiry"], ["", "expiry"]] as const) {
        type("expiry", day);
        expect(label(), day).toBe(words);
      }
    }
    // the box is still called "expiry" and nothing more; the count is its description
    type("expiry", "2026-12-18");
    expect(box.getAttribute("aria-label")).toBe("expiry");
    expect(document.getElementById(box.getAttribute("aria-describedby")!)!.textContent).toBe("38 DTE");
  });
});

describe("a save in flight", () => {
  it("cannot be sent twice: the button and the choice of form are both held until it answers", async () => {
    let release!: (a: { status: number; body: unknown }) => void;
    answer = new Promise((r) => { release = r; });
    const { onSaved } = open();
    enterPut();
    fireEvent.click(screen.getByRole("button", { name: "Watch it + 1 rule" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    const save = screen.getByRole("button", { name: "saving…" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    for (const name of ["put spread", "contract"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    // a switch to the spread form and back would mount a fresh button that saves again
    fireEvent.click(screen.getByRole("button", { name: "put spread" }));
    expect(screen.getByRole("form", { name: "add one contract" })).toBeTruthy();
    fireEvent.click(save);
    expect(posted()).toHaveLength(1);
    release({ status: 201, body: ADDED });
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(posted()).toHaveLength(1);
  });

  it("is held in the spread form too", async () => {
    answer = new Promise(() => undefined);
    render(<AddSpread privacy={false} spx={null} spxReason={null} onSaved={vi.fn()} monitors={[]} holdings={[]}
                      onCancel={() => undefined} now={SGT_MORNING} />);
    fireEvent.click(screen.getByRole("button", { name: "I hold it" }));
    type("expiry", "2026-12-18");
    type("spread 1, leg 1 strike", "7150");
    type("spread 1, leg 2 strike", "7100");
    type("spread 1 entry", "1.50");
    fireEvent.click(screen.getByRole("button", { name: /^Record/ }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect((screen.getByRole("button", { name: "contract" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("a watched contract", () => {
  it("posts one spread of one leg, watched, with the one Monitor naming it", async () => {
    const { onSaved } = open();
    enterPut();
    fireEvent.click(screen.getByRole("button", { name: "Watch it + 1 rule" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(writes().map((a) => a.what)).toEqual(["POST /spreads"]);
    expect(SpreadsIn.safeParse(posted()[0]).success).toBe(true);
    expect(posted()[0]).toEqual({
      strike_date: "2026-12-18",
      spreads: [{
        name: "20261218_P7150", held: false, legs: [{ side: "short", option_type: "PUT", strike: 7150 }], monitors: [RULE],
      }],
    });
    expect(onSaved.mock.calls[0]![0]).toEqual(ADDED);
  });

  it("posts the field, type, direction and compare chosen — a call's vega, signed, below", async () => {
    const { onSaved } = open();
    enterPut();
    press("type: PUT — change");
    fireEvent.click(line("delta"));
    addRule(1, { field: "option_vega", compare: "signed", way: "below", at: "-0.5" });
    fireEvent.click(screen.getByRole("button", { name: "Watch it + 1 rule" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const spread = (posted()[0] as { spreads: { legs: unknown[]; monitors: unknown[] }[] }).spreads[0]!;
    expect(spread.legs).toEqual([{ side: "short", option_type: "CALL", strike: 7150 }]);
    expect(spread.monitors).toEqual([
      { option_type: "CALL", strike: 7150, field: "option_vega", threshold: -0.5, direction: "below", compare: "signed" },
    ]);
  });

  it("posts a contract's value at or below, as its button says, and says it so (#405)", async () => {
    const { onSaved } = open();
    enterPut();
    fireEvent.click(line("delta"));
    fireEvent.click(line("price"));
    setDirection(document.body, "below", "price direction");
    type("price threshold", "0.50");
    expect(screen.getByTestId("contract-draft").textContent).toMatch(/≤ 0\.50$/);
    fireEvent.click(screen.getByRole("button", { name: "Watch it + 1 rule" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect((posted()[0] as { spreads: { monitors: unknown[] }[] }).spreads[0]!.monitors).toEqual([
      { option_type: "PUT", strike: 7150, field: "mid_price", threshold: 0.5, direction: "below", compare: "abs" },
    ]);
  });

  it("switches the direction off with a held contract's rule, and on again with it", () => {
    hold();
    const off = () => directionButton(document.body, "delta direction").disabled;
    expect(off()).toBe(false);
    fireEvent.click(line("delta"));
    expect(off()).toBe(true);
    fireEvent.click(line("delta"));
    expect(off()).toBe(false);
  });

  it("offers each of the six fields in the box's own words, its value first, and starts on one no line watches (#405)", () => {
    open();
    press("add a rule");
    const box = screen.getByLabelText("added rule 1 what it watches") as HTMLSelectElement;
    expect(box.value).toBe("option_implied_volatility");
    expect([...box.options].map((o) => [o.value, o.textContent])).toEqual([
      "mid_price", "option_delta", "option_implied_volatility", "option_theta", "option_vega", "option_gamma",
    ].map((f) => [f, ruleField(f)]));
  });

  it("says every rule whole, in words, to a reader as it is typed: the lines draw each in pieces", () => {
    open();
    enterPut();
    addRule(1, { field: "option_theta", compare: "signed", way: "below", at: "-1.5" });
    const draft = screen.getByTestId("contract-draft");
    expect(draft.classList.contains("sr-only")).toBe(true);
    expect(draft.getAttribute("aria-live")).toBe("polite");
    expect([...draft.children].map((p) => p.textContent)).toEqual(["7150 put |Δ| ≥ 0.15", "7150 put Θ ≤ -1.5"]);
  });

  it("says a signed threshold of 0 beside the box as it is typed, and sends nothing", () => {
    const { form } = open();
    enterPut();
    fireEvent.click(line("delta"));
    addRule(1, { compare: "signed", at: "0" });
    const box = screen.getByLabelText("added rule 1 threshold");
    expect(box.getAttribute("aria-invalid")).toBe("true");
    const note = document.getElementById(box.getAttribute("aria-describedby")!)!;
    expect(note.textContent).toBe("a signed threshold is never exactly 0: use e.g. ±0.01");
    fireEvent.click(within(form).getByRole("button", { name: "Watch it + 1 rule" }));
    expect(writes()).toEqual([]);
  });

  it("is refused with every line off, by its rules: a watched contract with none would record nothing", () => {
    open();
    enterPut();
    fireEvent.click(line("delta"));
    expect(screen.getByTestId("contract-draft").textContent).toBe("no rule");
    press(/^Watch it \+/);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("this contract is watched and has no rule: switch one on");
    expect(screen.getByRole("group", { name: "its rules" }).contains(alert)).toBe(true);
    expect(writes()).toEqual([]);
  });
});

describe("a held contract", () => {
  it("starts Opened on the New York trading day, not the local one", () => {
    hold();
    expect((screen.getByLabelText("opened") as HTMLInputElement).value).toBe("2026-11-10");
  });

  it("posts a one-leg spread, held, with its figures and its Monitor; a long's Entry as paid", async () => {
    const { onSaved } = hold();
    press("side: short — flip");
    type("entry", "5.20");
    type("contracts", "2");
    fireEvent.click(screen.getByRole("button", { name: "Record holding + 1 rule" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(writes().map((a) => a.what)).toEqual(["POST /spreads"]);
    expect(SpreadsIn.safeParse(posted()[0]).success).toBe(true);
    expect(posted()[0]).toEqual({
      strike_date: "2026-12-18",
      spreads: [{
        name: "20261218_P7150", held: true, legs: [{ side: "long", option_type: "PUT", strike: 7150 }],
        entry: -5.2, contracts: 2, opened_at: "2026-11-10", monitors: [RULE],
      }],
    });
  });

  it("records the holding with no rule when its Monitor is switched off", async () => {
    const { onSaved } = hold();
    expect(isOn("delta")).toBe(true);
    fireEvent.click(line("delta"));
    expect(isOn("delta")).toBe(false);
    expect((screen.getByLabelText("delta threshold") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Record holding" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect((posted()[0] as { spreads: { held: boolean; monitors: unknown[] }[] }).spreads[0])
      .toMatchObject({ held: true, monitors: [] });
  });

  it("labels the Entry by the side: received when short, paid when long", () => {
    hold();
    expect(screen.getByText("entry received, per contract")).toBeTruthy();
    press("side: short — flip");
    expect(screen.getByText("entry paid, per contract")).toBeTruthy();
  });

  it("hides the contract count under privacy, with the class that masks it", () => {
    hold();
    expect(screen.getByLabelText("contracts").classList.contains("nx-private")).toBe(false);
    cleanup();
    open({ privacy: true });
    fireEvent.click(screen.getByRole("button", { name: "I hold it" }));
    expect(screen.getByLabelText("contracts").classList.contains("nx-private")).toBe(true);
  });

  it("previews the payoff of the one leg at its Entry, per contract, and says when none is given", async () => {
    hold();
    expect(await screen.findByText("no Entry given, so drawn at 0")).toBeTruthy();
    type("entry", "2.40");
    type("contracts", "3");
    await waitFor(() => expect(asked.filter((a) => a.what === "POST /positions/payoff").at(-1)?.body).toEqual({
      legs: [{ side: "short", option_type: "PUT", strike: 7150 }], entry: 2.4, contracts: 1,
    }));
    await screen.findByRole("group", { name: /payoff at expiry by SPX price/ });
    expect(screen.getByText("at a credit of 2.40")).toBeTruthy();
    // the number alone (the owner, 2026-11-17): points per contract, with no unit after it
    expect(screen.getByText("max profit").nextElementSibling!.textContent).toMatch(/^[+−]\d+\.\d\d$/);
  });

  it("names the watch rule it keeps beside its own, before saving (#501)", () => {
    const watching: Monitor = {
      id: "w1", code: "US.SPXW261218P7150000", strike_date: "2026-12-18", option_type: "PUT", strike: 7150,
      field: "option_delta", threshold: 0.1, direction: "above", compare: "abs", legs: null, enabled: true,
      scope: null, positions: [], disabled_reason: null, triggered: false, last_value: null,
      last_checked_at: null, created_at: null,
    };
    open({ monitors: [watching] });
    enterPut();
    expect(screen.queryByText(/^Kept beside/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "I hold it" }));
    expect(screen.getByText("Kept beside this holding's rules: 7150 put |Δ| ≥ 0.10 — still watch rules.")).toBeTruthy();
  });
});

describe("a refusal", () => {
  it("from the probe is said IN the form, and what was typed is kept", async () => {
    answer = { status: 422, body: { detail: "contract does not exist: US.SPXW261218P7150000 — check strike and expiry" } };
    const { form, onSaved } = open();
    enterPut();
    fireEvent.click(screen.getByRole("button", { name: "Watch it + 1 rule" }));
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).toBe("contract does not exist: US.SPXW261218P7150000 — check strike and expiry");
    expect(onSaved).not.toHaveBeenCalled();
    expect((screen.getByLabelText("strike") as HTMLInputElement).value).toBe("7150");
  });

  it("of a rule already there is said under that rule's own line", async () => {
    answer = { status: 409, body: { detail: "monitor for (US.SPXW261218P7150000, option_delta) already exists: |Δ| ≥ 0.15" } };
    open();
    enterPut();
    fireEvent.click(screen.getByRole("button", { name: "Watch it + 1 rule" }));
    const alert = await screen.findByRole("alert");
    expect(screen.getByLabelText("delta threshold").getAttribute("aria-describedby")).toBe(alert.id);
  });

  it("of a holding's name taken is said beside the name, and one request was all it took", async () => {
    answer = { status: 409, body: { detail: "position '20261218_P7150' already exists" } };
    const { onSaved } = hold();
    fireEvent.click(screen.getByRole("button", { name: /^Record/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("position '20261218_P7150' already exists");
    expect(screen.getByLabelText("name").getAttribute("aria-describedby")).toBe(alert.id);
    expect(writes().map((a) => a.what)).toEqual(["POST /spreads"]);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("of the draft's own is said before asking the service anything", () => {
    const { form } = open();
    type("strike", "7150");
    fireEvent.click(within(form).getByRole("button", { name: "Watch it + 2 rules" }));
    expect(within(form).getByRole("alert").textContent).toBe("type the expiry");
    expect(writes()).toEqual([]);
  });

  it("of an expiry already past, against the New York trading day", () => {
    open();
    enterPut();
    type("expiry", "2026-11-09");
    fireEvent.click(screen.getByRole("button", { name: "Watch it + 1 rule" }));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("that expiry has passed");
    expect(screen.getByLabelText("expiry").getAttribute("aria-describedby")).toBe(alert.id);
    expect(writes()).toEqual([]);
  });

  it("of a date is said under that date's own line, before the next one's", () => {
    hold();
    const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const [expiry, opened] = [screen.getByLabelText("expiry"), screen.getByLabelText("opened")];
    type("expiry", "");
    fireEvent.click(screen.getByRole("button", { name: /^Record/ }));
    let alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("type the expiry");
    expect([follows(expiry, alert), follows(alert, opened)]).toEqual([true, true]);
    type("expiry", "2026-11-13");
    type("opened", "2026-11-14");
    fireEvent.click(screen.getByRole("button", { name: /^Record/ }));
    alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Opened is after the expiry");
    expect([follows(opened, alert), follows(alert, screen.getByLabelText("strike"))]).toEqual([true, true]);
  });

  it("of an Opened after the expiry is said beside Opened", () => {
    hold();
    type("expiry", "2026-11-13");
    type("opened", "2026-11-14");
    fireEvent.click(screen.getByRole("button", { name: /^Record/ }));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Opened is after the expiry");
    expect(screen.getByLabelText("opened").getAttribute("aria-describedby")).toBe(alert.id);
    expect(writes()).toEqual([]);
  });
});

describe("switching Watch and Hold (#408)", () => {
  const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
  const toWatch = () => fireEvent.click(screen.getByRole("button", { name: "Watch it" }));
  const toHold = () => fireEvent.click(screen.getByRole("button", { name: "I hold it" }));

  it("loses nothing typed, either way, any number of times — and posts all of it", async () => {
    const { onSaved } = open();
    type("expiry", "2026-12-18");
    press("type: PUT — change");
    type("strike", "7700");
    fireEvent.click(line("price"));
    fireEvent.click(line("delta"));
    addRule(1, { field: "option_theta", compare: "signed", way: "below", at: "-0.5" });

    toHold();
    type("opened", "2026-11-09");
    press("side: short — flip");
    type("entry", "4.20");
    type("contracts", "2");
    type("name", "my call");

    for (let i = 0; i < 3; i += 1) {
      toWatch();
      expect([value("expiry"), value("strike"), value("added rule 1 what it watches"), value("added rule 1 compare"), value("added rule 1 threshold")])
        .toEqual(["2026-12-18", "7700", "option_theta", "signed", "-0.5"]);
      expect(screen.getByRole("button", { name: "type: CALL — change" })).toBeTruthy();
      expect(directionButton(document.body, "added rule 1 direction").textContent).toBe("≤");
      expect([isOn("price"), isOn("delta")]).toEqual([false, false]);
      expect(screen.queryByLabelText("entry")).toBeNull();
      toHold();
      expect([value("opened"), value("entry"), value("contracts"), value("name")])
        .toEqual(["2026-11-09", "4.20", "2", "my call"]);
      expect(screen.getByRole("button", { name: "side: long — flip" })).toBeTruthy();
      expect(value("added rule 1 threshold")).toBe("-0.5");
    }

    fireEvent.click(screen.getByRole("button", { name: "Record holding + 1 rule" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const body = posted()[0];
    expect(SpreadsIn.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      strike_date: "2026-12-18",
      spreads: [{
        name: "my call", held: true, legs: [{ side: "long", option_type: "CALL", strike: 7700 }],
        entry: -4.2, contracts: 2, opened_at: "2026-11-09",
        monitors: [{ option_type: "CALL", strike: 7700, field: "option_theta", threshold: -0.5, direction: "below", compare: "signed" }],
      }],
    });
  });
});

describe("nothing said twice (2026-11-16)", () => {
  it("writes each rule of the draft ONCE in words, for a reader", () => {
    const { form } = open();
    fireEvent.click(screen.getByRole("button", { name: "Watch it" }));
    const said = screen.getByTestId("contract-draft");
    expect([...said.children].map((p) => p.textContent)).toEqual(["… put price ≥ …", "… put |Δ| ≥ …"]);
    enterPut();
    expect(said.textContent).toBe("7150 put |Δ| ≥ 0.15");
    expect(form.textContent!.split("7150 put |Δ| ≥ 0.15")).toHaveLength(2);
  });

  it("says nothing under a watched contract that Watch it already says, and keeps the one footer", () => {
    const { form } = open();
    fireEvent.click(screen.getByRole("button", { name: "Watch it" }));
    expect(form.textContent).not.toContain("records no holding");
    expect(form.textContent).toContain("One save makes all of it, or none of it if anything is refused.");
  });

  it("says a held contract's rule once: no line beside its switch repeating the sentence", () => {
    const { form } = hold();
    expect(form.textContent).not.toContain("a rule on this contract");
    // the switch says what it switches, drawn and to a reader (review of #415), where "on" alone did not
    const toggle = line("delta");
    expect(toggle.textContent).toBe("on");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.textContent).toBe("off");
    expect(screen.getByTestId("contract-draft").textContent).toBe("no rule: the holding alone");
    // said once, in the one line that says it
    expect(form.textContent!.split("no rule")).toHaveLength(2);
  });

  it("writes the side as − and +, named short and long, the word in its tooltip", () => {
    hold();
    const side = () => screen.getByRole("button", { name: /^side: / });
    expect([side().textContent, side().title, side().getAttribute("aria-label")]).toEqual(["\u2212", "short", "side: short — flip"]);
    fireEvent.click(side());
    expect([side().textContent, side().title, side().getAttribute("aria-label")]).toEqual(["+", "long", "side: long — flip"]);
  });

  it("says only \"type the strike\" under the payoff's own heading", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "I hold it" }));
    expect(screen.getByText("type the strike")).toBeTruthy();
  });
});

describe("one contract as a spread of one leg (the owner, 2026-12-24)", () => {
  const put = (field: string, direction: string, threshold: number, compare = "abs") =>
    ({ option_type: "PUT", strike: 7150, field, threshold, direction, compare });
  const saved = async () => {
    await waitFor(() => expect(posted()).toHaveLength(1));
    return (posted()[0] as { spreads: { monitors: unknown[] }[] }).spreads[0]!.monitors;
  };
  const added = () => screen.queryAllByLabelText(/^added rule \d+ what it watches$/).length;
  /** what is said about a box: the element it is described by */
  const about = (label: string) => document.getElementById(screen.getByLabelText(label).getAttribute("aria-describedby") ?? "");

  it("has the spread's leg row: no side until it is held, no quantity, its strike's own placeholder", () => {
    open();
    const row = () => screen.getByLabelText("strike").closest("li.nx-add-leg")!;
    const names = () => [...row().querySelectorAll("button, input")].map((el) => el.getAttribute("aria-label"));
    expect(names()).toEqual(["type: PUT — change", "strike"]);
    expect((screen.getByLabelText("strike") as HTMLInputElement).placeholder).toBe("strike");
    press("I hold it");
    expect(names()).toEqual(["side: short — flip", "type: PUT — change", "strike"]);
  });

  it("watched, starts with both lines on and blank, each asked for by its own box, then posts the two", async () => {
    open();
    type("expiry", "2026-12-18");
    type("strike", "7150");
    expect([isOn("price"), isOn("delta"), shown("price threshold"), shown("delta threshold")]).toEqual([true, true, "", ""]);
    press("Watch it + 2 rules");
    expect(about("price threshold")!.textContent).toBe("type the price its rule watches for");
    type("price threshold", "1.80");
    press("Watch it + 2 rules");
    expect(about("delta threshold")!.textContent).toBe("type the delta its rule watches for");
    type("delta threshold", "0.15");
    expect(writes()).toEqual([]);
    press("Watch it + 2 rules");
    expect(await saved()).toEqual([put("mid_price", "above", 1.8), put("option_delta", "above", 0.15)]);
  });

  it("held short, posts the stop at or above twice the Entry, and 0.30 of delta", async () => {
    open();
    press("I hold it");
    type("expiry", "2026-12-18");
    type("strike", "7150");
    type("entry", "2.40");
    expect([shown("price threshold"), shown("delta threshold")]).toEqual(["4.80", "0.30"]);
    press("Record holding + 2 rules");
    expect(await saved()).toEqual([put("mid_price", "above", 4.8), put("option_delta", "above", 0.3)]);
  });

  it("held long, posts no rule until one is switched on, its price then at or below", async () => {
    open();
    press("I hold it");
    press("side: short — flip");
    type("expiry", "2026-12-18");
    type("strike", "7150");
    type("entry", "5.20");
    expect([isOn("price"), isOn("delta")]).toEqual([false, false]);
    expect(screen.getByRole("button", { name: "Record holding" })).toBeTruthy();
    fireEvent.click(line("price"));
    expect(directionButton(document.body, "price direction").textContent).toBe("≤");
    type("price threshold", "2.60");
    press("Record holding + 1 rule");
    expect(await saved()).toEqual([put("mid_price", "below", 2.6)]);
  });

  it("switched between sold and bought, clears the price typed for its rule, and Save asks for the new one (2026-12-24)", async () => {
    open();
    press("I hold it");
    type("expiry", "2026-12-18");
    type("strike", "7150");
    type("entry", "2.40");
    type("delta threshold", "0.15");
    type("price threshold", "3.50");
    const way = () => directionButton(document.body, "price direction").textContent;
    press("side: short — flip");
    expect([isOn("price"), way(), shown("price threshold")]).toEqual([true, "≤", ""]);
    expect([shown("entry"), shown("contracts"), shown("strike"), shown("delta threshold")]).toEqual(["2.40", "1", "7150", "0.15"]);
    press("Record holding + 2 rules");
    expect(about("price threshold")!.textContent).toBe("type the price its rule watches for");
    expect(writes()).toEqual([]);
    // and back: a figure typed as a bought one's stop goes too
    type("price threshold", "1.20");
    press("side: long — flip");
    expect([isOn("price"), way(), shown("price threshold")]).toEqual([true, "≥", "4.80"]);
    press("Record holding + 2 rules");
    expect(await saved()).toEqual([put("mid_price", "above", 4.8), put("option_delta", "above", 0.15)]);
  });

  it("blanks the 0.30 nobody typed at or below, refuses it at Save, and shows it again at or above (2026-12-24)", () => {
    open();
    press("I hold it");
    type("expiry", "2026-12-18");
    type("strike", "7150");
    type("entry", "2.40");
    setDirection(document.body, "below", "delta direction");
    expect([isOn("delta"), shown("delta threshold")]).toEqual([true, ""]);
    press("Record holding + 2 rules");
    expect(about("delta threshold")!.textContent).toBe("type the delta its rule watches for");
    expect(writes()).toEqual([]);
    setDirection(document.body, "above", "delta direction");
    expect(shown("delta threshold")).toBe("0.30");
  });

  it("adds any other rule with + rule, and takes one out again, the others as they were", async () => {
    open();
    enterPut();
    addRule(1, { field: "option_theta", compare: "signed", way: "below", at: "-1.5" });
    addRule(2, { field: "option_gamma", at: "0.002" });
    addRule(3, { field: "mid_price", way: "below", at: "0.60" });
    expect(added()).toBe(3);
    press("remove added rule 2");
    expect([added(), shown("added rule 1 threshold"), shown("added rule 2 threshold")]).toEqual([2, "-1.5", "0.60"]);
    press("Watch it + 3 rules");
    expect(await saved()).toEqual([
      put("option_delta", "above", 0.15), put("option_theta", "below", -1.5, "signed"), put("mid_price", "below", 0.6),
    ]);
  });

  it("sends a rule taken out from the keyboard back to + rule, and a finger's nowhere", () => {
    open();
    addRule(1, {});
    screen.getByRole("button", { name: "remove added rule 1" }).focus();
    press("remove added rule 1");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "add a rule" }));
    addRule(1, {});
    screen.getByLabelText("strike").focus();
    press("remove added rule 1");
    expect(document.activeElement).toBe(screen.getByLabelText("strike"));
  });

  it("refuses two alike before anything is sent, under the second", () => {
    open();
    enterPut();
    addRule(1, { field: "option_delta", at: "0.150" });
    press("Watch it + 2 rules");
    expect(about("added rule 1 threshold")!.textContent).toBe("the same rule is above: change this one or take it out");
    expect(about("delta threshold")).toBeNull();
    expect(writes()).toEqual([]);
    // gone as soon as the rule it was about is
    press("remove added rule 1");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says what the service refused under the one line it names, of two on the same field", async () => {
    answer = { status: 409, body: { detail: "monitor for (US.SPXW261218P7150000, option_delta) already exists: |Δ| ≤ 0.05" } };
    open();
    enterPut();
    addRule(1, { field: "option_delta", way: "below", at: "0.05" });
    press("Watch it + 2 rules");
    const alert = await screen.findByRole("alert");
    expect(about("added rule 1 threshold")).toBe(alert);
    expect(about("delta threshold")).toBeNull();
  });

  /** Save pressed on what is entered, the answer held back until `refuse` gives it. */
  const saving = async (save: string) => {
    let release!: (a: { status: number; body: unknown }) => void;
    answer = new Promise((r) => { release = r; });
    press(save);
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(screen.getByRole("button", { name: "saving…" })).toBeTruthy();
    return async (detail: string) => {
      release({ status: 409, body: { detail } });
      return screen.findByRole("alert");
    };
  };

  it("says a refusal of a rule taken out while it was saving by the button, its line being gone", async () => {
    open();
    enterPut();
    // on the Δ line's own field, which is not the rule refused: nothing is said under that one either
    addRule(1, { field: "option_delta", way: "below", at: "0.05" });
    const refuse = await saving("Watch it + 2 rules");
    press("remove added rule 1");
    const alert = await refuse("monitor for (US.SPXW261218P7150000, option_delta) already exists: |Δ| ≤ 0.05");
    expect(alert.textContent).toContain("already exists: |Δ| ≤ 0.05");
    expect(alert.closest(".nx-add-actions")).toBeTruthy();
    expect(about("delta threshold")).toBeNull();
  });

  it("says a refusal of a rule still there under its line, though another was taken out while it was saving", async () => {
    open();
    enterPut();
    addRule(1, { field: "option_theta", at: "1" });
    addRule(2, { field: "option_delta", way: "below", at: "0.05" });
    const refuse = await saving("Watch it + 3 rules");
    press("remove added rule 1");
    const alert = await refuse("monitor for (US.SPXW261218P7150000, option_delta) already exists: |Δ| ≤ 0.05");
    expect(about("added rule 1 threshold")).toBe(alert);
  });

  it("says a refused name by the button where the contract was turned to Watch it while it was saving", async () => {
    hold();
    const refuse = await saving("Record holding + 1 rule");
    press("Watch it");
    const alert = await refuse("position '20261218_P7150' already exists");
    expect(alert.closest(".nx-add-actions")).toBeTruthy();
  });

  it("posts the Δ line at or below, as its button says", async () => {
    open();
    enterPut();
    setDirection(document.body, "below", "delta direction");
    press("Watch it + 1 rule");
    expect(await saved()).toEqual([put("option_delta", "below", 0.15)]);
  });

  it("explains the price line as the stop only where it is one: a short's at or above, a long's at or below", () => {
    open();
    const note = () => screen.queryByRole("button", { name: "about price rule" });
    const says = (words: string) => {
      fireEvent.click(note()!);
      expect(screen.getByRole("dialog", { name: "about price rule" }).textContent).toBe(words);
      fireEvent.click(note()!);
    };
    const kind = () => line("price").closest(".nx-add-monitor")!.querySelector(".nx-add-kind")!.textContent;
    expect(note()).toBeNull();
    press("I hold it");
    expect(kind()).toBe("stop");
    says("2× the Entry: the stop");
    setDirection(document.body, "below", "price direction");
    expect([kind(), note()]).toEqual(["signal", null]);
    setDirection(document.body, "above", "price direction");
    press("side: short — flip");
    fireEvent.click(line("price"));
    setDirection(document.body, "below", "price direction");
    expect(kind()).toBe("stop");
    says("a bought contract's stop is a fall in its price: at or below");
    setDirection(document.body, "above", "price direction");
    expect([kind(), note()]).toEqual(["signal", null]);
  });

  it("says a figure the service would refuse under its own line as it is typed, on either kind of line", () => {
    open();
    enterPut();
    type("delta threshold", "-0.15");
    expect(about("delta threshold")!.textContent).toBe("|x| compares the size, so the threshold is above 0");
    addRule(1, { compare: "signed", at: "0" });
    expect(about("added rule 1 threshold")!.textContent).toBe("a signed threshold is never exactly 0: use e.g. ±0.01");
    fireEvent.click(line("delta"));
    expect(about("delta threshold")).toBeNull();
  });

  it("names what every rule it sends keeps and attaches, an added one's too", () => {
    const watching = (id: string, field: string, threshold: number): Monitor => ({
      id, code: "US.SPXW261218P7150000", strike_date: "2026-12-18", option_type: "PUT", strike: 7150,
      field, threshold, direction: "above", compare: "abs", legs: null, enabled: true,
      scope: null, positions: [], disabled_reason: null, triggered: false, last_value: null, last_checked_at: null, created_at: null,
    });
    open({ monitors: [watching("a", "option_delta", 0.1), watching("b", "option_theta", 1)] });
    press("I hold it");
    enterPut();
    addRule(1, { field: "option_theta", at: "1" });
    const rules = screen.getByRole("group", { name: "its rules" }).textContent!;
    expect(rules).toContain("Kept beside this holding's rules: 7150 put |Δ| ≥ 0.10 — still watch rules.");
    expect(rules).toContain("7150 put |Θ| ≥ 1.00 is already set: attached to this holding");
  });
});

describe("a date's box with no date in it (the owner, 2026-12-24)", () => {
  // the words are the stylesheet's, on an iPhone alone; what they stand on is here, in both forms
  it("is marked empty until a date is chosen, the expiry's and Opened's, of a contract and of a spread", () => {
    for (const shape of ["contract", "put spread"]) {
      open();
      press(shape);
      press("I hold it");
      for (const box of ["expiry", "opened"]) {
        const empty = () => screen.getByLabelText(box).closest(".nx-add-datebox")!.hasAttribute("data-empty");
        type(box, "");
        expect(empty(), `${shape}'s ${box}, blank`).toBe(true);
        type(box, "2026-11-10");
        expect(empty(), `${shape}'s ${box}, chosen`).toBe(false);
      }
      cleanup();
    }
  });
});
