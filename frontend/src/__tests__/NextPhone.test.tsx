/** The phone's book, arrangement B (ADR 0023, #290): cards drawn from `placeBook`, a detail sheet
 *  that Back closes (ADR 0005: a history entry, not a route), and one book in session and out
 *  of it (#374).
 *
 *  Behaviour only. What a phone must MEASURE — nothing pushed sideways, 44pt targets, Back under
 *  the iPhone profile — is `__browser__/NextPhone.iphone.test.tsx`. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Entry, Holding, Monitor } from "../shared/api";
import type { BookProps } from "../Book";
import { placeBook } from "../placement";
import { PhoneBook } from "../phone/PhoneBook";
import { DeskBook } from "../desk/DeskBook";
import { Still } from "../snapshot/Still";
import { HOLDINGS, MONITORS, QUOTES } from "../testing/ownerBook";
import { OVERLAP_HOLDINGS, OVERLAP_MONITORS, OVERLAP_QUOTES } from "../testing/overlapBook";
import { legMarks } from "../testing/legs";

afterEach(cleanup);

function draw(over: Partial<BookProps> = {}) {
  const props: BookProps = {
    quotes: QUOTES, monitors: MONITORS, holdings: HOLDINGS, holdingsError: null,
    holdingsAt: "23:14:05", session: true, privacy: false, entryStyle: "opportunity", ...over,
  };
  return render(<div className="nx"><PhoneBook {...props} /></div>);
}

/** The refs drawn inside a region, in document order: what the page says sits where. */
function refs(region: HTMLElement): string[] {
  return [...region.querySelectorAll<HTMLElement>("[data-ref]")].map((el) => el.dataset.ref!);
}

const region = (name: string) => screen.getByRole("region", { name });
const card = (ref: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-ref]")].find((el) => el.dataset.ref === ref)!;

