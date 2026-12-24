/** Strikes in 25s (the owner, 2026-12-24), in the spread form and the contract form: a strike that is
 *  not a multiple of 25 is said under its leg once its box is left, with the nearest to press, and Save
 *  waits for it. Nothing is said while it is typed, nothing is rounded unasked, and a strike "Record as
 *  held" brought in is left alone. The page only: the API, the bot and the MCP tools take any strike. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AddSpread, type AddInitial } from "../AddSpread";
import { heldFromWatch, newDraft, setLeg, setShape, spreadsBody } from "../add";
import { draftKeeper } from "../addKeep";
import { contractBody, contractFromWatch, newContract } from "../contract";
import { strikeFault } from "../strikes";
import { draftPayoff } from "../__browser__/nextBook";
import { addAnother } from "../testing/shapes";

let sent: unknown[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const ok = (json: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
    if (String(url).endsWith("/positions/payoff")) return ok(draftPayoff(body));
    if (!String(url).endsWith("/spreads")) throw new Error(`asked for ${url}`);
    sent.push(body);
    return ok({ positions: [], monitors: [] });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NOW = new Date("2026-11-11T01:30:00Z"); // the evening of the 10th in New York
const TODAY = "2026-11-10";
const EXPIRY = "2026-12-18";
const CONDOR = { code: "IC", strike_date: EXPIRY, legs: [
  { sign: -1, option_type: "PUT", strike: 7160 }, { sign: 1, option_type: "PUT", strike: 7110 },
  { sign: -1, option_type: "CALL", strike: 7700 }, { sign: 1, option_type: "CALL", strike: 7750 },
] };
const RULE = { code: "US.SPXW261218P7160000", strike_date: EXPIRY, field: "option_delta", direction: "above", compare: "abs", threshold: 0.2 };

function open(over: { initial?: AddInitial; keeper?: ReturnType<typeof draftKeeper> } = {}) {
  return render(<AddSpread privacy={false} spx={null} spxReason={null} onSaved={() => undefined} monitors={[]} holdings={[]}
                           onCancel={() => undefined} now={NOW} {...over} />);
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const box = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) => fireEvent.change(box(label), { target: { value } });
const leave = (label: string) => fireEvent.blur(box(label));
const typed = (label: string, value: string) => { type(label, value); leave(label); };
const save = () => fireEvent.click(document.querySelector<HTMLElement>(".nx-add [type=submit]")!);
const LEG1 = "spread 1, leg 1 strike", LEG2 = "spread 1, leg 2 strike";
/** what is said about strikes, with what is offered, in the order drawn */
const offers = () => [...document.querySelectorAll<HTMLElement>(".nx-add-offer")].map((o) =>
  [o.querySelector("p")!.textContent, ...within(o).getAllByRole("button").map((b) => b.textContent)].join(" | "));
const SAID = "7160 is not a multiple of 25 | 7150 | 7175";

describe("a strike's step", () => {
  it("is 25: any other number is said, with the two nearest, or 25 alone below it", () => {
    const nearest = (s: string) => strikeFault(s)?.nearest ?? null;
    expect([nearest("7160"), nearest("7174.5"), nearest("7151"), nearest("26"), nearest("+7160"), nearest(" 716 ")])
      .toEqual([[7150, 7175], [7150, 7175], [7150, 7175], [25, 50], [7150, 7175], [700, 725]]);
    expect([nearest("10"), nearest("0.5"), nearest("24.99")]).toEqual([[25], [25], [25]]);
    expect(strikeFault("7160")!.words).toBe("7160 is not a multiple of 25");
    // the words are the number's, as the name and the body write it
    expect(strikeFault("07160.0")!.words).toBe("7160 is not a multiple of 25");
  });

  it("has nothing to say of a multiple, a blank, or what is no strike at all, which is refused as before", () => {
    for (const s of ["7150", "7175", "25", "7150.0", "07150", "", " ", "0", "-7160", "abc", "7e3", "7,160"]) {
      expect(strikeFault(s), s).toBeNull();
    }
  });

  it("exempts the strike a rule brought in, while it stands as it came", () => {
    expect(strikeFault("7160", "7160")).toBeNull();
    expect(strikeFault("7165", "7160")!.nearest).toEqual([7150, 7175]);
  });
});

