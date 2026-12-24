/** The strike strip (#297): a spread's short and long strikes on a scale, SPX's derived price as a
 *  dot, the short leg's Δ on its strike and the distance from SPX to the short strike in points and
 *  σ — every figure the service's (`short_strikes`, `spx`, `spx_reason`), drawn in both
 *  arrangements: the desk's rows and inspector, the phone's cards and sheet. Behaviour only; the
 *  layout is measured in the browser suite (`__browser__/StrikeStrip*.test.tsx`).
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Entry, Holding } from "../shared/api";
import type { BookProps } from "../Book";
import { DeskBook } from "../desk/DeskBook";
import { COLUMNS, type DeskRow } from "../desk/columns";
import { PhoneBook } from "../phone/PhoneBook";
import { StrikeStrip } from "../StrikeStrip";
import { cellWords, compactWords, distanceWords, joinStrips, nearest, scaleOf, slideRow, stripOfEntry, stripOfHolding, type Strip } from "../strip";
import { HOLDINGS, MONITORS, QUOTES, served } from "../testing/ownerBook";
import { legMarks } from "../testing/legs";

/** What the strip's caption says, line by line: each short strike's name is drawn as a leg (#391),
 *  so a line is read whole rather than found as one text node. */
const said = (fig: HTMLElement) => [...fig.querySelectorAll("figcaption > span")].map((l) => l.textContent);

afterEach(cleanup);

/** a lone long put held as a hedge: a holding, and no spread — no short strike for SPX to near */
const HEDGE: Holding = {
  ...HOLDINGS[0]!, id: "h-hedge", name: "1218_P6000L", legs: [{ side: "long", option_type: "PUT", strike: 6000 }],
  legs_delta: { "US.SPXW261218P6000000": -0.05 }, short_strikes: [],
};

const holding = (id: string) => HOLDINGS.find((h) => h.id === id)!;
const quote = (id: string) => QUOTES.find((q) => q.id === id)!;

/** a row with SPX's price gone, as with IB Gateway as the Provider (ADR 0024): the service still
 *  serves each short strike and its Δ, and only the distances are null */
const REASON = "the Provider gives no option premium to derive it from";
function bare<T extends Entry | Holding>(row: T): T {
  return {
    ...row, spx: null, spx_reason: REASON,
    short_strikes: row.short_strikes.map((s) => ({ ...s, points: null, sigma: null, one_sigma: null })),
  };
}