describe("the cards, on the owner's book", () => {
  const book = placeBook(QUOTES, HOLDINGS, MONITORS);

  it("draw the one book placeBook places, in its order: each expiry's held spreads with their rules, watched spreads, contracts", () => {
    draw();
    const expected = book.book.flatMap((g) => [
      ...g.held.flat().flatMap(({ holding, rules }) => [holding.id, ...rules.map((r) => r.id)]),
      ...[...g.spreads, ...g.contracts].map(({ entry }) => entry.id),
    ]);
    expect(refs(region("Book"))).toEqual(expected);
    expect(expected).toEqual([
      "w-dec04", "h-calls", "r-calls", "h-puts", "w-dec18", "h-ic", "r-ic", "w-dec31", "w-dec18-delta", "w-lone",
    ]);
    expect(screen.queryByRole("region", { name: "Holdings" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Watchlist" })).toBeNull();
    // a short leg's delta is a card of its own, not a line on its spread's (2026-11-17)
    expect(within(card("w-dec18")).queryByText(/\|Δ\| ≥ 0\.20 — now/)).toBeNull();
    expect(within(card("w-dec18-delta")).getAllByText(/\|Δ\| ≥ 0\.20/).length).toBeGreaterThan(0);
  });

  it("group it by expiry, under ONE heading per expiry in each of Spreads and Contracts", () => {
    draw();
    const groups = [...region("Spreads").querySelectorAll<HTMLElement>("[data-expiry]")].map((g) => g.dataset.expiry);
    expect(groups).toEqual(["2026-12-04", "2026-12-18", "2026-12-31"]);
    expect([...region("Contracts").querySelectorAll<HTMLElement>("[data-expiry]")].map((g) => g.dataset.expiry))
      .toEqual(["2026-12-18", "2026-12-31"]);
    // the expiry as the page writes a date, and its DTE said once, here (parts F and K)
    expect(within(region("Spreads")).getAllByRole("heading", { name: /20261218/ })).toHaveLength(1);
  });

  it("sit a condor's two cards together, the calls first", () => {
    draw();
    const condor = within(region("Book")).getByRole("group", { name: /iron condor/ });
    expect([...condor.querySelectorAll<HTMLElement>("article[data-ref]")].map((a) => a.dataset.ref))
      .toEqual(["h-calls", "h-puts"]);
  });

  it("open a held spread with its P&L as the hero, the cost to close smaller beside it, the Level in its head and no facts of its own (2026-12-23)", () => {
    // the deltas withheld, so the short call's is its rule's (the fallback, #318)
    const stopped: Holding[] = HOLDINGS.map((h) => ({ ...h, legs_delta: null })).map((h) => h.id === "h-calls"
      ? { ...h, schedule: { ...SCHEDULE, reached: "stop" } } as Holding : h);
    draw({ holdings: stopped, quotes: [...QUOTES, SHORT_LEG], monitors: [...MONITORS, SHORT_LEG_RULE] });
    const c = card("h-calls");
    // the P&L as the hero figure, its captured share beside it (the owner, 2026-12-23)
    const hero = c.querySelector<HTMLElement>(".nxp-hero")!;
    expect(hero).toBeTruthy();
    const money = hero.querySelector<HTMLElement>("[data-money]")!;
    expect(money.textContent).toBe("−$240");
    expect(money.dataset.outcome).toBe("loss");
    expect(hero.querySelector(".nxp-hero-sub")!.textContent).toBe("· 50%");
    // the cost to close smaller at its right: 4.40 against an entry of 2.00, so closing costs more than
    // the entry — red — and the entry itself stays grey, with no "close / entry" words on screen
    const cost = hero.querySelector<HTMLElement>(".nxp-hero-cost")!;
    expect(cost.querySelector(".sr-only")!.textContent).toBe("cost to close 4.40, entry 2.00");
    expect(cost.querySelector(":scope > [aria-hidden='true']")!.textContent).toBe("4.40 / 2.00");
    expect(cost.querySelector("[data-outcome='loss']")!.textContent).toBe("4.40");
    expect(cost.querySelector(".nxp-entry")!.textContent).toBe(" / 2.00");
    expect(c.textContent).not.toMatch(/close \/ entry/);
    // the figures the card no longer draws: short Δ now lives on the strip, the pace gap in the sheet
    expect(c.querySelector(".nxp-facts")).toBeNull();
    expect(within(c).queryByText("short Δ")).toBeNull();
    expect(within(c).queryByText("pace gap")).toBeNull();
    // the DTE is its expiry's heading's, and not said again on the card (part K)
    expect(c.textContent).not.toContain("DTE");
    expect(c.closest("[data-expiry]")!.querySelector("h3")!.textContent).toMatch(/38 DTE/);
    // the Level's chip in the card's head, as a watched card's state chip is, and short: its time is the sheet's
    expect(c.querySelector(".nxp-head .nx-chip")!.textContent).toBe("at stop");
  });

  it("draw each short strike's Δ on the strip's label, from the served figure, not a rule's (2026-12-23)", () => {
    // both come from the Provider; the order #318 asks for is served first
    draw({ quotes: [...QUOTES, SHORT_LEG], monitors: [...MONITORS, SHORT_LEG_RULE] });
    expect(card("h-calls").querySelector(".nxs-k[data-side=short] .nxs-l")!.textContent).toBe("7300Δ 0.330");
  });

  it("give each held spread its short leg's delta as the service serves it, on the strip, with no rule on the leg", () => {
    // #318: each leg's own delta comes with the holding; the fixture has no rule on any held leg
    draw();
    const short = (id: string) => [...card(id).querySelectorAll(".nxs-k[data-side=short] .nxs-l")].map((l) => l.textContent);
    expect(short("h-calls")).toEqual(["7300Δ 0.330"]);
    expect(short("h-puts")).toEqual(["6400Δ −0.210"]);
    // a 4-leg holding names each short leg over its own strike
    expect(short("h-ic")).toEqual(["7400Δ 0.120", "6300Δ −0.250"]);
  });

  it("show each rule's sentence and its arrowed distance, and no progress bar (2026-11-17)", () => {
    draw();
    const c = card("w-dec18");
    // the distance says how close; the bar under the figures said it again
    expect(c.querySelector(".nx-rule-short")!.textContent).toMatch(/↑3\.60$/);
    expect(document.querySelectorAll("[role=progressbar], [role=meter], .nxp-progress, .nxd-fill, [data-fill]")).toHaveLength(0);
    expect(within(c).getByText(/\|value\| ≥ 6\.00 — now 2\.40, 3\.60 away/)).toBeTruthy();
  });

  it("leaves the figure the card already draws out of its own rule line, keeping three spaces and the full sentence (2026-12-23)", () => {
    draw();
    // a watched spread's value: 6.20 is drawn in its facts, so the line says the rule and the distance
    const w = card("w-dec04");
    expect(w.querySelector(".nx-rule-short")!.textContent).toBe("|value| ≥ 6.00   ▲ past 0.20");
    expect(w.querySelector(".nx-rule-short")!.getAttribute("title")).toBe("|value| ≥ 6.00 — now 6.20, past it by 0.20");
    expect(within(w).getByText(/\|value\| ≥ 6\.00 — now 6\.20, past it by 0\.20/)).toBeTruthy();
    // w-dec18 draws value −2.40 (its combo's signed value) while the rule's figure is 2.40: they
    // differ in sign, so the line keeps its figure, three spaces before the arrow
    expect(card("w-dec18").querySelector(".nx-rule-short")!.textContent).toBe("|value| ≥ 6.00   2.40  ↑3.60");
    // a single contract's Δ −0.170 is drawn: its delta rule leaves the figure out too
    expect(card("w-dec18-delta").querySelector(".nx-rule-short")!.textContent).toBe("|Δ| ≥ 0.20   ↑0.030");
    // a held spread's own rule: the cost to close 4.40 is drawn in the hero, so the line drops its 4.40
    const r = card("r-calls");
    expect(r.querySelector(".nx-rule-short")!.textContent).toBe("|value| ≥ 4.00   ▲ past 0.40");
    expect(within(r).getByText(/\|value\| ≥ 4\.00 — now 4\.40, past it by 0\.40/)).toBeTruthy();
  });

  it("keeps a rule's figure where it is not the card's own (2026-12-23)", () => {
    // the rule's watched figure (6.00) differs from the served cost to close (4.40)
    const shifted = QUOTES.map((q) => q.id === "r-calls" ? { ...q, watched: 6, distance: -2 } : q);
    draw({ quotes: shifted });
    const line = card("r-calls").querySelector(".nx-rule-short")!.textContent;
    expect(line).toBe("|value| ≥ 4.00   6.00  ▲ past 2.00");
    // the sheet's copy of the rule keeps its figure too (w-dec18's differs from its drawn value)
    expect(card("w-dec18").querySelector(".nx-rule-short")!.textContent).toBe("|value| ≥ 6.00   2.40  ↑3.60");
  });

  it("drops the figure only from the holding's own rule, not from a second rule on the same card (2026-12-23)", () => {
    // a second rule on h-calls, signed as a cost to close: the card draws 4.40 in its hero, so the
    // rule's figure would equal it — but only the holding's own rule (r-calls, the oldest) leaves it out
    const second = {
      ...QUOTES.find((q) => q.id === "r-calls")!, id: "r-calls-extra",
      compare: "signed", direction: "below", threshold: -5, watched: -4.4, distance: 0.6,
    } as Entry;
    const monitor = {
      ...MONITORS[0]!, id: "r-calls-extra", code: "1218_C7300", strike_date: "2026-12-18",
      field: "mid_price", compare: "signed", direction: "below", threshold: -5,
    } as Monitor;
    draw({ quotes: [...QUOTES, second], monitors: [...MONITORS, monitor] });
    const lines = [...card("h-calls").querySelectorAll<HTMLElement>(".nxp-rules .nx-rule-short")]
      .map((l) => l.textContent);
    expect(lines).toEqual(["|value| ≥ 4.00   ▲ past 0.40", "close ≥ 5.00   4.40  ↑0.60"]);
  });

  it("draws the cost to close tinted against the entry, and says both to a reader (2026-12-23)", () => {
    const shown = (entry: number | null, cost: number | null) => {
      const h = { ...HOLDINGS[0]!, entry, cost_to_close: cost };
      const { unmount } = draw({ holdings: [h] });
      const c = card("h-puts");
      const hero = c.querySelector<HTMLElement>(".nxp-hero-cost")!;
      const out = {
        sr: hero.querySelector(".sr-only")!.textContent,
        text: hero.querySelector(":scope > [aria-hidden='true']")!.textContent,
        outcomes: [...hero.querySelectorAll<HTMLElement>("[data-outcome]")].map((e) => [e.textContent, e.dataset.outcome]),
      };
      unmount();
      return out;
    };
    // below the entry: green; above: red; on a tie: no colour at all
    expect(shown(2, 1)).toEqual({ sr: "cost to close 1.00, entry 2.00", text: "1.00 / 2.00", outcomes: [["1.00", "gain"]] });
    expect(shown(2, 4.4)).toEqual({ sr: "cost to close 4.40, entry 2.00", text: "4.40 / 2.00", outcomes: [["4.40", "loss"]] });
    expect(shown(2, 2)).toEqual({ sr: "cost to close 2.00, entry 2.00", text: "2.00 / 2.00", outcomes: [] });
    // a cost the service could not price: a dash, and no colour
    expect(shown(2, null)).toEqual({ sr: "cost to close —, entry 2.00", text: "— / 2.00", outcomes: [] });
  });

  it("draws no entry when none was recorded: the cost and the muted words to close, with no tint (2026-12-23)", () => {
    draw({ holdings: HOLDINGS.map((h) => ({ ...h, entry: null })) });
    const hero = card("h-calls").querySelector<HTMLElement>(".nxp-hero-cost")!;
    expect(hero.querySelector(".sr-only")!.textContent).toBe("cost to close 4.40");
    const shown = hero.querySelector<HTMLElement>(":scope > [aria-hidden='true']")!;
    expect(shown.textContent).toBe("4.40 to close");
    expect(shown.querySelector(".nxp-cost-words")!.textContent).toBe("to close");
    expect(shown.querySelector("[data-outcome]")).toBeNull();
    expect(shown.querySelector(".nxp-entry")).toBeNull();
    // each holding alike: no "/" entry separator anywhere on a card
    for (const c of document.querySelectorAll<HTMLElement>(".nxp-card.nxp-holding")) {
      expect(c.querySelector(".nxp-hero-cost [aria-hidden='true']")!.textContent, c.dataset.ref).not.toContain("/");
    }
  });

  it("style a fired entry as an entry signal, and a fired rule on a holding as ringing", () => {
    draw();
    expect(card("w-dec04").dataset.state).toBe("entry");
    expect(within(card("w-dec04")).getByText("entry signal")).toBeTruthy();
    expect(card("r-calls").dataset.state).toBe("alarm");
    expect(within(card("r-calls")).getByText("ringing")).toBeTruthy();
  });

  it("list the quarantined rules as faults and the muted ones as muted", () => {
    draw();
    const off = region("Switched off");
    const row = (id: string) => off.querySelector<HTMLElement>(`[data-monitor="${id}"]`)!;
    expect(row("q-unknown").dataset.state).toBe("quarantined");
    expect(within(row("q-unknown")).getByText("quarantined")).toBeTruthy();
    expect(within(row("q-unknown")).getByText(/the provider does not know its contract/)).toBeTruthy();
    expect(row("m-muted").dataset.state).toBe("muted");
    // the page's one set of words for why a rule is off (part I)
    expect(within(row("m-muted")).getByText(/muted by you/)).toBeTruthy();
    expect(within(row("m-expired")).getByText(/expired/)).toBeTruthy();
  });

  it("say the rules on held contracts apart while the holdings are not valued", () => {
    draw({ holdings: null, holdingsError: "OpenD timed out" });
    expect(within(region("Book")).getByText(/could not be valued — OpenD timed out/)).toBeTruthy();
    expect(refs(screen.getByTestId("unplaced"))).toEqual(["r-calls", "r-ic"]);
  });

  it("hide $ amounts under privacy and keep the rest", () => {
    draw({ privacy: true });
    expect(card("h-calls").querySelector(".nxp-hero [data-money]")!.textContent).toBe("$•••");
    expect(card("h-calls").querySelector(".nxp-hero-sub")!.textContent).toMatch(/^· \d+%$/);
    // the cost to close is points, not money: it stays
    expect(card("h-calls").querySelector(".nxp-hero-cost")!.textContent).toContain("4.40");
  });

  it("hide a condor's summed P&L under privacy, and show it otherwise", () => {
    const condor = () => within(region("Book")).getByRole("group", { name: /iron condor/ })
      .querySelector(".nxp-condor-head [data-money]")!;
    draw();
    expect(condor().textContent).toBe("−$140");
    cleanup();
    draw({ privacy: true });
    expect(condor().textContent).toBe("$•••");
  });

  it("say a rule with no figure has none, in words", () => {
    const blind = QUOTES.map((q) => q.id === "w-dec18" ? { ...q, fill: null, watched: null } as Entry : q);
    draw({ quotes: blind });
    expect(within(card("w-dec18")).getAllByText(/no figure/).length).toBeGreaterThan(0);
  });
});

describe("a card's name that only spells out its expiry and strikes (2026-12-23)", () => {
  const AUTO_H = { ...HOLDINGS[0]!, id: "h-auto", name: "20261218_P6400_P6350" };
  const AUTO_W = { ...QUOTES[0]!, id: "w-auto", code: "20261204_P6900_P6850", strike_date: "2026-12-04" };

  it("draws the legs themselves as the title, then the held tag and the Level chip, with no legs line of its own", () => {
    draw({ holdings: [...HOLDINGS, AUTO_H], quotes: [...QUOTES, AUTO_W] });
    const h = card("h-auto");
    const title = h.querySelector(".nxp-head .nxp-name")!;
    expect(title.className).toContain("nxp-title-legs");
    expect(legMarks(title)).toEqual(["−P6400 short PUT", "+P6350 long PUT"]);
    expect(h.querySelector(".nxp-head .nxp-legs")).toBeNull();
    expect(h.querySelector(".nxp-head .nx-held")!.textContent).toBe("held");
    expect(h.querySelectorAll(".nxp-head .nx-held")).toHaveLength(1);
    // the card is still one target, named by the holding's own name
    expect(within(h).getByRole("button", { name: "details of 20261218_P6400_P6350 held" })).toBeTruthy();
    // a watched spread the same
    const w = card("w-auto");
    const wtitle = w.querySelector(".nxp-head .nxp-name")!;
    expect(wtitle.className).toContain("nxp-title-legs");
    expect(legMarks(wtitle)).toEqual(["−P6900 short PUT", "+P6850 long PUT"]);
    expect(w.querySelector(".nxp-head .nxp-legs")).toBeNull();
  });

  it("keeps a chosen name as the title, with its legs on a line of their own below it", () => {
    draw();
    const h = card("h-calls");
    const name = h.querySelector(".nxp-head .nxp-name")!;
    expect(name.textContent).toBe("1218_C7300 held");
    expect(name.className).not.toContain("nxp-title-legs");
    const legs = h.querySelector(".nxp-head .nxp-legs")!;
    expect(legs.className).toContain("nxp-legs-line");
    expect(legMarks(legs)).toEqual(["−C7300 short CALL", "+C7350 long CALL"]);
    // the legs line is the head's own child, under the name (a held card's chip too)
    expect(legs.parentElement!.className).toBe("nxp-head");
    // the 4-leg condor's chosen name 1231_IC too
    const ic = card("h-ic");
    expect(ic.querySelector(".nxp-head .nxp-name")!.textContent).toBe("1231_IC held");
    expect(legMarks(ic.querySelector(".nxp-head .nxp-legs")!))
      .toEqual(["−C7400 short CALL", "−P6300 short PUT", "+C7450 long CALL", "+P6250 long PUT"]);
    // and a watched spread's
    const w = card("w-dec31");
    expect(w.querySelector(".nxp-head .nxp-name")!.textContent).toBe("1231_C7600");
    expect(w.querySelector(".nxp-head .nxp-legs")!.className).toContain("nxp-legs-line");
    expect(legMarks(w.querySelector(".nxp-head .nxp-legs")!)).toEqual(["−C7600 short CALL", "+C7650 long CALL"]);
  });
});

describe("the cards say what the desk's rows say (part K)", () => {
  it("gives every watch card its value and Δ, as its desk row writes them", () => {
    render(<DeskBook quotes={QUOTES} monitors={MONITORS} holdings={HOLDINGS} holdingsError={null} holdingsAt={null}
                     session privacy={false} entryStyle="opportunity" />);
    const desk = new Map([...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].map((r) => [r.dataset.ref!, {
      value: r.querySelector('[data-col="value"] .nxd-v')?.textContent ?? null,
      delta: r.querySelector('[data-col="delta"] .nxd-v')?.textContent ?? null,
    }]));
    cleanup();
    draw();
    const cards = [...region("Book").querySelectorAll<HTMLElement>("article.nxp-watch[data-ref]")];
    expect(cards.length).toBeGreaterThan(3);
    for (const c of cards) {
      const row = desk.get(c.dataset.ref!)!;
      expect(c.querySelector("[data-value] dd")!.textContent, c.dataset.ref).toBe(row.value);
      expect(c.querySelector("[data-delta] dd")!.textContent, c.dataset.ref).toBe(row.delta);
    }
  });

  it("draws each rule on a holding's card with its arrowed distance, as a watch card draws its own, and no bar", () => {
    draw();
    const lines = [...card("h-calls").querySelectorAll<HTMLElement>(".nxp-rule")];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.querySelector(".nx-rule-short")!.textContent, line.dataset.ref).toMatch(/[↑↓▲▼]/);
      expect(line.querySelectorAll("[role=progressbar], [role=meter], .nxp-progress, .nxd-fill, [data-fill]"), line.dataset.ref).toHaveLength(0);
    }
  });

  it("says a short leg's Δ from the one source the desk's table reads, a delta rule's figure included (review of #420)", async () => {
    // no served leg delta, and a quote that carries none: the rule's watched figure is the Δ
    const bare = HOLDINGS.map((h) => ({ ...h, legs_delta: null }));
    const leg = { ...SHORT_LEG, field: "option_delta", quote: { name: "SPXW 261218 7300.00C" } } as Entry;
    const book = { holdings: bare, quotes: [...QUOTES, leg], monitors: [...MONITORS, SHORT_LEG_RULE] };
    render(<DeskBook {...book} holdingsError={null} holdingsAt={null} session privacy={false} entryStyle="opportunity" />);
    const row = document.querySelector<HTMLElement>('.nxd-row[data-ref="h-calls"]')!;
    const table = row.querySelector('[data-col="delta"] .nxd-v')!.textContent;
    fireEvent.click(within(row).getByRole("button", { name: "1218_C7300 held" }));
    const insp = screen.getByRole("complementary", { name: "inspector: 1218_C7300" });
    const inspector = within(insp).getByText("short Δ").nextElementSibling!.textContent;
    expect(table).toBe("0.231");
    expect(inspector).toBe(table);
    // the card no longer draws a short Δ of its own (2026-12-23): its strip's label is the service's
    // own short strike, whose Δ the sweep serves beside it
    cleanup();
    draw(book);
    expect(card("h-calls").querySelector(".nxs-k[data-side=short] .nxs-l")!.textContent).toBe("7300Δ 0.330");
  });

  it("draws a card's rules last, under its strip, held or watched alike (the owner, 2026-11-17)", () => {
    draw();
    const cards = [...region("Book").querySelectorAll<HTMLElement>("article.nxp-card[data-ref]")];
    const watched = cards.filter((c) => c.matches(".nxp-watch") && c.querySelector(".nxs"));
    const held = cards.filter((c) => c.matches(".nxp-holding") && c.querySelector(".nxp-rules"));
    expect(watched.length).toBeGreaterThan(0);
    expect(held.length).toBeGreaterThan(0);
    for (const c of [...watched, ...held]) {
      const parts = [...c.children].filter((el) => !el.matches(".nxp-also"));
      const rules = c.querySelector(":scope > .nxp-rules");
      expect(rules, c.dataset.ref).toBeTruthy();
      expect(parts.at(-1), c.dataset.ref).toBe(rules);
      // the sentence is said once, in the list, and nowhere above it
      expect(c.querySelectorAll(".nxp-sentence").length, c.dataset.ref).toBe(rules!.querySelectorAll(".nxp-sentence").length);
    }
    // a watched card's line carries no banner target of its own: the card is the rule's one place
    for (const c of watched) expect(c.querySelector(".nxp-rules [data-ref]"), c.dataset.ref).toBeNull();
  });

  it("says a holding's DTE once, on its expiry's heading and not on its card", () => {
    draw();
    for (const c of region("Book").querySelectorAll<HTMLElement>("article.nxp-holding[data-ref]")) {
      expect(c.textContent, c.dataset.ref).not.toMatch(/\bDTE\b/);
      expect(c.closest("[data-expiry]")!.querySelector("h3")!.textContent).toMatch(/\d+ DTE$/);
    }
  });
});

describe("the legs, each type marked for its colour and a short leg for its weight (#391)", () => {
  // short first, as every place writes a structure's legs (2026-11-16)
  const IC = ["−C7400 short CALL", "−P6300 short PUT", "+C7450 long CALL", "+P6250 long PUT"];

  it("on a holding's card and a watched spread's, and where the card names each short leg", () => {
    draw();
    // a 4-leg holding names each short leg in its strip's caption, in its type's colour
    expect(legMarks(card("h-ic").querySelector("figcaption")!)).toEqual(["C7400 short CALL", "P6300 short PUT"]);
    expect(legMarks(card("h-ic").querySelector(".nxp-legs")!)).toEqual(IC);
    expect(legMarks(card("w-dec31").querySelector(".nxp-legs")!)).toEqual(["−C7600 short CALL", "+C7650 long CALL"]);
  });

  it("in the detail sheet of each", async () => {
    draw();
    fireEvent.click(within(card("h-ic")).getByRole("button", { name: /details of/ }));
    // the legs are a section of their own, as the desk's inspector draws them (part J)
    const line = () => screen.getByRole("dialog").querySelector("[data-section='legs']")!;
    await screen.findByRole("dialog");
    // in words, short first, as the inspector lists them
    expect(legMarks(line())).toEqual(IC.map((m) => m.replace(/^[−+]([CP])(\d+) (\w+) (\w+)$/, "$3 $4 $2 $3 $4")));
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(card("w-dec31")).getByRole("button", { name: /details of/ }));
    await screen.findByRole("dialog");
    expect(legMarks(line())).toEqual(["short CALL 7600 short CALL", "long CALL 7650 long CALL"]);
  });

  it("in the saved picture, as words only: the letters and signs, never a colour (#394)", () => {
    render(<Still quotes={QUOTES} monitors={MONITORS} holdings={HOLDINGS} holdingsError={null}
                  holdingsAt="23:14:05" session privacy={false} needs={[]} health={null} polledAt={null}
                  error={null} references={[]} hidden={new Set()} takenAt={new Date("2026-11-16T15:00:00Z")} />);
    const ic = [...document.querySelectorAll("tr")].find((tr) => tr.children[0]?.textContent === "1231_IC held")!;
    expect(ic.children[1]!.textContent).toBe("−C7400 −P6300 +C7450 +P6250");
    expect(document.querySelectorAll(".nx-still .nx-leg, .nx-still [data-type]")).toHaveLength(0);
  });
});

