/** What to add, as one row (the owner, 2026-12-24): put spread, call spread, condor, contract, where a
 *  pair of forms and three buttons at the foot were. What pressing one keeps, which is pressed as the
 *  legs change, one button for another spread, and that what is SENT is what it was for the same input:
 *  every body below is written out, and was the form's before the row. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SpreadsIn } from "backend/schemas";
import { AddSpread, type AddInitial } from "../AddSpread";
import { addLeg, heldFromWatch, newDraft, setLeg, setShape, setSpread, shapeOf, spreadsBody, type AddDraft } from "../add";
import { draftKeeper } from "../addKeep";
import { contractFromWatch } from "../contract";
import { draftPayoff } from "../__browser__/nextBook";
import { addAnother, pressedShapes, SHAPES } from "../testing/shapes";

let sent: unknown[] = [];
let answer: Promise<unknown> | null = null;
beforeEach(() => {
  sent = [];
  answer = null;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const ok = (json: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(json) });
    if (String(url).endsWith("/positions/payoff")) return Promise.resolve(ok(draftPayoff(body)));
    if (!String(url).endsWith("/spreads")) throw new Error(`asked for ${url}`);
    sent.push(body);
    return answer ?? Promise.resolve(ok({ positions: [], monitors: [] }));
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOW = new Date("2026-11-11T01:30:00Z"); // the evening of the 10th in New York
const TODAY = "2026-11-10";
const EXPIRY = "2026-12-18";

function open(over: { initial?: AddInitial; keeper?: ReturnType<typeof draftKeeper> } = {}) {
  const onSaved = vi.fn();
  const drawn = render(<AddSpread privacy={false} spx={null} spxReason={null} onSaved={onSaved} monitors={[]} holdings={[]}
                                  onCancel={() => undefined} now={NOW} {...over} />);
  return { onSaved, ...drawn };
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const value = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;
const strikes = (n = 1) => [...document.querySelectorAll<HTMLInputElement>(`[data-spread="${n}"] input[aria-label$="strike"]`)].map((e) => e.value);
const fill = (n: number, ks: string[]) => ks.forEach((k, i) => type(`spread ${n}, leg ${i + 1} strike`, k));
const legs = (n = 1) => [...document.querySelectorAll(`[data-spread="${n}"] .nx-add-leg`)]
  .map((l) => `${l.getAttribute("data-side")![0]}${l.querySelector("[data-type]")!.textContent![0]}`).join(" ");
const save = async () => {
  fireEvent.click(document.querySelector<HTMLElement>(".nx-add [type=submit]")!);
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(SpreadsIn.safeParse(sent[0]).success).toBe(true);
  return sent[0];
};

describe("the one row of what to add", () => {
  it("offers put spread, call spread, condor and contract, a put spread first, and is all the choosing there is", () => {
    open();
    const row = screen.getByRole("group", { name: "what to add" });
    expect(within(row).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([...SHAPES]);
    expect(pressedShapes(document.body)).toEqual(["put spread"]);
    for (const gone of ["a spread", "one contract", "condor as one holding"]) {
      expect(screen.queryByRole("button", { name: gone })).toBeNull();
    }
    for (const [shape, drawn] of [["call spread", "sC lC"], ["condor", "sP lP sC lC"], ["put spread", "sP lP"]] as const) {
      press(shape);
      expect(legs()).toBe(drawn);
      expect(pressedShapes(document.body)).toEqual([shape]);
      expect(screen.getAllByRole("group", { name: /^spread \d's rules$/ })).toHaveLength(1);
    }
    press("contract");
    expect(pressedShapes(document.body)).toEqual(["contract"]);
    expect(screen.getByRole("form", { name: "add one contract" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "add another spread" })).toBeNull();
  });

  it("says each in a word where the four do not fit, its name in full", () => {
    open();
    const row = screen.getByRole("group", { name: "what to add" });
    // "spread" is what the phone leaves out (add.css); the word drawn there is in the name
    expect(within(row).getAllByRole("button").map((b) => [b.textContent, b.querySelector(".nx-shape-more")?.textContent ?? ""]))
      .toEqual([["put spread", " spread"], ["call spread", " spread"], ["condor", ""], ["contract", ""]]);
  });

  it("carries the expiry, Opened and hold or watch between all four, whichever they were typed under", () => {
    open();
    press("I hold it");
    type("expiry", EXPIRY);
    type("opened", "2026-11-06");
    const held = () => screen.getByRole("button", { name: "I hold it" }).getAttribute("aria-pressed");
    for (const shape of ["contract", "condor", "call spread", "put spread"]) {
      press(shape);
      expect([value("expiry"), value("opened"), held()], shape).toEqual([EXPIRY, "2026-11-06", "true"]);
    }
    press("contract");
    type("expiry", "2026-12-31");
    type("opened", "2026-11-05");
    press("condor");
    expect([value("expiry"), value("opened"), held()]).toEqual(["2026-12-31", "2026-11-05", "true"]);
    press("contract");
    press("Watch it");
    press("put spread");
    expect([value("expiry"), held()]).toEqual(["2026-12-31", "false"]);
  });

  it("loses nothing typed by switching and back: each shape's legs, the rules, the name and the contract", () => {
    open();
    fill(1, ["7150", "7100"]);
    type("spread 1, leg 2 quantity", "1");
    type("spread 1 name", "mine");
    type("spread 1 value threshold", "1.80");
    press("call spread");
    expect(strikes()).toEqual(["", ""]);
    fill(1, ["7700", "7750"]);
    press("condor");
    fill(1, ["7000", "6950", "7800", "7850"]);
    press("contract");
    type("strike", "6800");
    type("delta threshold", "0.15");
    press("put spread");
    expect(strikes()).toEqual(["7150", "7100"]);
    press("condor");
    expect(strikes()).toEqual(["7000", "6950", "7800", "7850"]);
    press("call spread");
    expect(strikes()).toEqual(["7700", "7750"]);
    expect([value("spread 1 name"), value("spread 1 value threshold")]).toEqual(["mine", "1.80"]);
    press("contract");
    expect([value("strike"), value("delta threshold")]).toEqual(["6800", "0.15"]);
  });

  it("presses what the legs are: another shape's once they are its, none once they are none's", () => {
    open();
    fill(1, ["7150", "7100"]);
    press("spread 1, leg 1 type: PUT — change");
    expect(pressedShapes(document.body)).toEqual([]);
    press("spread 1, leg 2 type: PUT — change");
    expect(pressedShapes(document.body)).toEqual(["call spread"]);
    press("spread 1, leg 2 side: long — flip");
    expect(pressedShapes(document.body)).toEqual([]);
    press("spread 1, leg 2 side: short — flip");
    press("spread 1: add a leg");
    expect(pressedShapes(document.body)).toEqual([]);
    press("remove spread 1, leg 3");
    expect(pressedShapes(document.body)).toEqual(["call spread"]);
    type("spread 1, leg 1 quantity", "2");
    expect(pressedShapes(document.body)).toEqual([]);
  });

  it("remembers legs that are no shape under the one they started from, and its button pressed there makes them it, strikes kept", () => {
    open();
    fill(1, ["7150", "7100"]);
    press("spread 1: add a leg");
    type("spread 1, leg 3 strike", "7050");
    press("condor");
    press("put spread");
    // back as they were left, and still no shape
    expect(strikes()).toEqual(["7150", "7100", "7050"]);
    expect(pressedShapes(document.body)).toEqual([]);
    press("contract");
    press("put spread");
    expect(strikes()).toEqual(["7150", "7100", "7050"]);
    // not a dead button: pressed on them, they are a put spread again
    press("put spread");
    expect([legs(), strikes(), pressedShapes(document.body)]).toEqual(["sP lP", ["7150", "7100"], ["put spread"]]);
    press("spread 1, leg 1 side: short — flip");
    press("put spread");
    expect([legs(), strikes()]).toEqual(["sP lP", ["7150", "7100"]]);
  });

  it("takes a refusal away with the shape it was about", () => {
    open();
    fireEvent.click(document.querySelector<HTMLElement>(".nx-add [type=submit]")!);
    expect(screen.getByRole("alert").textContent).toBe("type the expiry");
    press("condor");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("another spread", () => {
  it("is one button, adding the last one's shape, each added one with its own row and the first with the top's", () => {
    open();
    press("call spread");
    press("add another spread");
    expect(legs(2)).toBe("sC lC");
    expect(screen.queryByRole("group", { name: "spread 1's shape" })).toBeNull();
    const own = screen.getByRole("group", { name: "spread 2's shape" });
    expect(within(own).getAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-label")]))
      .toEqual([["put", "spread 2: put spread"], ["call", "spread 2: call spread"], ["condor", "spread 2: condor"]]);
    expect(pressedShapes(document.body, "spread 2's shape")).toEqual(["spread 2: call spread"]);
    fill(1, ["7700", "7750"]);
    fill(2, ["7800", "7850"]);
    press("spread 2: condor");
    expect([legs(1), legs(2), strikes(1)]).toEqual(["sC lC", "sP lP sC lC", ["7700", "7750"]]);
    expect(pressedShapes(document.body)).toEqual(["call spread"]);
    press("add another spread");
    expect(legs(3)).toBe("sP lP sC lC");
    press("spread 2: call spread");
    expect(strikes(2)).toEqual(["7800", "7850"]);
    // the first removed, the next is the first, and the top row is its
    press("remove spread 1");
    expect([strikes(1), screen.queryByRole("group", { name: "spread 1's shape" })]).toEqual([["7800", "7850"], null]);
    expect(pressedShapes(document.body)).toEqual(["call spread"]);
  });

  it("keeps the others through a look at the contract", () => {
    open();
    addAnother(document.body, 2, "call spread");
    fill(2, ["7700", "7750"]);
    press("contract");
    press("put spread");
    expect(strikes(2)).toEqual(["7700", "7750"]);
  });
});

describe("record as held", () => {
  const spreadOf = (ls: [number, string, number, number?][]): AddInitial => ({
    kind: "spread", taken: [],
    draft: heldFromWatch({ code: "w", strike_date: EXPIRY, legs: ls.map(([sign, option_type, strike, qty]) => ({ sign, option_type, strike, qty })) }, TODAY),
  });

  it("opens on the right shape, prefilled, the contract's dates with it", () => {
    for (const [ls, shape] of [
      [[[-1, "PUT", 7150], [1, "PUT", 7100]], ["put spread"]], [[[1, "CALL", 7750], [-1, "CALL", 7700]], ["call spread"]],
      [[[-1, "PUT", 7000], [1, "PUT", 6950], [-1, "CALL", 7000], [1, "CALL", 7050]], ["condor"]],
      [[[1, "CALL", 7300], [-1, "CALL", 7350, 2], [1, "CALL", 7400]], []],
    ] as [[number, string, number, number?][], string[]][]) {
      open({ initial: spreadOf(ls) });
      expect(pressedShapes(document.body)).toEqual(shape);
      expect(strikes()).toEqual(ls.map((l) => String(l[2])));
      expect(value("spread 1 name")).toBe("w");
      press("contract");
      expect([value("expiry"), value("opened")]).toEqual([EXPIRY, TODAY]);
      // a call butterfly is kept under "call spread", the nearest to it
      press(shape[0] ?? "call spread");
      expect(strikes()).toEqual(ls.map((l) => String(l[2])));
      cleanup();
    }
  });

  it("opens a contract on contract, prefilled", () => {
    const draft = contractFromWatch({
      code: "US.SPXW261218C8000000", strike_date: EXPIRY, field: "option_delta", direction: "above", compare: "abs", threshold: 0.2,
    }, TODAY, [])!;
    open({ initial: { kind: "contract", draft } });
    expect(pressedShapes(document.body)).toEqual(["contract"]);
    expect([value("strike"), value("delta threshold"), value("expiry")]).toEqual(["8000", "0.2", EXPIRY]);
    press("condor");
    expect([value("expiry"), screen.getByRole("button", { name: "I hold it" }).getAttribute("aria-pressed")]).toEqual([EXPIRY, "true"]);
  });
});

describe("a switch of arrangement, and a save out", () => {
  it("carries the shapes' remembered legs and the added spreads over", () => {
    const keeper = draftKeeper();
    open({ keeper });
    fill(1, ["7150", "7100"]);
    press("condor");
    fill(1, ["7000", "6950", "7800", "7850"]);
    addAnother(document.body, 2, "call spread");
    cleanup();
    open({ keeper });
    expect(pressedShapes(document.body)).toEqual(["condor"]);
    expect([strikes(1), legs(2)]).toEqual([["7000", "6950", "7800", "7850"], "sC lC"]);
    press("put spread");
    expect(strikes(1)).toEqual(["7150", "7100"]);
  });

  it("holds the row and Save until it answers: no second save", async () => {
    answer = new Promise(() => undefined);
    open();
    type("expiry", EXPIRY);
    fill(1, ["7150", "7100"]);
    type("spread 1 value threshold", "1.80");
    type("spread 1 delta threshold", "0.15");
    await save();
    for (const shape of SHAPES) {
      const b = screen.getByRole<HTMLButtonElement>("button", { name: shape });
      expect(b.disabled, shape).toBe(true);
      fireEvent.click(b);
    }
    expect(legs()).toBe("sP lP");
    fireEvent.submit(screen.getByRole("form", { name: "add a spread" }));
    expect(sent).toHaveLength(1);
  });
});

const leg = (side: string, option_type: string, strike: number) => ({ side, option_type, strike });
const PUTS = [leg("short", "PUT", 7150), leg("long", "PUT", 7100)];
const CALLS = [leg("short", "CALL", 7700), leg("long", "CALL", 7750)];
const delta = (option_type: string, strike: number, threshold: number) => ({ option_type, strike, threshold });
const stop = (t: number) => ({ threshold: -t, direction: "below", compare: "signed" });
/** Each shape's strikes as typed, its legs, its derived name and its short legs. */
const SENT = [
  ["put spread", ["7150", "7100"], PUTS, "20261218_P7150_P7100", [["PUT", 7150]]],
  ["call spread", ["7700", "7750"], CALLS, "20261218_C7700_C7750", [["CALL", 7700]]],
  ["condor", ["7150", "7100", "7700", "7750"], [...PUTS, ...CALLS], "20261218_+P7100_-P7150_-C7700_+C7750", [["PUT", 7150], ["CALL", 7700]]],
] as [string, string[], object[], string, [string, number][]][];