describe("what a strip is made of", () => {
  it("takes a holding's short strikes as served and its long strikes from its legs", () => {
    const s = stripOfHolding(holding("h-puts"))!;
    expect(s.shorts.map((k) => [k.strike, k.delta, k.points])).toEqual([[6400, -0.21, 500.5]]);
    expect(s.longs).toEqual([{ option_type: "PUT", strike: 6350 }]);
    expect([s.spx, s.reason]).toEqual([6900.5, null]);
  });

  it("draws none for a holding with no short leg, as for a single contract: there is no short strike to place", () => {
    expect(stripOfHolding(HEDGE)).toBeNull();
  });

  it("takes a watched spread's long strikes from its plus legs, and draws none for a single contract", () => {
    const s = stripOfEntry(quote("w-dec31"))!;
    expect(s.shorts.map((k) => k.strike)).toEqual([7600]);
    expect(s.longs).toEqual([{ option_type: "CALL", strike: 7650 }]);
    expect(stripOfEntry(quote("w-lone"))).toBeNull();
  });

  it("joins a condor held as two spreads into one strip", () => {
    const s = joinStrips(stripOfHolding(holding("h-calls"))!, stripOfHolding(holding("h-puts"))!);
    expect(s.shorts.map((k) => k.strike)).toEqual([7300, 6400]);
    expect(s.longs.map((k) => k.strike)).toEqual([7350, 6350]);
  });

  it("names the short strike SPX is nearest by the served points, a strike already passed first", () => {
    // the 4-leg condor: the call at 7400 is 499.50 away, the put at 6300 600.50
    expect(nearest(stripOfHolding(holding("h-ic"))!)!.strike).toBe(7400);
    const past = { ...stripOfHolding(holding("h-ic"))!,
      shorts: [served("2026-12-31", "CALL", 7400, 0.12, 38), served("2026-12-31", "PUT", 6950, -0.6, 38)] };
    expect(nearest(past)!.strike).toBe(6950);
    expect(nearest(stripOfHolding(bare(holding("h-ic")))!)).toBeNull();
  });

  it("says a distance compactly for the saved table: whole points, σ, the sign where past it (#400)", () => {
    expect(compactWords(served("2026-12-18", "PUT", 6400, -0.21, 38))).toBe("501 · 1.25σ");
    expect(compactWords(served("2026-12-18", "PUT", 7150, -0.6, 38))).toBe("−250 · −0.62σ");
    expect(compactWords({ ...served("2026-12-18", "PUT", 6400, -0.21, 38), sigma: null })).toBe("501");
    expect(compactWords({ ...served("2026-12-18", "PUT", 6400, -0.21, 38), points: null, sigma: null })).toBe("—");
    // under half a point either side rounds to nothing, which has no sign
    expect(compactWords({ ...served("2026-12-18", "PUT", 6400, -0.21, 38), points: -0.3, sigma: -0.001 })).toBe("0 · 0.00σ");
    expect(compactWords({ ...served("2026-12-18", "PUT", 6400, -0.21, 38), points: 0.3, sigma: 0.001 })).toBe("0 · 0.00σ");
  });

  it("says a distance in points and σ, away or past it, and a dash without one", () => {
    expect(distanceWords(served("2026-12-18", "PUT", 6400, -0.21, 38))).toBe("500.50 pts · 1.25σ away");
    expect(distanceWords(served("2026-12-18", "PUT", 7150, -0.6, 38))).toBe("249.50 pts · 0.62σ past it");
    expect(distanceWords({ ...served("2026-12-18", "PUT", 6400, -0.21, 38), sigma: null })).toBe("500.50 pts away");
    expect(distanceWords({ ...served("2026-12-18", "PUT", 6400, -0.21, 38), points: null, sigma: null })).toBe("—");
    expect(cellWords(stripOfHolding(holding("h-puts"))!)).toBe("500.50 pts · 1.25σ");
    // already past its strike: the row's words carry the minus, as the served points do
    expect(cellWords(stripOfEntry(quote("w-dec18"))!)).toBe("−249.50 pts · −0.62σ");
    expect(cellWords(stripOfHolding(bare(holding("h-puts")))!)).toBe("—");
  });

  it("places every strike and SPX inside the scale, in order", () => {
    const s = stripOfHolding(holding("h-ic"))!;
    const at = scaleOf(s);
    const xs = [6250, 6300, 6900.5, 7400, 7450].map(at);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    for (const x of xs) expect(x > 0 && x < 100).toBe(true);
  });
});