describe("the detail sheet", () => {
  it("opens from a holding's card with its detail and the Monitors about it", async () => {
    draw();
    fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of 1218_C7300/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("heading", { name: "1218_C7300" })).toBeTruthy();
    expect(within(sheet).getByText("cost to close")).toBeTruthy();
    expect(within(sheet).getByText(/\|value\| ≥ 4\.00 — now/)).toBeTruthy();
  });

  it("opens from a watchlist card with its sentence, and no leg rule under it (2026-11-17)", async () => {
    draw();
    fireEvent.click(within(card("w-dec18")).getByRole("button", { name: /details of 1218_P7150/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/\|value\| ≥ 6\.00 — now/)).toBeTruthy();
    expect(within(sheet).queryByText(/\|Δ\| ≥ 0\.20 — now/)).toBeNull();
  });

  it("closes on Back without leaving the page", async () => {
    draw();
    fireEvent.click(within(card("h-ic")).getByRole("button", { name: /details of/ }));
    await screen.findByRole("dialog");
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(region("Book")).toBeTruthy();
  });

  it("follows the live figures while it is open", async () => {
    const { rerender } = draw();
    fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("−$240")).toBeTruthy();
    const moved = HOLDINGS.map((h) => h.id === "h-calls" ? { ...h, pnl: -300 } : h);
    rerender(<div className="nx"><PhoneBook quotes={QUOTES} monitors={MONITORS} holdings={moved}
      holdingsError={null} holdingsAt={null} session privacy={false} entryStyle="opportunity" /></div>);
    expect(within(screen.getByRole("dialog")).getByText("−$300")).toBeTruthy();
  });
});