describe("what is sent, as it was before the row", () => {
  for (const [shape, ks, ls, name, shorts] of SENT) {
    it(`a ${shape}, watched`, async () => {
      open();
      press(shape);
      type("expiry", EXPIRY);
      fill(1, ks);
      type("spread 1 value threshold", "1.80");
      type("spread 1 delta threshold", "0.15");
      expect(await save()).toEqual({
        strike_date: EXPIRY,
        spreads: [{ name, held: false, legs: ls, monitors: [{ threshold: 1.8 }, ...shorts.map(([t, k]) => delta(t, k, 0.15))] }],
      });
    });

    it(`a ${shape}, held, chosen last and through every other`, async () => {
      open();
      press("I hold it");
      type("expiry", EXPIRY);
      type("spread 1 entry", "1.50");
      for (const s of SHAPES) press(s);
      press(shape);
      fill(1, ks);
      expect(await save()).toEqual({
        strike_date: EXPIRY,
        spreads: [{
          name, held: true, entry: 1.5, contracts: 1, opened_at: TODAY, legs: ls,
          monitors: [stop(3), ...shorts.map(([t, k]) => delta(t, k, 0.3))],
        }],
      });
    });
  }

  it("a put spread and a call spread in one save", async () => {
    open();
    press("I hold it");
    type("expiry", EXPIRY);
    fill(1, ["7150", "7100"]);
    type("spread 1 entry", "1.50");
    addAnother(document.body, 2, "call spread");
    fill(2, ["7700", "7750"]);
    type("spread 2 entry", "1.25");
    const held = { held: true, contracts: 1, opened_at: TODAY };
    expect(await save()).toEqual({
      strike_date: EXPIRY,
      spreads: [
        { name: "20261218_P7150_P7100", ...held, entry: 1.5, legs: PUTS, monitors: [stop(3), delta("PUT", 7150, 0.3)] },
        { name: "20261218_C7700_C7750", ...held, entry: 1.25, legs: CALLS, monitors: [stop(2.5), delta("CALL", 7700, 0.3)] },
      ],
    });
  });

  it("a contract, its dates typed under a spread", async () => {
    open();
    press("I hold it");
    type("expiry", EXPIRY);
    press("contract");
    type("strike", "7150");
    type("delta threshold", "0.15");
    type("entry", "2.40");
    expect(await save()).toEqual({
      strike_date: EXPIRY,
      spreads: [{
        name: "20261218_P7150", held: true, entry: 2.4, contracts: 1, opened_at: TODAY, legs: [PUTS[0]],
        // its stop at or above twice the Entry, by size: a contract's price is never negative
        monitors: [
          { option_type: "PUT", strike: 7150, field: "mid_price", threshold: 4.8, direction: "above", compare: "abs" },
          { ...delta("PUT", 7150, 0.15), field: "option_delta", direction: "above", compare: "abs" },
        ],
      }],
    });
  });
});