describe("a row of labels, slid so each can be read (2026-12-24)", () => {
  const label = (middle: number, width = 40) => ({ middle, width });
  const box = { left: 0, right: 300 };

  it("leaves labels that fit, and moves only the one that does not, the shorter way", () => {
    expect(slideRow([label(80), label(200)], [{ left: 250, right: 280 }], box)).toEqual([0, 0]);
    expect(slideRow([label(80), label(235)], [{ left: 250, right: 280 }], box)).toEqual([0, -8]);
    expect(slideRow([label(235)], [{ left: 200, right: 220 }], box)).toEqual([8]);
    expect(slideRow([label(10)], [], box)).toEqual([10]);
  });

  it("gives a label nearly touching what it must clear its 3px too, and leaves it there only where no place has them", () => {
    // 0.4px over the block, 1px short of it, and just clear enough to stand
    expect(slideRow([label(230.4)], [{ left: 250, right: 280 }], box)[0]).toBeCloseTo(-3.4);
    expect(slideRow([label(229)], [{ left: 250, right: 280 }], box)).toEqual([-2]);
    expect(slideRow([label(227)], [{ left: 250, right: 280 }], box)).toEqual([0]);
    // no room to move, so it stands: a line under the strip would be worse
    expect(slideRow([label(229)], [{ left: 250, right: 280 }], { left: 208.5, right: 300 })).toEqual([0]);
    // and never the last of it given up so that another may move clear
    expect(slideRow([label(229), label(310)], [{ left: 250, right: 280 }], { left: 208.5, right: 340 })).toEqual([0, 0]);
  });

  it("moves a neighbour too where moving one is not enough, their order kept and a gap between them", () => {
    // the right one stops at 247, so the left one gives way: 247 - 40 - 6 - 20 = 181
    expect(slideRow([label(200), label(235)], [{ left: 250, right: 280 }], { left: 160, right: 300 })).toEqual([-19, -8]);
    // both on one spot, and three
    const [a, b, c] = slideRow([label(150), label(150), label(150)], [], box) as number[];
    expect([a, b, c]).toEqual([-46, 0, 46]);
  });

  it("gives up only as many as there is no room for", () => {
    expect(slideRow([label(40, 90), label(60, 90)], [], { left: 0, right: 150 }).filter((by) => by === null)).toHaveLength(1);
    expect(slideRow([label(40, 90)], [], { left: 0, right: 80 })).toEqual([null]);
    expect(slideRow([], [], box)).toEqual([]);
  });
});