describe("the detail sheet, beyond opening and closing", () => {
  const props = (over: Partial<BookProps> = {}): BookProps => ({
    quotes: QUOTES, monitors: MONITORS, holdings: HOLDINGS, holdingsError: null,
    holdingsAt: null, session: true, privacy: false, entryStyle: "opportunity", ...over,
  });

  it("hides its $ amount under privacy", async () => {
    draw({ privacy: true });
    fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of/ }));
    const sheet = await screen.findByRole("dialog");
    expect(sheet.querySelector(".nxp-hero [data-money]")!.textContent).toBe("$•••");
    expect(within(sheet).queryByText(/\$\d/)).toBeNull();
  });

  it("hides the contract count under privacy, since contracts × points × 100 is the money", async () => {
    const big = HOLDINGS.map((h) => ({ ...h, contracts: 7 }) as Holding);
    for (const privacy of [false, true]) {
      draw({ privacy, holdings: big });
      fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of/ }));
      const sheet = await screen.findByRole("dialog");
      expect(sheet.textContent!.includes("×7")).toBe(!privacy);
      if (privacy) expect(sheet.textContent).toContain("×•••");
      cleanup();
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    }
  });

  it("draws no progress bar in the sheet: its rule lines say the distance (2026-11-17)", async () => {
    draw();
    fireEvent.click(within(card("w-dec18")).getByRole("button", { name: /details of/ }));
    const sheet = await screen.findByRole("dialog");
    expect(sheet.querySelector("[data-section='rules'] li .nx-rule-short")!.textContent).toMatch(/↑3\.60$/);
    expect(sheet.querySelectorAll("[role=progressbar], [role=meter], .nxp-progress, .nxd-fill, [data-fill]")).toHaveLength(0);
  });

  it("keeps the rule's own figure in the sheet, where the card left it out (2026-12-23)", async () => {
    draw();
    expect(card("h-calls").querySelector(".nx-rule-short")!.textContent).toBe("|value| ≥ 4.00   ▲ past 0.40");
    fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of/ }));
    const sheet = await screen.findByRole("dialog");
    expect(sheet.querySelector("[data-section='rules'] li .nx-rule-short")!.textContent)
      .toBe("|value| ≥ 4.00   4.40  ▲ past 0.40");
  });

  it("stays closed when what it showed goes away and comes back, and pushes no second entry", async () => {
    const pushed = vi.spyOn(window.history, "pushState");
    try {
      const { rerender } = render(<div className="nx"><PhoneBook {...props()} /></div>);
      fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of/ }));
      await screen.findByRole("dialog");
      expect(pushed).toHaveBeenCalledTimes(1);
      // a valuation fails: the holding is gone from the page, and so is the sheet
      rerender(<div className="nx"><PhoneBook {...props({ holdings: null, holdingsError: "timed out" })} /></div>);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
      // the next poll values it again: nobody asked for the sheet, so it does not come back
      rerender(<div className="nx"><PhoneBook {...props()} /></div>);
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(pushed).toHaveBeenCalledTimes(1);
    } finally {
      pushed.mockRestore();
    }
  });

  it("takes its history entry back when it is unmounted open, as when the phone turns into the desk", async () => {
    history.replaceState({ before: "the sheet" }, "");
    const { unmount } = draw();
    fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of/ }));
    await screen.findByRole("dialog");
    expect(history.state?.panel).toBe(true);
    unmount();
    await waitFor(() => expect(history.state?.before).toBe("the sheet"));
  });
});