describe("the save's own check", () => {
  const spread = (a: string, b: string) => {
    let d = newDraft(TODAY);
    const key = d.spreads[0]!.key;
    d = setLeg(setLeg({ ...d, expiry: EXPIRY }, key, 0, { strike: a }), key, 1, { strike: b });
    return { ...d, spreads: d.spreads.map((s) => ({ ...s, watchAt: "0.4", deltaAt: "0.1" })) };
  };

  it("refuses a spread's, naming its leg, after the strikes not typed", () => {
    expect(spreadsBody(spread("7150", "7110"))).toEqual({ error: "spread 1, leg 2: 7110 is not a multiple of 25", at: "strike" });
    expect(spreadsBody(spread("7160", ""))).toEqual({ error: "spread 1: type every strike" });
    expect(spreadsBody(spread("7150", "7100"))).toHaveProperty("body");
  });

  it("refuses a contract's, in the same words", () => {
    const d = { ...newContract(TODAY), expiry: EXPIRY, valueOn: false, deltaAt: "0.2" };
    expect(contractBody({ ...d, strike: "7160" }, TODAY)).toEqual({ error: "7160 is not a multiple of 25", at: "strike" });
    expect(contractBody({ ...d, strike: "7175" }, TODAY)).toHaveProperty("body");
  });

  it("takes the strikes Record as held brought in, leg by leg, and never sends that they were", () => {
    const d = heldFromWatch(CONDOR, TODAY), key = d.spreads[0]!.key;
    const entered = { ...d, spreads: d.spreads.map((s) => ({ ...s, entry: "1.50" })) };
    expect(spreadsBody(entered)).toEqual({ body: { strike_date: EXPIRY, spreads: [{
      name: "IC", held: true, entry: 1.5, contracts: 1, opened_at: TODAY,
      legs: [{ side: "short", option_type: "PUT", strike: 7160 }, { side: "long", option_type: "PUT", strike: 7110 },
        { side: "short", option_type: "CALL", strike: 7700 }, { side: "long", option_type: "CALL", strike: 7750 }],
      monitors: [{ threshold: -3, direction: "below", compare: "signed" }, { option_type: "PUT", strike: 7160, threshold: 0.3 },
        { option_type: "CALL", strike: 7700, threshold: 0.3 }],
    }] } });
    // one leg changed is that leg's to settle; typed back, it is as it came
    const changed = setLeg(entered, key, 1, { strike: "7115" });
    expect(spreadsBody(changed)).toEqual({ error: "spread 1, leg 2: 7115 is not a multiple of 25", at: "strike" });
    expect(spreadsBody(setLeg(changed, key, 1, { strike: "7110" }))).toHaveProperty("body");
    // a leg flipped by mistake and straightened by its shape's button is still the one that came
    expect(spreadsBody(setShape(setLeg(entered, key, 0, { side: "long" }), key, "condor"))).toHaveProperty("body");
    const c = contractFromWatch(RULE, TODAY, [])!;
    expect(contractBody(c, TODAY)).toHaveProperty("body");
    expect(JSON.stringify(contractBody(c, TODAY))).not.toContain("given");
    expect(contractBody({ ...c, strike: "7165" }, TODAY)).toHaveProperty("error", "7165 is not a multiple of 25");
  });
});

