/** The desk's book, arrangement A (ADR 0023, #289): the terminal table, its inspector and its one
 *  column set (#372), on the owner-shaped book both arrangements are held to (`testing/ownerBook.ts`).
 *  Behaviour only — what sits where, what each row says, what stays live. Layout (no sideways
 *  scroll, columns dropping as measured, the colours) is the browser suite's: `NextDesk.test.tsx`
 *  under `__browser__/`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Entry, Holding, Monitor } from "../shared/api";
import type { BookProps } from "../Book";
import { DeskBook } from "../desk/DeskBook";
import { charsOf, COLUMNS, fitColumns, NAME_WITH_DISTANCE, offerable, PRIORITY, tableRows, type DeskRow } from "../desk/columns";
import { Next } from "../Next";
import { placeBook } from "../placement";
import { readHidden } from "../shared/prefs";
import { legMarks } from "../testing/legs";
import { HOLDINGS, monitor, MONITORS, payoffAnswer, QUOTES, volAnswer } from "../testing/ownerBook";
import { OVERLAP_HOLDINGS, OVERLAP_MONITORS, OVERLAP_QUOTES } from "../testing/overlapBook";

function props(over: Partial<BookProps> = {}): BookProps {
  return {
    quotes: QUOTES, monitors: MONITORS, holdings: HOLDINGS, holdingsError: null, holdingsAt: null,
    session: true, privacy: false, entryStyle: "opportunity", ...over,
  };
}

const row = (id: string) => {
  const el = [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === id);
  if (!el) throw new Error(`no row ${id}`);
  return el;
};
const cell = (id: string, key: string) => row(id).querySelector<HTMLElement>(`[data-col="${key}"]`);
const cellText = (id: string, key: string) => cell(id, key)?.querySelector(".nxd-v")?.textContent ?? null;
const order = () => [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].map((r) => r.dataset.ref);
const headers = () => [...document.querySelectorAll(".nxd-head [data-col]")].map((h) => h.getAttribute("data-col"));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const n of ["ui_cols_combo", "ui_arrangement"]) document.cookie = `${n}=;path=/;max-age=0`;
});

describe("one table: one book, by expiry (2026-11-17)", () => {
  it("draws each expiry once, the earliest first, its held spreads, then its watched spreads, then its contracts", () => {
    render(<DeskBook {...props()} />);
    expect(order()).toEqual([
      // 12-04: watched only
      "w-dec04",
      // 12-18: the condor held as two spreads, calls first, each rule its own row's; then the
      // watched spread, nothing under it
      "h-calls", "h-puts", "w-dec18",
      // 12-31: the 4-leg condor, then the watched spread
      "h-ic", "w-dec31",
      // Contracts: the short leg's delta at 12-18, a row of its own (2026-11-17); the lone contract
      "w-dec18-delta", "w-lone",
      // the rule the service switched off, after the book
      "q-unknown",
    ]);
    // two sections, Spreads then Contracts (2026-11-17): each expiry's heading once in each
    expect(screen.queryByRole("region", { name: "Holdings" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Watchlist" })).toBeNull();
    expect([...document.querySelectorAll(".nxd-part")].map((x) => [
      x.querySelector("h2")!.textContent, ...[...x.querySelectorAll(".nxd-expiry h3")].map((h) => h.textContent)]))
      .toEqual([["Spreads", "20261204 · 38 DTE", "20261218 · 38 DTE", "20261231 · 38 DTE"], ["Contracts", "20261218 · 38 DTE", "20261231 · 38 DTE"]]);
  });

  it("joins a condor's two spreads with a bracket, and keeps a 4-leg holding one row", () => {
    render(<DeskBook {...props()} />);
    const bracket = row("h-calls").closest("[data-bracket]")!;
    expect(bracket.getAttribute("data-bracket")).toBe("condor");
    expect(bracket.contains(row("h-puts"))).toBe(true);
    // the 4-leg condor is bracketed with nothing, and is one row carrying all four legs
    expect(row("h-ic").closest("[data-bracket]")).toBeNull();
    expect(document.querySelectorAll('.nxd-row[data-ref="h-ic"]')).toHaveLength(1);
    // short first, as every place writes a structure's legs (2026-11-16)
    expect(cellText("h-ic", "legs")).toBe("−C7400 −P6300 +C7450 +P6250");
    expect(document.querySelectorAll("[data-bracket]")).toHaveLength(1);
  });

  it("writes each leg with its type marked for its colour and a short leg for its weight (#391)", () => {
    render(<DeskBook {...props()} />);
    expect(legMarks(cell("h-ic", "legs")!))
      .toEqual(["−C7400 short CALL", "−P6300 short PUT", "+C7450 long CALL", "+P6250 long PUT"]);
    // a watched spread's, and a rule's on a held spread
    expect(legMarks(cell("w-dec31", "legs")!)).toEqual(["−C7600 short CALL", "+C7650 long CALL"]);
    // a holding's own rule is on its row now: the holding's legs are its legs
    expect(legMarks(cell("h-calls", "legs")!)).toHaveLength(2);
  });

  it("draws a short leg's delta rule as a row of its own in Contracts, as a rule matching no spread (2026-11-17)", () => {
    render(<DeskBook {...props()} />);
    const spread = row("w-dec18").closest("li")!;
    expect(spread.contains(row("w-dec18-delta"))).toBe(false);
    expect(row("w-dec18-delta").dataset.nested).toBeUndefined();
    expect(row("w-dec18-delta").closest('[data-section="contracts"]')).toBeTruthy();
    // w-lone is a contract no watched spread holds: its own item, nested under nothing
    expect(row("w-lone").closest("li")!.querySelectorAll(".nxd-row")).toHaveLength(1);
    expect(row("w-lone").dataset.nested).toBeUndefined();
  });

  it("gives every rule its short form with its sentence to a pointer and a reader (#388), and no fill bar (2026-11-17)", () => {
    render(<DeskBook {...props()} />);
    const full = "|Δ| ≥ 0.20 — now −0.170, 0.030 away";
    expect(cellText("w-dec18-delta", "alarm")).toBe("|Δ| ≥ 0.20   \u22120.170  ↑0.030");
    const drawn = cell("w-dec18-delta", "alarm")!.querySelector<HTMLElement>(".nxd-v")!;
    expect(drawn.title).toBe(full);
    expect(drawn.getAttribute("aria-hidden")).toBe("true");
    expect(cell("w-dec18-delta", "alarm")!.querySelector(".sr-only")!.textContent).toBe(`rule ${full}`);
    // the arrowed distance says how close; a bar beside it said it again (the owner, 2026-11-17)
    expect(cellText("w-dec18", "alarm")).toMatch(/↑3\.60$/);
    expect(document.querySelectorAll("[role=progressbar], [role=meter], .nxp-progress, .nxd-fill, [data-fill]")).toHaveLength(0);
  });
});

describe("what each row says", () => {
  it("gives a held spread's rule its cost to close, positive as its holding's, and never its signed value (2026-11-16)", () => {
    // a rule on the held spread that is not its own (scope leg, as a wing's is), so its row is
    // drawn under the holding
    const held = (cost: number | null) => QUOTES.map((q) => q.id === "r-calls"
      ? { ...q, code: "1218_C7300 stop", scope: "leg", combo_value: -4.4, cost_to_close: cost } : q);
    render(<DeskBook {...props({ quotes: held(4.4) })} />);
    expect(cellText("r-calls", "value")).toBe("4.40");
    // and is read as what it says, to a reader that does not see the header
    expect(cell("r-calls", "value")!.querySelector(".sr-only")!.textContent).toBe("cost to close ");
    expect(cell("w-dec18", "value")!.querySelector(".sr-only")!.textContent).toBe("value ");
    cleanup();
    // not priced as a holding's: a dash, never the signed value in its place
    render(<DeskBook {...props({ quotes: held(null) })} />);
    expect(cellText("r-calls", "value")).toBe("—");
    // a watched spread keeps its signed value
    expect(cellText("w-dec18", "value")).toBe("\u22122.40");
  });

  it("gives a holding its Cost to close, P&L in the outcome colour, DTE and Manage-by", () => {
    const holdings: Holding[] = HOLDINGS.map((h) => h.id === "h-puts"
      ? { ...h, schedule: { dte_at_open: 45, on_pace: 1.5, pace_gap: -0.5, target: 1, stop: 4,
          target_dte: 11, manage_by_dte: 21, reached: null, manage_by_due: false } }
      : h);
    render(<DeskBook {...props({ holdings })} />);
    expect(cellText("h-calls", "value")).toBe("4.40");
    expect(cell("h-calls", "pnl")!.querySelector("[data-money]")!.getAttribute("data-outcome")).toBe("loss");
    expect(cellText("h-calls", "pnl")).toBe("−$240");
    expect(cellText("h-puts", "pnl")).toBe("+$100");
    expect(cell("h-puts", "pnl")!.querySelector("[data-money]")!.getAttribute("data-outcome")).toBe("gain");
    expect(cellText("h-puts", "dte")).toBe("38");
    expect(cellText("h-puts", "manage")).toBe("in 17d");
    // no schedule: no Manage-by to count to, said as a dash rather than a guess
    expect(cellText("h-calls", "manage")).toBe("—");
  });

  it("gives each holding its short leg's delta as the service serves it, with no rule on the leg", () => {
    // #318: each leg's own delta comes with the holding; the fixture has no rule on any held leg
    render(<DeskBook {...props()} />);
    expect(cellText("h-calls", "delta")).toBe("0.330");
    expect(cellText("h-puts", "delta")).toBe("−0.210");
    // a 4-leg holding: the larger of its two short legs, in size
    expect(cellText("h-ic", "delta")).toBe("−0.250");
  });

  it("prefers the served delta to a rule's on the same leg", () => {
    // both come from the Provider; the order #318 asks for is served first
    const leg: Entry = {
      ...QUOTES.find((q) => q.id === "w-dec18-delta")!, id: "r-leg", code: "US.SPXW261218C7300000",
      option_type: "CALL", held: true, scope: "leg", in_combos: [],
      positions: [{ id: "h-calls", name: "1218_C7300" }],
      quote: { name: "SPXW 261218 7300.00C", option_delta: 0.214 } as Entry["quote"], watched: 0.214,
    };
    render(<DeskBook {...props({ quotes: [...QUOTES, leg] })} />);
    expect(cellText("h-calls", "delta")).toBe("0.330");
  });

  it("falls back to the rule watching the leg where the service sent no deltas, then to a dash", () => {
    const leg: Entry = {
      ...QUOTES.find((q) => q.id === "w-dec18-delta")!, id: "r-leg", code: "US.SPXW261218C7300000",
      option_type: "CALL", held: true, scope: "leg", in_combos: [],
      positions: [{ id: "h-calls", name: "1218_C7300" }],
      quote: { name: "SPXW 261218 7300.00C", option_delta: 0.214 } as Entry["quote"], watched: 0.214,
    };
    const unserved = HOLDINGS.map((h) => ({ ...h, legs_delta: null }));
    render(<DeskBook {...props({ quotes: [...QUOTES, leg], holdings: unserved })} />);
    expect(cellText("h-calls", "delta")).toBe("0.214");
    // the position's own greeks are a signed sum over its legs, not the short leg's delta
    expect(cellText("h-puts", "delta")).toBe("—");
    // and the leg rule is a contract row of its own, not under its holding (2026-11-17)
    expect(row("h-calls").closest("li")!.contains(row("r-leg"))).toBe(false);
  });

  it("gives a 4-leg holding the larger of its two short legs' deltas, in size", () => {
    const leg = (id: string, code: string, type: string, d: number): Entry => ({
      ...QUOTES.find((q) => q.id === "w-lone")!, id, code, option_type: type, held: true, scope: "leg",
      in_combos: [], positions: [{ id: "h-ic", name: "1231_IC" }],
      quote: { name: id, option_delta: d } as Entry["quote"], watched: d,
    });
    const unserved = HOLDINGS.map((h) => ({ ...h, legs_delta: null }));
    render(<DeskBook {...props({ holdings: unserved, quotes: [...QUOTES,
      leg("r-c", "US.SPXW261231C7400000", "CALL", 0.12), leg("r-p", "US.SPXW261231P6300000", "PUT", -0.25)] })} />);
    expect(cellText("h-ic", "delta")).toBe("−0.250");
  });

  it("says a Level reached with a chip in the name cell, which never drops", () => {
    const holdings = HOLDINGS.map((h) => h.id === "h-calls"
      ? { ...h, schedule: { dte_at_open: 45, on_pace: 1.5, pace_gap: 2.9, target: 1, stop: 4,
          target_dte: 11, manage_by_dte: 21, reached: "stop" as const, manage_by_due: false } }
      : h);
    render(<DeskBook {...props({ holdings })} />);
    const chip = cell("h-calls", "name")!.querySelector(".nx-chip")!;
    expect(chip.getAttribute("data-kind")).toBe("stop");
    expect(chip.textContent).toBe("at stop");
  });

  it("hides the money and keeps the share captured when privacy is on", () => {
    render(<DeskBook {...props({ privacy: true })} />);
    for (const m of document.querySelectorAll("[data-money]")) expect(m.textContent).not.toMatch(/\d/);
    expect(cellText("h-puts", "captured")).toBe("50%");
  });
});

describe("how a rule looks in each state", () => {
  it("styles a fired entry signal as an opportunity, a fired risk rule as an alarm", () => {
    render(<DeskBook {...props()} />);
    expect(row("w-dec04").dataset.state).toBe("entry");
    expect(row("w-dec04").querySelector(".nx-chip")!.getAttribute("data-attention")).toBe("entry");
    // a holding's own rule ringing: on the holding's row, which it now is (2026-11-17)
    expect(row("h-calls").dataset.state).toBe("alarm");
    expect(row("h-calls").querySelector(".nx-chip")!.getAttribute("data-attention")).toBe("alarm");
    // calm rows carry no chip at all
    expect(row("w-dec18").dataset.state).toBe("calm");
    expect(row("w-dec18").querySelector(".nx-chip")).toBeNull();
  });

  it("carries the fault chip, and why, on a quarantined rule", () => {
    render(<DeskBook {...props()} />);
    expect(row("q-unknown").dataset.state).toBe("fault");
    expect(row("q-unknown").querySelector(".nx-chip")!.getAttribute("data-attention")).toBe("fault");
    expect(cellText("q-unknown", "alarm")).toBe("|Δ| ≥ 0.10 — the provider does not know its contract");
    // its sentence is its short form since #404 (one vocabulary), so it is drawn once, with no title
    // repeating it to a pointer
    expect(cell("q-unknown", "alarm")!.querySelector<HTMLElement>(".nxd-v")!.title).toBe("");
  });

  it("keeps muted and expired rules in a collapsed group, apart from the quarantined", () => {
    render(<DeskBook {...props()} />);
    const group = screen.getByText(/muted and expired/i).closest("details")!;
    expect(group.open).toBe(false);
    const names = [...group.querySelectorAll("li")].map((li) => li.textContent);
    expect(names).toHaveLength(2);
    // the page's one set of words for why a rule is off (part I)
    expect(names.join(" ")).toContain("muted by you");
    expect(names.join(" ")).toContain("expired");
    expect(group.textContent).not.toContain("261211");
  });

  it("says a held credit's stop as the price it is bought back at, quarantined or muted (review of #388)", () => {
    const stop = { code: "1218_C7300", option_type: "CMB", strike: 0, field: "mid_price", threshold: -4.05,
      direction: "below", compare: "signed", enabled: false,
      legs: [{ sign: -1, option_type: "CALL", strike: 7300 }, { sign: 1, option_type: "CALL", strike: 7350 }] } satisfies Partial<Monitor>;
    render(<DeskBook {...props({ monitors: [...MONITORS,
      monitor("q-stop", { ...stop, disabled_reason: "no-figure" }),
      monitor("m-stop", { ...stop, disabled_reason: "manual" })] })} />);
    const drawn = cell("q-stop", "alarm")!.querySelector<HTMLElement>(".nxd-v")!;
    expect(drawn.textContent).toBe("price ≥ 4.05 — its figure never arrives");
    // drawn short it is the sentence itself, so there is no longer one to say to a pointer
    expect(drawn.title).toBe("");
    const muted = [...screen.getByText(/muted and expired/i).closest("details")!.querySelectorAll<HTMLElement>(".nx-rule-short")]
      .filter((el) => el.textContent === "price ≥ 4.05");
    expect(muted.map((el) => el.title)).toEqual([""]);
  });

  it("changes only the fired entry row when entries are set to look like risk", () => {
    const states = () => Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].map((r) => [r.dataset.ref, r.outerHTML]));
    render(<DeskBook {...props()} />);
    const before = states();
    cleanup();
    render(<DeskBook {...props({ entryStyle: "risk" })} />);
    const after = states();
    // the markup is the same: the colour is the page's `data-entry`, which next.css answers, and
    // the browser suite measures; here, nothing in the rows themselves may differ
    expect(after).toEqual(before);
  });
});

describe("the inspector", () => {
  it("opens beside the table on selecting a row, with its legs, figures and Monitors", () => {
    render(<DeskBook {...props()} />);
    expect(screen.queryByRole("complementary", { name: /inspector/ })).toBeNull();
    fireEvent.click(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    const insp = screen.getByRole("complementary", { name: "inspector: 1218_C7300" });
    expect(within(insp).getByRole("heading", { name: "1218_C7300" })).toBeTruthy();
    // its legs in its head, as its card in the phone's book draws them (the owner, 2026-12-24)
    expect(legMarks(insp.querySelector(".nxp-head .nxp-legs")!)).toEqual(["−C7300 short CALL", "+C7350 long CALL"]);
    expect(within(insp).getByText("cost to close").nextElementSibling!.textContent).toBe("4.40");
    // its Monitors, each with its sentence
    expect(insp.textContent).toContain("price ≥ 4.00 — now 4.40, past it by 0.40");
    // the condor's other spread is one step away
    fireEvent.click(within(insp).getByRole("button", { name: /condor with 1218_P6400/ }));
    expect(screen.getByRole("complementary", { name: "inspector: 1218_P6400" })).toBeTruthy();
    expect(row("h-puts").dataset.selected).toBe("");
  });

  it("is not modal: the table stays in the page, operable, and Escape or close shuts it", () => {
    render(<DeskBook {...props()} />);
    fireEvent.click(within(row("w-dec18")).getByRole("button", { name: "1218_P7150" }));
    const insp = screen.getByRole("complementary", { name: "inspector: 1218_P7150" });
    expect(insp.getAttribute("aria-modal")).toBeNull();
    expect(insp.closest("[data-poll]")).toBeNull();
    expect(insp.textContent).toMatch(/price ≥ /);
    // another row is still one click away
    fireEvent.click(within(row("w-dec31")).getByRole("button", { name: "1231_C7600" }));
    expect(screen.getByRole("complementary", { name: "inspector: 1231_C7600" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: /inspector/ })).toBeNull();
    fireEvent.click(within(row("w-dec31")).getByRole("button", { name: "1231_C7600" }));
    fireEvent.click(screen.getByRole("button", { name: "close the inspector" }));
    expect(screen.queryByRole("complementary", { name: /inspector/ })).toBeNull();
  });

  it("lists every figure, the ones the columns dropped or the viewer hid included", () => {
    document.cookie = "ui_cols_combo=pnl.legs;path=/";
    render(<DeskBook {...props()} />);
    expect(cell("h-calls", "pnl")).toBeNull();
    fireEvent.click(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    const insp = screen.getByRole("complementary", { name: /inspector/ });
    // its P&L leads the inspector, as it leads the phone's sheet (part J)
    expect(insp.querySelector("[data-section='level'] [data-money]")!.textContent).toBe("−$240");
  });

  it("closes when its row leaves the book", () => {
    const { rerender } = render(<DeskBook {...props()} />);
    fireEvent.click(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    rerender(<DeskBook {...props({ holdings: HOLDINGS.filter((h) => h.id !== "h-calls") })} />);
    expect(screen.queryByRole("complementary", { name: /inspector/ })).toBeNull();
  });

  it("stays shut when the row comes back, as after one failed valuation", () => {
    const { rerender } = render(<DeskBook {...props()} />);
    fireEvent.click(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    rerender(<DeskBook {...props({ holdings: null, holdingsError: "/positions/values → 502" })} />);
    expect(screen.queryByRole("complementary", { name: /inspector/ })).toBeNull();
    rerender(<DeskBook {...props()} />);
    expect(screen.queryByRole("complementary", { name: /inspector/ })).toBeNull();
  });

  it("leaves an Escape that closes the column picker to the picker", async () => {
    render(<DeskBook {...props()} />);
    await userEvent.click(within(row("w-dec18")).getByRole("button", { name: "1218_P7150" }));
    await userEvent.click(screen.getByRole("button", { name: "book columns" }));
    await screen.findByRole("group", { name: "book columns" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("group", { name: "book columns" })).toBeNull());
    expect(screen.getByRole("complementary", { name: "inspector: 1218_P7150" })).toBeTruthy();
    // and the next Escape, from the table, is the inspector's
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("complementary", { name: /inspector/ })).toBeNull();
  });

  it("leaves an Escape inside a dialog drawn outside the desk, as Settings is, to that dialog", async () => {
    render(<><DeskBook {...props()} /><div role="dialog" aria-label="Settings"><input aria-label="code" /></div></>);
    await userEvent.click(within(row("w-dec18")).getByRole("button", { name: "1218_P7150" }));
    await userEvent.click(screen.getByLabelText("code"));
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("complementary", { name: "inspector: 1218_P7150" })).toBeTruthy();
  });

  it("takes the focus when it opens and gives it back to the row when it closes", async () => {
    render(<DeskBook {...props()} />);
    const name = within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" });
    expect(name.getAttribute("aria-controls")).toBeNull();
    await userEvent.click(name);
    const insp = screen.getByRole("complementary", { name: "inspector: 1218_C7300" });
    expect(name.getAttribute("aria-expanded")).toBe("true");
    expect(name.getAttribute("aria-controls")).toBe(insp.id);
    expect(insp.contains(document.activeElement)).toBe(true);
    await userEvent.click(within(insp).getByRole("button", { name: "close the inspector" }));
    expect(document.activeElement).toBe(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    // and by Escape
    await userEvent.click(within(row("w-dec31")).getByRole("button", { name: "1231_C7600" }));
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(within(row("w-dec31")).getByRole("button", { name: "1231_C7600" }));
  });

  it("puts no ARIA state on a row that has no role to carry it", () => {
    render(<DeskBook {...props()} />);
    fireEvent.click(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    for (const r of document.querySelectorAll(".nxd-row")) {
      if (!r.getAttribute("role")) expect(r.getAttribute("aria-selected")).toBeNull();
    }
  });

  it("says how many contracts, and hides the count under privacy, which would give the size away", () => {
    render(<DeskBook {...props()} />);
    fireEvent.click(within(row("h-ic")).getByRole("button", { name: "1231_IC held" }));
    let insp = screen.getByRole("complementary", { name: /inspector/ });
    expect(within(insp).getByText("contracts").nextElementSibling!.textContent).toBe("×2");
    cleanup();
    render(<DeskBook {...props({ privacy: true })} />);
    fireEvent.click(within(row("h-ic")).getByRole("button", { name: "1231_IC held" }));
    insp = screen.getByRole("complementary", { name: /inspector/ });
    expect(within(insp).getByText("contracts").nextElementSibling!.textContent).not.toMatch(/\d/);
    expect(document.querySelector(".nxd")!.textContent).not.toMatch(/×\d/);
  });
});

describe("with the inspector open, the table stays live", () => {
  it("updates a figure in the table, and in the inspector, when new figures arrive", () => {
    const { rerender } = render(<DeskBook {...props()} />);
    fireEvent.click(within(row("h-ic")).getByRole("button", { name: "1231_IC held" }));
    const moved = HOLDINGS.map((h) => h.id === "h-calls" ? { ...h, cost_to_close: 5.1, pnl: -310 } : h);
    rerender(<DeskBook {...props({ holdings: moved })} />);
    expect(screen.getByRole("complementary", { name: "inspector: 1231_IC" })).toBeTruthy();
    expect(cellText("h-calls", "value")).toBe("5.10");
    expect(cellText("h-calls", "pnl")).toBe("−$310");
  });

  it("on the page's own poll, in session", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    // a Monday in the session, so the page polls; only the clock and the interval are faked
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date("2026-11-09T15:00:00Z") });
    let holdings: Holding[] = HOLDINGS;
    const health = {
      db: true, provider: { name: "moomoo", ok: true },
      monitor: { last_sweep_at: "x", alarms: { label: "active", bad: false }, fetched_at: "x" },
      settings: { sweep_seconds: 15, expired_retention_days: 7, manage_by_dte: 21, display_tz: "Asia/Singapore" },
    };
    window.fetch = ((url: string) => {
      const path = String(url).replace(/^.*\/api/, "");
      const body = path === "/quotes" ? QUOTES : path === "/monitors" ? MONITORS
        : path === "/health" ? health : path === "/positions/values" ? holdings
          : payoffAnswer(path) ?? volAnswer(path) ?? [];
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    }) as unknown as typeof fetch;
    render(<Next />);
    await waitFor(() => expect(cellText("h-calls", "value")).toBe("4.40"));
    fireEvent.click(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    const insp = screen.getByRole("complementary", { name: "inspector: 1218_C7300" });

    holdings = HOLDINGS.map((h) => h.id === "h-calls" ? { ...h, cost_to_close: 5.1 } : h);
    await act(async () => { vi.advanceTimersByTime(15_000); });
    await waitFor(() => expect(cellText("h-calls", "value")).toBe("5.10"));
    expect(insp.isConnected).toBe(true);
    expect(within(insp).getByText("cost to close").nextElementSibling!.textContent).toBe("5.10");
  });
});

describe("one column set, in session and out of it (#372)", () => {
  const scheduled: Holding[] = HOLDINGS.map((h) => ({
    ...h, schedule: { dte_at_open: 45, on_pace: 1.23, pace_gap: 0.47, target: 1, stop: 4,
      target_dte: 11, manage_by_dte: 21, reached: null, manage_by_due: false },
  }));
  const ONE_SET = ["name", "legs", "value", "pnl", "captured", "delta", "strip", "dte", "manage", "alarm"];

  for (const session of [true, false]) {
    it(`draws the one set, the pace gap in the value column, ${session ? "in" : "outside"} the session`, () => {
      render(<DeskBook {...props({ session, holdings: scheduled })} />);
      expect(headers()).toEqual(ONE_SET);
    });
  }

  it("draws no on-pace column and no DTE → manage-by", () => {
    render(<DeskBook {...props({ holdings: scheduled })} />);
    expect(COLUMNS.map((c) => c.key)).toEqual(ONE_SET);
    expect(cell("h-calls", "on_pace")).toBeNull();
    expect(cell("h-calls", "to_manage")).toBeNull();
    expect(document.querySelector(".nxd-head")!.textContent).not.toContain("DTE → manage-by");
    expect(document.querySelector(".nxd-head")!.textContent).not.toContain("on pace");
  });

  it("says only what the service served: the cost with the schedule's own pace gap, the cost alone, or a dash", () => {
    const mixed = scheduled.map((h) => h.id === "h-ic" ? { ...h, schedule: null }
      : h.id === "h-puts" ? { ...h, cost_to_close: null } : h);
    render(<DeskBook {...props({ holdings: mixed })} />);
    // one field (the owner, 2026-11-16): no pace gap column
    expect(cell("h-calls", "pace_gap")).toBeNull();
    expect(cellText("h-calls", "value")).toBe("4.40 +0.47");
    expect(cellText("h-calls", "captured")).toBe("50%");
    // no Opened, no schedule: the cost alone, nothing drawn in the gap's place
    expect(cellText("h-ic", "value")).toBe("1.00");
    // no cost: a dash, and no gap without the figure it is measured on
    expect(cellText("h-puts", "value")).toBe("—");
  });

  /** What a screen reader hears from a cell: its text, less anything hidden from it. */
  const heard = (el: Element): string => [...el.childNodes].map((n) => n.nodeType === Node.TEXT_NODE ? n.textContent
    : (n as Element).getAttribute("aria-hidden") === "true" ? "" : heard(n as Element)).join("");

  it("writes the pace gap compactly beside the cost, signed and coloured, and says both in words (owner, #379, 2026-11-16)", () => {
    // the gap is cost to close less on pace: positive is BEHIND the plan, the bad way
    const mixed = scheduled.map((h) => h.id === "h-puts"
      ? { ...h, schedule: { ...h.schedule!, pace_gap: -0.5 } } : h.id === "h-ic" ? { ...h, schedule: null } : h);
    render(<DeskBook {...props({ holdings: mixed })} />);
    const behind = cell("h-calls", "value")!.querySelector<HTMLElement>(".nxd-v")!;
    expect(behind.textContent).toBe("4.40 +0.47");
    // the gap alone in the outcome's colour, never the cost
    expect(behind.querySelector<HTMLElement>("[data-outcome]")!.textContent).toBe("+0.47");
    expect(behind.querySelector<HTMLElement>("[data-outcome]")!.dataset.outcome).toBe("loss");
    expect(behind.title).toBe("cost to close 4.40, pace gap behind by 0.47");
    // the true minus sign, not a hyphen
    const ahead = cell("h-puts", "value")!.querySelector<HTMLElement>(".nxd-v")!;
    expect(ahead.textContent).toBe("1.00 \u22120.50");
    expect(ahead.querySelector<HTMLElement>("[data-outcome]")!.dataset.outcome).toBe("gain");
    expect(ahead.title).toBe("cost to close 1.00, pace gap ahead by 0.50");
    // a screen reader hears the words, never "plus" or "minus"
    expect(heard(cell("h-calls", "value")!)).toBe("cost to close 4.40, pace gap behind by 0.47");
    expect(heard(cell("h-puts", "value")!)).toBe("cost to close 1.00, pace gap ahead by 0.50");
    expect(heard(cell("h-ic", "value")!)).toBe("cost to close 1.00");
  });

  it("says the pace gap in words in the inspector, in the table cell's colour", () => {
    render(<DeskBook {...props({ holdings: scheduled })} />);
    fireEvent.click(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    const insp = screen.getByRole("complementary", { name: /inspector/ });
    const dd = within(insp).getByText("pace gap").nextElementSibling!;
    expect(dd.textContent).toBe("behind by 0.47");
    expect(dd.getAttribute("data-outcome")).toBe("loss");
  });

  for (const session of [true, false]) {
    it(`says on pace in the inspector ${session ? "in" : "outside"} the session, and no DTE → manage-by`, () => {
      const mixed = scheduled.map((h) => h.id === "h-ic" ? { ...h, schedule: null } : h);
      render(<DeskBook {...props({ session, holdings: mixed })} />);
      fireEvent.click(within(row("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
      let insp = screen.getByRole("complementary", { name: /inspector/ });
      const terms = () => [...insp.querySelectorAll(".nxd-kv dt")].map((d) => d.textContent);
      // its label has an icon beside it, which says what it means (2026-12-23)
      const onPace = within(insp).getByText("on pace").closest("dt")!;
      expect(onPace.nextElementSibling!.textContent).toBe("1.23");
      expect(within(onPace).getByRole("button", { name: "about on pace" })).toBeTruthy();
      expect(within(insp).getByText("pace gap").nextElementSibling!.textContent).toBe("behind by 0.47");
      // beside the pace gap it is the plan of, and its two parts each said once
      expect(terms().indexOf("pace gap") - terms().indexOf("on pace")).toBe(1);
      expect(terms()).not.toContain("DTE → manage-by");
      // the DTE said once, in the line under its name (part K's rule, on the desk too)
      expect(terms()).not.toContain("DTE");
      expect(insp.textContent!.match(/\b\d+ DTE\b/g)!.filter((t) => !t.startsWith("21 ")).length).toBe(1);
      // manage-by as days left, its threshold as detail (part F)
      expect(within(insp).getByText("manage-by").nextElementSibling!.textContent).toBe("in 17d at 21 DTE");
      // a holding with no schedule says so, in its exit schedule
      fireEvent.click(within(row("h-ic")).getByRole("button", { name: "1231_IC held" }));
      insp = screen.getByRole("complementary", { name: /inspector/ });
      expect(insp.querySelector("[data-section='schedule']")!.textContent).toContain("no schedule — Opened not recorded");
    });
  }

  it("leaves when the holdings were valued, outside the session, to the page's status line (2026-12-17)", () => {
    // the page says it once, after its clock (NextPage's market-closed line); the book says nothing
    render(<DeskBook {...props({ session: false, holdingsAt: "23:14:05" })} />);
    expect(screen.queryByText(/market closed/)).toBeNull();
  });

  it("says nothing of it in the session, where the holdings are polled (#371)", () => {
    render(<DeskBook {...props({ session: true, holdingsAt: "23:14:05" })} />);
    expect(document.querySelector(".nx-status-session")).toBeNull();
  });
});

describe("the columns", () => {
  it("carry over the old page's column choice", () => {
    document.cookie = "ui_cols_combo=pnl.legs.delta;path=/";
    render(<DeskBook {...props()} />);
    expect(headers()).toEqual(["name", "value", "captured", "strip", "dte", "manage", "alarm"]);
  });

  it("break nothing for a viewer who had the pace gap's column in their choice (2026-11-16)", async () => {
    document.cookie = "ui_cols_combo=pace_gap.delta;path=/";
    render(<DeskBook {...props()} />);
    // the value column, which draws the gap now, is drawn; the old key hides nothing
    expect(headers()).toEqual(["name", "legs", "value", "pnl", "captured", "strip", "dte", "manage", "alarm"]);
    await userEvent.click(screen.getByRole("button", { name: "book columns" }));
    const offered = await screen.findByRole("group", { name: "book columns" });
    expect(offered.textContent).toContain("value");
    expect(offered.textContent).not.toContain("pace gap");
  });

  it("stop at the first that does not fit, rather than skipping to a narrower one (ADR 0008)", () => {
    // P&L is too wide for what is left; delta, after it, would fit on its own
    const widths: Record<string, number> = { name: 100, value: 50, pnl: 400, delta: 40, dte: 30 };
    const widthOf = (k: string) => widths[k] ?? 60;
    expect(fitColumns(300, new Set(), widthOf).map((c) => c.key)).toEqual(["name", "value"]);
    // hiding P&L is how room is made for what follows it, and the picker offers exactly that
    expect(fitColumns(300, new Set(["pnl"]), widthOf).map((c) => c.key))
      .toEqual(["name", "value", "delta", "dte", "manage"]);
    // the picker offers what ticking would draw: nothing behind P&L until P&L is hidden
    expect(offerable(300, new Set(), widthOf).has("delta")).toBe(false);
    expect(offerable(300, new Set(["pnl"]), widthOf).has("delta")).toBe(true);
  });

  /** Every row the owner's book draws, as the table does. */
  const ownerRows = (): DeskRow[] => tableRows(placeBook(QUOTES, HOLDINGS, MONITORS));

  it("drop in exactly the survival order as the room shrinks: the rule first, the value last", () => {
    const rows = ownerRows();
    const widthOf = (key: string) => key === NAME_WITH_DISTANCE
      ? Math.ceil(charsOf(COLUMNS.find((c) => c.key === "name")!, rows, false, true, true) * 8)
      : Math.ceil(charsOf(COLUMNS.find((c) => c.key === key)!, rows, false, true) * 8);
    const all = COLUMNS.reduce((n, c) => n + widthOf(c.key), 0);
    const dropped: string[] = [];
    let before = COLUMNS.map((c) => c.key);
    for (let room = all; room >= widthOf("name"); room -= 1) {
      const now = fitColumns(room, new Set(), widthOf).map((c) => c.key);
      dropped.push(...before.filter((k) => !now.includes(k)));
      before = now;
    }
    // the reverse of value (with its pace gap), P&L, Δ, DTE, manage-by, SPX → short, captured, legs, rule
    expect(dropped).toEqual(["alarm", "legs", "captured", "strip", "manage", "dte", "delta", "pnl", "value"]);
    expect(before).toEqual(["name"]);
    // and wherever the rule's column has dropped, what is kept leaves the name room for each rule's
    // distance (the owner, 2026-11-17)
    for (let room = widthOf(NAME_WITH_DISTANCE); room <= all; room += 7) {
      const kept = fitColumns(room, new Set(), widthOf).map((c) => c.key);
      if (kept.includes("alarm")) continue;
      const used = kept.reduce((n, k) => n + widthOf(k === "name" ? NAME_WITH_DISTANCE : k), 0);
      expect(used, `${room}px`).toBeLessThanOrEqual(room);
    }
    expect(PRIORITY).toEqual(["value", "pnl", "delta", "dte", "manage", "strip", "captured", "legs", "alarm"]);
  });

  it("are dropped widest last (ADR 0008)", () => {
    const rows = ownerRows();
    for (const session of [true, false]) {
      const width = (key: string) => charsOf(COLUMNS.find((c) => c.key === key)!, rows, false, session);
      expect(Math.max(...PRIORITY.map(width))).toBe(width(PRIORITY[PRIORITY.length - 1]!));
    }
    // and every column but the pinned name is in the order exactly once
    expect([...PRIORITY].sort()).toEqual(COLUMNS.map((c) => c.key).filter((k) => k !== "name").sort());
  });
});

describe("the column choice is shared with /opt, and only the desk's part of it is changed", () => {
  it("puts back only the columns the desk offers on show all", async () => {
    document.cookie = "ui_cols_combo=expiry.gamma.pnl.theta.vega;path=/";
    render(<DeskBook {...props()} />);
    await userEvent.click(screen.getByRole("button", { name: "book columns" }));
    const picker = await screen.findByRole("group", { name: "book columns" });
    await userEvent.click(within(picker).getByText("show all"));
    expect([...readHidden()].sort()).toEqual(["expiry", "gamma", "theta", "vega"]);
    expect(headers()).toContain("pnl");
  });

  it("loads a cookie that hid the retired columns, hides nothing for them, and resets them (#372)", async () => {
    document.cookie = "ui_cols_combo=gamma.on_pace.to_manage;path=/";
    render(<DeskBook {...props()} />);
    expect(headers()).toEqual(COLUMNS.map((c) => c.key));
    await userEvent.click(screen.getByRole("button", { name: "book columns" }));
    const picker = await screen.findByRole("group", { name: "book columns" });
    // the picker offers no column that is not drawn
    expect(within(picker).queryByText("on pace")).toBeNull();
    expect(within(picker).queryByText("DTE → manage-by")).toBeNull();
    await userEvent.click(within(picker).getByText("show all"));
    // the old page's keys stay; the desk's, retired ones included, are cleared
    expect([...readHidden()]).toEqual(["gamma"]);
  });

  it("keeps a choice another tab made since this one read the cookie", async () => {
    document.cookie = "ui_cols_combo=pnl;path=/";
    render(<DeskBook {...props()} />);
    document.cookie = "ui_cols_combo=gamma.pnl;path=/";
    await userEvent.click(screen.getByRole("button", { name: "book columns" }));
    const picker = await screen.findByRole("group", { name: "book columns" });
    await userEvent.click(within(picker).getByRole("checkbox", { name: "Δ" }));
    expect([...readHidden()].sort()).toEqual(["delta", "gamma", "pnl"]);
  });
});

describe("what the holdings section says when there are no figures", () => {
  it("says the valuation failed instead of figures, and keeps the rules on held contracts", () => {
    render(<DeskBook {...props({ holdings: null, holdingsError: "/positions/values → 502" })} />);
    // in plain words, what was thrown one tap away (part N)
    const note = screen.getByText(/^the holdings could not be valued — /);
    expect(note.textContent).toBe("the holdings could not be valued — the service failed (502); refresh to try againdetails/positions/values → 502");
    expect(note.querySelector("details[data-raw] summary")!.textContent).toBe("details");
    const unplaced = screen.getByTestId("unplaced");
    expect(unplaced.querySelector('[data-ref="r-calls"]')).toBeTruthy();
    expect(unplaced.querySelector('[data-ref="r-ic"]')).toBeTruthy();
  });

  it("says it is valuing; nothing about a book with nothing held but watches; and one line for an empty book", () => {
    render(<DeskBook {...props({ holdings: null })} />);
    expect(screen.getByText("valuing…")).toBeTruthy();
    cleanup();
    render(<DeskBook {...props({ holdings: [] })} />);
    expect(screen.queryByText(/^nothing/)).toBeNull();
    cleanup();
    render(<DeskBook {...props({ holdings: [], quotes: [], monitors: [] })} />);
    expect(screen.getAllByText(/^nothing/).map((n) => n.textContent)).toEqual(["nothing held or watched"]);
  });
});

describe("a combo that only partly overlaps a holding (#346)", () => {
  const overlap = (over: Partial<BookProps> = {}) =>
    props({ quotes: OVERLAP_QUOTES, holdings: OVERLAP_HOLDINGS, monitors: OVERLAP_MONITORS, ...over });
  const note = (id: string) =>
    row(id).closest("li")!.querySelector<HTMLElement>("[data-overlap]")?.textContent ?? null;

  it("is drawn among the watched spreads with no note under it, and the holding keeps its own rules", () => {
    render(<DeskBook {...overlap()} />);
    // Spreads: the held spreads first, each with the rules under it but its own value rule, on its
    // row; then the watched spreads, the three that name a contract no holding holds among them.
    // Contracts: 1231_7700, a holding of one call (2026-11-17), its own mid rule its row's; then the
    // delta on 1231_8050's short leg, a contract row of its own (2026-11-17)
    expect(order()).toEqual([
      "h-8050", "h-ic", "r-ic-calls", "h-7200",
      "r-8100", "w-7700", "r-ratio",
      "h-7700", "r-8050-delta", "w-8150-delta",
    ]);
    // each names a contract its holding does not hold: C8150, C7750, a second C7250
    for (const id of ["r-8100", "w-7700", "r-ratio"]) expect(row(id).dataset.nested).toBeUndefined();
    // a wing of a held condor under the holding; a single contract on its leg a row of its own
    // in Contracts (2026-11-17)
    expect(row("h-8050").closest("li")!.contains(row("r-8050-delta"))).toBe(false);
    expect(row("h-ic").closest("li")!.contains(row("r-ic-calls"))).toBe(true);
    // what each shares is said in its inspector, not under its row (the owner, 2026-11-17)
    for (const id of ["r-8100", "w-7700", "r-ratio", "r-ic-calls"]) expect(note(id), id).toBeNull();
    expect(row("r-8100").dataset.nested).toBeUndefined();
  });

  it("gives its own value, as every watched spread's, not the cost to close of the shared leg", () => {
    render(<DeskBook {...overlap()} />);
    expect(cellText("r-8100", "value")).toBe("−0.60");
    expect(cellText("w-7700", "value")).toBe("−1.50");
    // a ratio IS served a cost to close (its contracts counted once each): drawn as a watched
    // spread, it shows its own value instead
    expect(cellText("r-ratio", "value")).toBe("−0.40");
    // a wing of a held condor reads its own two contracts' cost to close, not its signed value
    expect(cellText("r-ic-calls", "value")).toBe("1.30");
  });

  it("lists no cost to close in its inspector: it is watched, and its note says what it shares (2026-11-16)", () => {
    render(<DeskBook {...overlap()} />);
    fireEvent.click(within(row("r-8100")).getByRole("button", { name: "1231_8100" }));
    const insp = screen.getByRole("complementary", { name: "inspector: 1231_8100" });
    const labels = [...within(insp).getByRole("group", { name: "figures" }).querySelectorAll("dt")].map((d) => d.textContent);
    // its value and Δ are its main line's (2026-12-24)
    expect(labels).toEqual(["Γ", "Θ", "ν"]);
  });

  it("says it in the inspector too, and the note survives privacy, having no $ and no count in it", () => {
    render(<DeskBook {...overlap({ privacy: true })} />);
    // not under its row (2026-11-17): the inspector says it
    expect(note("r-8100")).toBeNull();
    fireEvent.click(within(row("r-8100")).getByRole("button", { name: "1231_8100" }));
    const insp = screen.getByRole("complementary", { name: "inspector: 1231_8100" });
    expect(insp.querySelector("[data-overlap]")!.textContent).toBe("shares C8100 with 1231_8050");
  });

  it("is no longer among the holding's rules in its inspector", () => {
    render(<DeskBook {...overlap()} />);
    fireEvent.click(within(row("h-8050")).getByRole("button", { name: "1231_8050 held" }));
    const insp = screen.getByRole("complementary", { name: "inspector: 1231_8050" });
    const monitors = within(insp).getByRole("heading", { name: "Rules" }).parentElement!;
    // its own value rule alone: the delta on its short leg is a contract row (2026-11-17)
    expect(monitors.querySelectorAll(".nxd-monitor")).toHaveLength(1);
    expect(monitors.textContent).not.toContain("now −0.60");
  });
});