describe("one book, in session and out of it (#374)", () => {
  const drawn = () => [...document.querySelectorAll<HTMLElement>(".nx [data-ref]")].map((el) => el.dataset.ref);

  it("draws the same cards in session and out of it, and no pager", () => {
    draw({ session: true });
    const inSession = drawn();
    expect(inSession.length).toBeGreaterThan(0);
    for (const session of [true, false]) {
      cleanup();
      draw({ session });
      expect(drawn(), `${session ? "in" : "out of"} session`).toEqual(inSession);
      expect(document.querySelector("[data-page], .nxp-pager, .nxp-track")).toBeNull();
      expect(screen.queryByRole("button", { name: /next holding|previous holding/ })).toBeNull();
      expect(region("Book")).toBeTruthy();
    }
  });

  it("leaves when they were valued to the page's status line, in session and out (2026-12-17)", () => {
    // the page says it once, after its clock (NextPage's market-closed line); the book says nothing
    draw({ session: false });
    expect(within(region("Book")).queryByText(/market closed/)).toBeNull();
    cleanup();
    draw({ session: true });
    expect(document.querySelector(".nx-status-session")).toBeNull();
  });

  it("draws no pace gap on the card, the sheet's exit schedule keeping it labelled, with its words and colour (2026-12-23)", async () => {
    const paced = HOLDINGS.map((h) => ({ ...h, schedule: { ...SCHEDULE, pace_gap: h.id === "h-puts" ? -0.25 : 0.3 } }) as Holding);
    draw({ holdings: paced });
    // the hero's cost is the cost and entry alone: no gap figure beside it
    for (const [id, drawn] of [["h-calls", "4.40 / 2.00"], ["h-puts", "1.00 / 2.00"]] as const) {
      const cost = card(id).querySelector<HTMLElement>(".nxp-hero-cost")!;
      expect(cost.querySelector(":scope > [aria-hidden='true']")!.textContent, id).toBe(drawn);
      expect(card(id).querySelector(".nxp-facts"), id).toBeNull();
      expect(within(card(id)).queryByText("pace gap"), id).toBeNull();
    }
    // nothing of the gap on the card, in any form
    expect(card("h-calls").textContent).not.toMatch(/pace gap|behind by|ahead by/);
    // the sheet still lists it in its exit schedule, labelled, in its outcome's colour
    fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of 1218_C7300/ }));
    const sheet = await screen.findByRole("dialog");
    const gap = within(sheet).getByText("pace gap").nextElementSibling as HTMLElement;
    expect(gap.textContent).toBe("behind by 0.30");
    expect(gap.dataset.outcome).toBe("loss");
  });

  it("gives an unvalued holding's card a dash in the hero and no gap", () => {
    const bare = { ...HOLDINGS[0]!, id: "h-bare", name: "bare", cost_to_close: null, schedule: null } as Holding;
    draw({ holdings: [bare] });
    const hero = card("h-bare").querySelector<HTMLElement>(".nxp-hero-cost")!;
    // no cost to close: a dash, and the entry still beside it where one is recorded
    expect(hero.querySelector(".sr-only")!.textContent).toBe("cost to close —, entry 2.00");
    expect(hero.querySelector(":scope > [aria-hidden='true']")!.textContent).toBe("— / 2.00");
    expect(hero.querySelector("[data-outcome]")).toBeNull();
  });

  it("still draws the watchlist outside the session, so a banner about it has a card to lead to", () => {
    draw({ session: false });
    expect(refs(region("Book"))).toContain("w-dec04");
  });
});