describe("the spread form", () => {
  it("says nothing while a strike is typed, and says it under that leg once its box is left", () => {
    open();
    for (const part of ["7", "71", "716", "7160"]) {
      type(LEG1, part);
      expect(offers(), part).toEqual([]);
    }
    leave(LEG1);
    expect(offers()).toEqual([SAID]);
    expect(box(LEG1).value).toBe("7160"); // never rounded unasked
    const row = box(LEG1).closest(".nx-add-leg")!;
    expect(row.querySelector(".nx-add-offer")).not.toBeNull();
    expect(box(LEG1).getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(box(LEG1).getAttribute("aria-describedby")!)!.textContent).toBe("7160 is not a multiple of 25");
    // back in the box and typing: quiet again
    type(LEG1, "716");
    expect(offers()).toEqual([]);
    typed(LEG1, "7175");
    expect(offers()).toEqual([]);
    expect(box(LEG1).getAttribute("aria-invalid")).toBeNull();
  });

  it("fills the box with the one pressed, each named with its leg", () => {
    open();
    typed(LEG2, "7110");
    press("spread 1, leg 2 strike: use 7125");
    expect(box(LEG2).value).toBe("7125");
    expect(offers()).toEqual([]);
    expect(document.activeElement).toBe(box(LEG2)); // a keyboard's press leaves the focus somewhere
  });

  it("refuses the save until each is settled, said once and brought into sight", async () => {
    const seen: Element[] = [];
    Element.prototype.scrollIntoView = function () { seen.push(this); };
    open();
    type("expiry", EXPIRY);
    type("spread 1 value threshold", "0.4");
    type("spread 1 delta threshold", "0.12");
    typed(LEG1, "7150");
    type(LEG2, "7110"); // still in the box: Enter sends the form from there
    save();
    expect(offers()).toEqual(["7110 is not a multiple of 25 | 7100 | 7125"]);
    expect(screen.getAllByText(/not a multiple of 25/)).toHaveLength(1);
    expect(screen.getByRole("alert").textContent).toBe("7110 is not a multiple of 25");
    expect(seen.at(-1)).toBe(document.querySelector(".nx-add-offer"));
    expect(sent).toEqual([]);
    seen.length = 0;
    save(); // pressed again, it is brought back
    expect(seen).toHaveLength(1);
    press("spread 1, leg 2 strike: use 7100");
    save();
    await waitFor(() => expect(sent).toEqual([{ strike_date: EXPIRY, spreads: [{
      name: "20261218_P7150_P7100", held: false,
      legs: [{ side: "short", option_type: "PUT", strike: 7150 }, { side: "long", option_type: "PUT", strike: 7100 }],
      monitors: [{ threshold: 0.4 }, { option_type: "PUT", strike: 7150, threshold: 0.12 }],
    }] }]));
  });

  it("checks an added spread's legs as its own", () => {
    open();
    addAnother(document.body, 2, "call spread");
    typed("spread 2, leg 1 strike", "7710");
    expect(offers()).toEqual(["7710 is not a multiple of 25 | 7700 | 7725"]);
    press("spread 2, leg 1 strike: use 7700");
    expect(box("spread 2, leg 1 strike").value).toBe("7700");
    expect(box(LEG1).value).toBe("");
  });

  it("leaves the legs of a shape not showing alone, until it is shown again", async () => {
    open();
    type("expiry", EXPIRY);
    type("spread 1 value threshold", "0.4");
    type("spread 1 delta threshold", "0.12");
    typed(LEG1, "7160");
    press("call spread");
    expect(offers()).toEqual([]);
    typed(LEG1, "7700");
    typed(LEG2, "7750");
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    press("put spread");
    expect(offers()).toEqual([SAID]);
  });

  it("says it still where the form is drawn anew in the other arrangement", () => {
    const keeper = draftKeeper();
    const first = open({ keeper });
    type(LEG1, "7160");
    first.unmount();
    open({ keeper });
    expect(offers()).toEqual([SAID]);
  });

  it("lets a press under way land before what it says moves the page", () => {
    vi.useFakeTimers();
    try {
      open();
      type(LEG1, "7160");
      fireEvent.pointerDown(document.body);
      leave(LEG1);
      vi.runAllTimers();
      expect(offers()).toEqual([]);
      fireEvent.pointerUp(document.body);
      expect(offers()).toEqual([]); // the click comes after this, in the same turn
      fireEvent.click(document.body);
      vi.runAllTimers();
    } finally {
      vi.useRealTimers();
    }
    return waitFor(() => expect(offers()).toEqual([SAID]));
  });

  it("asks nothing of the strikes Record as held brought in", async () => {
    open({ initial: { kind: "spread", draft: heldFromWatch(CONDOR, TODAY), taken: [] } });
    expect(offers()).toEqual([]);
    leave(LEG1);
    type("spread 1 entry", "1.50");
    expect(offers()).toEqual([]);
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    typed(LEG1, "7165");
    expect(offers()).toEqual(["7165 is not a multiple of 25 | 7150 | 7175"]);
  });
});

describe("the contract form", () => {
  const contract = () => {
    press("contract");
    type("expiry", EXPIRY);
    fireEvent.click(screen.getByRole("switch", { name: "price rule" }));
    type("delta threshold", "0.2");
  };

  it("says and offers the same, by its strike box", async () => {
    open();
    contract();
    type("strike", "7160");
    expect(offers()).toEqual([]);
    leave("strike");
    expect(offers()).toEqual([SAID]);
    save();
    expect(sent).toEqual([]);
    expect(offers()).toEqual([SAID]);
    expect(screen.getAllByText(/not a multiple of 25/)).toHaveLength(1);
    expect(screen.getByRole("alert").textContent).toBe("7160 is not a multiple of 25");
    press("strike: use 7175");
    expect(box("strike").value).toBe("7175");
    expect(offers()).toEqual([]);
    save();
    await waitFor(() => expect(sent).toEqual([{ strike_date: EXPIRY, spreads: [{
      name: "20261218_P7175", held: false, legs: [{ side: "short", option_type: "PUT", strike: 7175 }],
      monitors: [{ option_type: "PUT", strike: 7175, field: "option_delta", threshold: 0.2, direction: "above", compare: "abs" }],
    }] }]));
  });

  it("still says a strike not typed by its box, as before", () => {
    open();
    contract();
    save();
    expect(screen.getByRole("alert").textContent).toBe("type the strike");
    expect(offers()).toEqual([]);
  });

  it("asks nothing of the strike Record as held brought in", async () => {
    open({ initial: { kind: "contract", draft: contractFromWatch(RULE, TODAY, [])! } });
    leave("strike");
    expect(offers()).toEqual([]);
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
  });
});