describe("shapeOf and setShape", () => {
  const one = (d: AddDraft) => d.spreads[0]!;
  const with2 = (qa: string, qb: string) => {
    let d = newDraft(TODAY);
    d = setLeg(d, one(d).key, 0, { qty: qa });
    return shapeOf(one(setLeg(d, one(d).key, 1, { qty: qb })).legs);
  };

  it("reads a shape off sides, types and one quantity, in any order", () => {
    expect([with2("1", "1"), with2("2", "2"), with2("1", "2"), with2("", "1")]).toEqual(["put", "put", null, "put"]);
    const d = setShape(newDraft(TODAY), one(newDraft(TODAY)).key, "condor");
    expect(d.spreads).toHaveLength(1);
    const c = newDraft(TODAY);
    const condor = one(setShape(c, one(c).key, "condor")).legs;
    expect([shapeOf(condor), shapeOf([...condor].reverse()), shapeOf(condor.slice(1))]).toEqual(["condor", "condor", null]);
  });

  it("changes nothing for the shape it is, or a spread it does not have, and no leg remembered is ever sent", () => {
    const d = { ...newDraft(TODAY), expiry: EXPIRY };
    expect(setShape(d, one(d).key, "put")).toBe(d);
    expect(setShape(d, "nobody", "call")).toBe(d);
    let e = addLeg(setLeg(d, one(d).key, 0, { strike: "1" }), one(d).key);
    e = setShape(e, one(e).key, "call");
    e = setLeg(setLeg(e, one(e).key, 0, { strike: "7700" }), one(e).key, 1, { strike: "7750" });
    e = setSpread(e, one(e).key, { watchAt: "1", deltaAt: "0.1" });
    expect(spreadsBody(e)).toEqual({ body: { strike_date: EXPIRY, spreads: [{
      name: "20261218_C7700_C7750", held: false, legs: CALLS, monitors: [{ threshold: 1 }, delta("CALL", 7700, 0.1)],
    }] } });
  });
});