// ---- fixtures beyond the owner's book ----

const SCHEDULE = {
  on_pace: 1.5, pace_gap: 0.3, target: 1, stop: 4, target_dte: 10, manage_by_dte: 21,
  reached: null, manage_by_due: false, dte_at_open: 45,
};

/** A delta rule on the held call spread's short leg, linked to that holding. */
const SHORT_LEG = {
  ...QUOTES.find((q) => q.id === "w-lone")!,
  id: "r-calls-short", code: "US.SPXW261218C7300000", strike_date: "2026-12-18",
  held: true, positions: [{ id: "h-calls", name: "1218_C7300" }], threshold: 0.3, watched: 0.231,
  distance: 0.069, quote: { name: "SPXW 261218 7300.00C", option_delta: 0.231 },
} as Entry;

const SHORT_LEG_RULE = {
  ...MONITORS[0]!, id: "r-calls-short", code: "US.SPXW261218C7300000", strike_date: "2026-12-18",
  option_type: "CALL", strike: 7300, legs: null, enabled: true,
} as Monitor;

describe("a combo that only partly overlaps a holding (#346)", () => {
  const overlap = (over: Partial<BookProps> = {}) =>
    draw({ quotes: OVERLAP_QUOTES, holdings: OVERLAP_HOLDINGS, monitors: OVERLAP_MONITORS, ...over });
  const note = (ref: string) => card(ref).querySelector<HTMLElement>("[data-overlap]")?.textContent ?? null;
  const OVERLAP_ORDER = [
    "h-8050", "r-8050", "h-ic", "r-ic-calls", "h-7200",
    "r-8100", "w-7700", "r-ratio",
    "h-7700", "r-7700", "r-8050-delta", "w-8150-delta",
  ];

  it("is a card among the watched spreads with no note on it, and the holding's card keeps its own rules", () => {
    overlap();
    // a wing of a held condor names nothing unheld, and stays on the condor's card; the combos
    // that name a contract nobody holds follow the held spreads, under the same expiry; the holding
    // of one call is under Contracts (2026-11-17)
    expect(refs(region("Book"))).toEqual(OVERLAP_ORDER);
    // what each shares is said in its sheet, not on its card (the owner, 2026-11-17)
    for (const id of ["r-8100", "w-7700", "r-ratio"]) expect(note(id), id).toBeNull();
    expect(card("h-8050").querySelector("[data-overlap]")).toBeNull();
    expect(card("h-ic").querySelector("[data-overlap]")).toBeNull();
  });

  it("says it in the detail sheet too, and under privacy", async () => {
    overlap({ privacy: true });
    // not on its card (2026-11-17): the sheet says it
    expect(note("w-7700")).toBeNull();
    fireEvent.click(within(card("w-7700")).getByRole("button", { name: /details of 1231_C7700/ }));
    const sheet = await screen.findByRole("dialog");
    expect(sheet.querySelector("[data-overlap]")!.textContent).toBe("contains 1231_7700's C7700");
  });

  it("lists no cost to close in its sheet, as the desk's inspector lists none (2026-11-16)", async () => {
    overlap();
    fireEvent.click(within(card("r-8100")).getByRole("button", { name: /details of 1231_8100/ }));
    const sheet = await screen.findByRole("dialog");
    const labels = [...within(sheet).getByRole("group", { name: "figures" }).querySelectorAll("dt")].map((d) => d.textContent);
    // its value and Δ are its main line's (2026-12-24)
    expect(labels).toEqual(["Γ", "Θ", "ν"]);
  });

  it("is placed the same outside the session", () => {
    overlap({ session: false });
    expect(refs(region("Book"))).toEqual(OVERLAP_ORDER);
  });
});