describe("the strip as drawn", () => {
  const text = () => document.querySelector(".nxs")!.textContent;

  it("draws SPX as a dot, each short strike with its Δ, each long strike, and says the distance", () => {
    render(<StrikeStrip strip={stripOfHolding(holding("h-ic"))!} />);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    expect(fig.querySelectorAll(".nxs-spx")).toHaveLength(1);
    expect([...fig.querySelectorAll<HTMLElement>(".nxs-k[data-side=short]")].map((k) => k.textContent))
      .toEqual(["7400Δ 0.120", "6300Δ −0.250"]);
    expect([...fig.querySelectorAll<HTMLElement>(".nxs-k[data-side=long]")].map((k) => k.textContent))
      .toEqual(["7450", "6250"]);
    expect(within(fig).getByText("SPX 6900.50")).toBeTruthy();
    expect(said(fig)).toContain("C7400 Δ 0.120 · 499.50 pts · 1.25σ away");
    expect(said(fig)).toContain("P6300 Δ −0.250 · 600.50 pts · 1.50σ away");
    // each short strike named with its type marked for its colour, bold as a short leg is (#391)
    expect(legMarks(fig.querySelector("figcaption")!)).toEqual(["C7400 short CALL", "P6300 short PUT"]);
  });

  it("marks each strike and each spread's band with its own option type, for its colour, whole and compact (2026-12-24)", () => {
    const types = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map((e) => e.dataset.type);
    // the condor; then a put spread SPX has fallen through, whose strikes both stand above it: the
    // type is the leg's own, never the side of SPX it is on
    const past: Strip = { ...stripOfHolding(holding("h-puts"))!, spx: 6300 };
    for (const compact of [false, true]) {
      const { rerender } = render(<StrikeStrip strip={stripOfHolding(holding("h-ic"))!} compact={compact} />);
      for (const sel of [".nxs-wing", ".nxs-k[data-side=short]", ".nxs-k[data-side=long]"]) expect(types(sel), sel).toEqual(["CALL", "PUT"]);
      rerender(<StrikeStrip strip={past} compact={compact} />);
      expect(types(".nxs-wing, .nxs-k")).toEqual(["PUT", "PUT", "PUT"]);
      cleanup();
    }
  });

  it("draws each short strike's distance on the scale, from SPX's dot to the strike, and says it to a reader only below (2026-11-17)", () => {
    const strip = stripOfHolding(holding("h-ic"))!;
    render(<StrikeStrip strip={strip} />);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    const gaps = [...fig.querySelectorAll<HTMLElement>(".nxs-gap")];
    // the points over the σ, as a strike's label is its strike over its Δ
    expect(gaps.map((g) => g.textContent)).toEqual(["499.50 pts1.25σ", "600.50 pts1.50σ"]);
    // each spans SPX's dot to its own strike, on the strip's scale
    const at = scaleOf(strip);
    for (const [g, k] of gaps.map((g, i) => [g, strip.shorts[i]!] as const)) {
      const [lo, hi] = [at(strip.spx!), at(k.strike)].sort((p, q) => p - q);
      expect(g.style.left).toBe(`${lo!.toFixed(2)}%`);
      expect(g.style.width).toBe(`${(hi! - lo!).toFixed(2)}%`);
    }
    // the line under the scale is a reader's, still saying every figure in words
    for (const line of fig.querySelectorAll("[data-short-words]")) expect(line.className).toContain("sr-only");
    expect(said(fig)).toContain("C7400 Δ 0.120 · 499.50 pts · 1.25σ away");
  });

  it("draws no distance on the scale without a derived price", () => {
    render(<StrikeStrip strip={stripOfHolding(bare(holding("h-puts")))!} />);
    expect(document.querySelector(".nxs-gap")).toBeNull();
  });

  it("with no derived price, still draws the strikes and Δ, and shows a dash with its reason", () => {
    render(<StrikeStrip strip={stripOfHolding(bare(holding("h-puts")))!} />);
    expect(document.querySelector(".nxs-spx")).toBeNull();
    expect(document.querySelector(".nxs-k[data-side=short]")!.textContent).toBe("6400Δ −0.210");
    expect(document.querySelector(".nxs-k[data-side=long]")!.textContent).toBe("6350");
    expect(text()).toContain(`SPX — ${REASON}`);
    expect(text()).not.toMatch(/pts/);
  });

  it("never fills a missing price from anywhere else: the References' SPX is not read", () => {
    // the strip takes ONE argument, the row's own strip; there is nothing else for it to read
    render(<StrikeStrip strip={stripOfEntry(bare(quote("w-dec18")))!} />);
    expect(document.querySelector(".nxs-spx")).toBeNull();
  });

  it("is a bare scale in a row, with the distance said beside it", () => {
    render(<StrikeStrip strip={stripOfHolding(holding("h-puts"))!} compact />);
    expect(document.querySelector(".nxs")!.hasAttribute("data-compact")).toBe(true);
    expect(document.querySelector(".nxs-k[data-side=short]")!.textContent).toBe("");
    expect(document.querySelector(".nxs-spx")).toBeTruthy();
    expect(document.querySelector(".nxs-spx-l")).toBeNull();
  });

  it("draws SPX over its dot, as a strike's label stands over its tick, and hides the caption's SPX words while it fits (2026-12-23)", () => {
    render(<StrikeStrip strip={stripOfHolding(holding("h-puts"))!} />);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    const label = fig.querySelector<HTMLElement>(".nxs-spx-l")!;
    expect(label.querySelector("i")!.textContent).toBe("SPX");
    expect(label.querySelector("b")!.textContent).toBe("6900.50");
    expect(label.hasAttribute("data-stale")).toBe(false);
    expect(label.hasAttribute("data-unfit")).toBe(false);
    // centred on its dot, as a strike's label is on its tick
    expect(label.style.left).toBe(fig.querySelector<HTMLElement>(".nxs-spx")!.style.left);
    // the caption keeps SPX for a reader, hidden from view while the label stands over the dot
    const words = fig.querySelector<HTMLElement>(".nxs-spx-words")!;
    expect(words.className).toContain("sr-only");
    expect(words.textContent).toBe("SPX 6900.50");
    // the label is decoration to a reader, as the whole scale is
    expect(label.closest(".nxs-scale")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("marks the dot's SPX label stale with its asterisk, and keeps the caption's SPX words for a reader (2026-12-23)", () => {
    const strip: Strip = { ...stripOfHolding(holding("h-puts"))!, spx: 6900.5, reason: "index not computed overnight — the last close's level" };
    render(<StrikeStrip strip={strip} reasonSaid />);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    const label = fig.querySelector<HTMLElement>(".nxs-spx-l")!;
    expect(label.hasAttribute("data-stale")).toBe(true);
    expect(label.querySelector("b")!.textContent).toBe("6900.50*");
    const words = fig.querySelector<HTMLElement>(".nxs-spx-words")!;
    expect(words.className).toContain("sr-only");
    expect(words.textContent).toBe("SPX 6900.50*");
    expect(words.hasAttribute("data-stale")).toBe(true);
    expect(fig.querySelector(".nxs-spx[data-stale]")).toBeTruthy();
  });

  it("puts why SPX is not current behind an icon beside its label in a detail, where the page has not said it (2026-12-24)", async () => {
    const reason = "index not computed overnight — the last close's level";
    render(<StrikeStrip strip={{ ...stripOfHolding(holding("h-puts"))!, spx: 6900.5, reason }} />);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    expect(fig.querySelector(".nxs-spx-l b")!.textContent).toBe("6900.50*");
    // the caption says it to a reader only: nothing under the scale
    const words = fig.querySelector<HTMLElement>(".nxs-spx-words")!;
    expect(words.className).toContain("sr-only");
    expect(words.textContent).toBe(`SPX 6900.50 (${reason})`);
    // the icon stands over the dot with the label, and outside the scale, which a reader never enters
    const icon = within(fig).getByRole("button", { name: "about SPX's price" });
    expect(icon.closest("[aria-hidden]")).toBeNull();
    expect(icon.closest<HTMLElement>(".nxs-note")!.style.left).toBe(fig.querySelector<HTMLElement>(".nxs-spx")!.style.left);
    fireEvent.click(icon);
    expect((await screen.findByRole("dialog", { name: "about SPX's price" })).textContent).toContain(reason);
  });

  it("has no icon where SPX is current, where the page says the reason, or with no price, whose reason stays in sight (2026-12-24)", () => {
    const strip = stripOfHolding(holding("h-puts"))!;
    const { rerender } = render(<StrikeStrip strip={{ ...strip, reason: null }} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<StrikeStrip strip={{ ...strip, reason: "stale" }} reasonSaid />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<StrikeStrip strip={{ ...stripOfHolding(bare(holding("h-puts")))! }} />);
    expect(screen.queryByRole("button")).toBeNull();
    const words = document.querySelector<HTMLElement>(".nxs-spx-words")!;
    expect(words.className).not.toContain("sr-only");
    expect(words.textContent).toBe(`SPX — ${REASON}`);
  });

  it("draws no SPX label without a price", () => {
    render(<StrikeStrip strip={stripOfHolding(bare(holding("h-puts")))!} />);
    expect(document.querySelector(".nxs-spx-l")).toBeNull();
    expect(document.querySelector(".nxs-spx")).toBeNull();
  });
});

function deskProps(over: Partial<BookProps> = {}): BookProps {
  return {
    quotes: QUOTES, monitors: MONITORS, holdings: HOLDINGS, holdingsError: null, holdingsAt: null,
    session: true, privacy: false, entryStyle: "opportunity", ...over,
  };
}

const deskRow = (id: string) =>
  [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === id)!;

describe("on the desk (arrangement A)", () => {
  const strip = COLUMNS.find((c) => c.key === "strip")!;

  it("gives every held spread and every watched spread a strip in its row, in session", () => {
    render(<DeskBook {...deskProps()} />);
    for (const id of ["h-puts", "h-calls", "h-ic", "w-dec04", "w-dec18", "w-dec31"]) {
      expect(deskRow(id).querySelector("[data-col=strip] .nxs"), id).toBeTruthy();
    }
    expect(deskRow("h-puts").querySelector("[data-col=strip]")!.textContent).toContain("500.50 pts · 1.25σ");
    // a single contract is no spread; a rule under a holding is drawn on the holding's own row
    for (const id of ["w-lone", "w-dec18-delta"]) {
      expect(deskRow(id).querySelector("[data-col=strip] .nxs"), id).toBeNull();
    }
  });

  it("leaves a holding with no short leg without a strip: no scale, and no dash to explain", () => {
    render(<DeskBook {...deskProps({ holdings: [...HOLDINGS, HEDGE] })} />);
    const cell = deskRow("h-hedge").querySelector<HTMLElement>("[data-col=strip]")!;
    expect(cell.querySelector(".nxs")).toBeNull();
    expect(cell.textContent).toBe("");
    fireEvent.click(within(deskRow("h-hedge")).getByRole("button", { name: "1218_P6000L held" }));
    expect(within(screen.getByRole("complementary", { name: /inspector/ })).queryByRole("figure")).toBeNull();
  });

  it("says a dash in the row without a derived price, with the reason to a pointer and a reader", () => {
    const row: DeskRow = { kind: "holding", holding: bare(holding("h-puts")), rules: [] };
    expect(strip.text(row, false)).toBe("—");
    render(<DeskBook {...deskProps({ holdings: HOLDINGS.map(bare) })} />);
    const cell = deskRow("h-puts").querySelector<HTMLElement>("[data-col=strip]")!;
    expect(cell.querySelector(".nxs")).toBeTruthy();
    expect(cell.querySelector("[title]")!.getAttribute("title")).toBe(REASON);
    expect(cell.textContent).toContain(REASON);
  });

  it("draws the whole strip in the inspector, a bracketed condor's two spreads on one", () => {
    render(<DeskBook {...deskProps()} />);
    fireEvent.click(within(deskRow("h-calls")).getByRole("button", { name: "1218_C7300 held" }));
    const inspector = screen.getByRole("complementary", { name: /inspector/ });
    const fig = within(inspector).getByRole("figure", { name: "strike strip" });
    expect([...fig.querySelectorAll(".nxs-k[data-side=short] b")].map((k) => k.textContent)).toEqual(["7300", "6400"]);
    expect(said(fig)).toContain("C7300 Δ 0.330 · 399.50 pts · 1.00σ away");
  });

  it("draws a watched spread's strip in the inspector, and none for a single contract", () => {
    render(<DeskBook {...deskProps()} />);
    fireEvent.click(within(deskRow("w-dec18")).getByRole("button", { name: /./ }));
    const fig = within(screen.getByRole("complementary", { name: /inspector/ })).getByRole("figure", { name: "strike strip" });
    expect(said(fig)).toContain("Δ −0.170 · 249.50 pts · 0.62σ past it");
    fireEvent.click(within(deskRow("w-lone")).getByRole("button", { name: /./ }));
    expect(within(screen.getByRole("complementary", { name: /inspector/ })).queryByRole("figure")).toBeNull();
  });
});

describe("on the phone (arrangement B)", () => {
  const card = (ref: string) =>
    [...document.querySelectorAll<HTMLElement>(".nxp-card[data-ref]")].find((c) => c.dataset.ref === ref)!;

  it("gives every held spread's card and every watched spread's card a strip", () => {
    render(<PhoneBook {...deskProps()} />);
    for (const id of ["h-puts", "h-calls", "h-ic", "w-dec04", "w-dec18", "w-dec31"]) {
      expect(within(card(id)).getByRole("figure", { name: "strike strip" }), id).toBeTruthy();
    }
    expect(within(card("w-lone")).queryByRole("figure")).toBeNull();
  });

  it("draws no strip on the card or in the sheet of a holding with no short leg", async () => {
    render(<PhoneBook {...deskProps({ holdings: [...HOLDINGS, HEDGE] })} />);
    expect(within(card("h-hedge")).queryByRole("figure")).toBeNull();
    fireEvent.click(within(card("h-hedge")).getByRole("button", { name: "details of 1218_P6000L held" }));
    expect(within(await screen.findByRole("dialog")).queryByRole("figure")).toBeNull();
  });

  it("draws the strip in the detail sheet, a lone short strike named by its label alone in the caption (2026-12-23)", async () => {
    render(<PhoneBook {...deskProps()} />);
    fireEvent.click(within(card("h-puts")).getByRole("button", { name: "details of 1218_P6400 held" }));
    const sheet = await screen.findByRole("dialog");
    const fig = within(sheet).getByRole("figure", { name: "strike strip" });
    // its one short strike's Δ is drawn over its label, so the caption starts at the Δ with no leg name
    expect(said(fig)).toContain("Δ −0.210 · 500.50 pts · 1.25σ away");
    expect(legMarks(fig.querySelector("figcaption")!)).toEqual([]);
  });

  it("marks the one short-strike caption's Δ alone where it is drawn (2026-12-23)", () => {
    // a lone short strike's Δ is on the scale, drawn over its strike: the caption keeps it for a reader only
    render(<StrikeStrip strip={stripOfEntry(quote("w-dec31"))!} />);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    expect(fig.querySelector(".nxs-k[data-side=short] .nxs-l")!.textContent).toBe("7600Δ 0.060");
    expect(said(fig)).toEqual(["SPX 6900.50", "Δ 0.060 · 699.50 pts · 1.75σ away"]);
  });

  it("names each short leg in the caption where two strikes crowd and the scale withholds their labels (2026-12-23)", () => {
    const fly: Strip = {
      shorts: [served("2026-12-18", "PUT", 7000, -0.48, 38, 6900.5),
               served("2026-12-18", "CALL", 7000, 0.47, 38, 6900.5)],
      longs: [{ option_type: "PUT", strike: 6950 }, { option_type: "CALL", strike: 7050 }],
      spx: 6900.5, reason: null,
    };
    render(<StrikeStrip strip={fly} />);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    expect(fig.querySelectorAll(".nxs-k[data-side=short] .nxs-l")).toHaveLength(0);
    expect(legMarks(fig.querySelector("figcaption")!)).toEqual(["P7000 short PUT", "C7000 short CALL"]);
    const lines = [...fig.querySelectorAll<HTMLElement>("[data-short-words]")];
    expect(lines.map((l) => l.className)).toEqual(["", ""]);
    expect(said(fig).slice(1)).toEqual([
      "P7000 Δ −0.480 · 99.50 pts · 0.25σ past it",
      "C7000 Δ 0.470 · 99.50 pts · 0.25σ away",
    ]);
  });

  it("with no derived price, a card's strip keeps its strikes and Δ, and gives a dash marked for the book's one reason", () => {
    render(<PhoneBook {...deskProps({ holdings: HOLDINGS.map(bare) })} />);
    const fig = within(card("h-puts")).getByRole("figure", { name: "strike strip" });
    expect(fig.querySelector(".nxs-k[data-side=short]")!.textContent).toBe("6400Δ −0.210");
    // the reason is the page's to say, once — the SPX pill's asterisk since 2026-12-17, under the
    // book's heading before (2026-11-17); the strip marks its dash, and the book says nothing
    expect(fig.querySelector(".nxs-spx-words")!.textContent).toBe("SPX —*");
    expect(fig.textContent).not.toContain(REASON);
    expect(screen.queryAllByText(`* SPX: ${REASON}`)).toHaveLength(0);
  });
});
