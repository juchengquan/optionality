/** The top of the page (the owner, 2026-12-17): one status line in place of the freshness sentence,
 *  the session lines folded into it, the References as pills with SPX's note an asterisk on the
 *  figure, and a quieter needs-you.
 *
 *  Nothing the old top said is dropped: what is no longer drawn is said on hover and to a reader.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Health, Holding, Reference } from "../shared/api";
import { needsYou } from "../needs";
import { NeedsLine } from "../NeedsLine";
import { ageWords, dotOf, DOT_WORDS, StatusLine } from "../StatusLine";
import { ReferencePills } from "../shared/ReferencePills";
import { sessionWords } from "../levels";
import { statusClock } from "../shared/format";
import { setDisplayZone } from "../shared/times";
import { holding } from "../testing/ownerBook";

afterEach(() => { cleanup(); vi.useRealTimers(); });
beforeEach(() => setDisplayZone("Asia/Singapore"));

describe("the dot says how the figures stand", () => {
  it("is green in the regular session with the last read ok", () => {
    expect(dotOf("regular", false)).toBe("ok");
  });

  it("is blue in the Curb and overnight, where the quotes are live and thin", () => {
    expect(dotOf("curb", false)).toBe("thin");
    expect(dotOf("overnight", false)).toBe("thin");
  });

  it("is grey while the market is closed, saying only that", () => {
    expect(dotOf("closed", false)).toBe("closed");
    expect(DOT_WORDS.closed).toBe("market closed");
  });

  it("makes no claim before the first read has landed", () => {
    for (const phase of ["regular", "curb", "overnight", "closed"] as const) expect(dotOf(phase, false, false)).toBe("waiting");
    // a failure before any read is still a failure
    expect(dotOf("regular", true, false)).toBe("failed");
  });

  it("is red when the last read failed, whatever the hour", () => {
    for (const phase of ["regular", "curb", "overnight", "closed"] as const) expect(dotOf(phase, true)).toBe("failed");
  });

  it("says what it means in words, every state its own", () => {
    expect(new Set(Object.values(DOT_WORDS)).size).toBe(5);
  });
});

describe("the status line's clock", () => {
  const now = new Date("2026-12-17T03:20:10Z");
  it("is the market's clock first, then the viewer's, with no \"fetched at\"", () => {
    expect(statusClock("2026-12-17 11:19:58+08:00", now)).toBe("22:19:58 ET · 11:19:58 SGT");
  });

  it("dates both clocks where the figures are not today's", () => {
    expect(statusClock("2026-12-15 11:19:58+08:00", now)).toBe("Mon 20261214 22:19:58 ET · Tue 20261215 11:19:58 SGT");
  });

  it("says it is waiting before the first sweep", () => {
    expect(statusClock(null, now)).toBe("waiting for first sweep");
  });
});

describe("the screen's age", () => {
  it("counts seconds, then minutes, then hours", () => {
    expect(ageWords(0)).toBe("0s ago");
    expect(ageWords(59)).toBe("59s ago");
    expect(ageWords(60)).toBe("1m ago");
    expect(ageWords(3599)).toBe("59m ago");
    expect(ageWords(3600)).toBe("1h ago");
  });
});

describe("the status line", () => {
  const draw = (over: Partial<React.ComponentProps<typeof StatusLine>> = {}) => render(
    <StatusLine fetchedAt="2026-12-17 11:19:58+08:00" polledAt="11:20:10 SGT" polledAtMs={Date.parse("2026-12-17T03:20:10Z")}
                refreshSeconds={15} sweepSeconds={15} dot="ok" session={null} {...over} />,
  );

  it("draws the clock, then the screen's age and both cadences on a quieter line", () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T03:20:22Z") });
    draw();
    expect(document.querySelector(".nx-status-clock")!.textContent).toBe("22:19:58 ET · 11:19:58 SGT");
    expect(document.querySelector(".nx-status-rest")!.textContent).toBe("screen 12s ago · page 15s · service 15s");
  });

  it("counts the screen's age up as time passes", () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T03:20:22Z") });
    draw();
    act(() => { vi.advanceTimersByTime(3000); });
    expect(document.querySelector(".nx-status-rest")!.textContent).toContain("screen 15s ago");
  });

  it("says no screen age before the first poll lands", () => {
    draw({ polledAt: null, polledAtMs: null });
    expect(document.querySelector(".nx-status-rest")!.textContent).toBe("page 15s · service 15s");
  });

  it("says the dot's meaning to a reader and on hover", () => {
    draw({ dot: "failed" });
    const dot = screen.getByRole("img", { name: DOT_WORDS.failed });
    expect(dot.getAttribute("title")).toBe(DOT_WORDS.failed);
    expect(dot.dataset.dot).toBe("failed");
  });

  it("keeps the old line's whole sentence on hover, the screen's own time included", () => {
    // the same day as the stamps: read against the real clock, the line dated them from 2026-12-18 on
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-17T03:20:22Z") });
    draw();
    expect(document.querySelector(".nx-status")!.getAttribute("title"))
      .toContain("fetched at 11:19:58 SGT · 22:19:58 ET · screen updated 11:20:10 SGT · refreshes every 15s · alarms checked every 15s");
  });

  it("adds the session's short words where it is not the regular one, the whole of them on hover", () => {
    draw({ dot: "thin", session: { short: "overnight, thin quotes", full: "overnight session — live quotes, thin" } });
    const suffix = document.querySelector<HTMLElement>(".nx-status-session")!;
    expect(suffix.querySelector("[aria-hidden]")!.textContent).toBe("overnight, thin quotes");
    expect(suffix.getAttribute("title")).toBe("overnight session — live quotes, thin");
    // a reader hears the whole, never the short form beside it
    expect(suffix.querySelector(".sr-only")!.textContent).toBe("overnight session — live quotes, thin");
  });

  it("adds nothing in the regular session", () => {
    draw();
    expect(document.querySelector(".nx-status-session")).toBeNull();
  });
});

describe("the session's words for the status line", () => {
  const legs = [{ side: "short" as const, option_type: "PUT" as const, strike: 7000 }];
  const live = holding("a", { strike_date: "2026-12-31", legs, fetched_at: "2026-11-16 09:30:00+08:00", valued_from: "live" });
  const fromClose = holding("b", {
    strike_date: "2026-12-31", legs, fetched_at: "2026-11-14 05:14:59+08:00",
    valued_from: "close", valued_on: "2026-11-13", valued_timing: "close",
  });

  it("is nothing in the regular session", () => {
    expect(sessionWords(null, null, [live], new Date(), "regular")).toBeNull();
  });

  it("shortens the overnight and Curb lines, keeping the whole as the full words", () => {
    expect(sessionWords(null, null, [live], new Date(), "overnight"))
      .toEqual({ short: "overnight, thin quotes", full: "overnight session — live quotes, thin" });
    expect(sessionWords(null, null, [live], new Date(), "curb"))
      .toEqual({ short: "Curb, thin quotes", full: "Curb — live quotes, thin" });
  });

  it("keeps every fact after the session's name in the short words too", () => {
    const said = sessionWords(null, null, [fromClose, live], new Date(), "overnight")!;
    expect(said.full).toBe("overnight session — live quotes, thin; 1 not quoted, as of the close, Fri 20261113 16:14 ET");
    expect(said.short).toBe("overnight, thin quotes; 1 not quoted, as of the close, Fri 20261113 16:14 ET");
  });

  it("is the market-closed line whole while nothing trades", () => {
    const said = sessionWords(null, null, [fromClose], new Date(), "closed")!;
    expect(said.short).toBe("market closed — as of the close, Fri 20261113 16:14 ET");
    expect(said.full).toBe(said.short);
  });
});

const ref = (over: Partial<Reference> = {}): Reference => ({
  id: "r1", code: "^GSPC", label: "SPX", source: "yahoo", name: "S&P 500", figure: 6974.08, field: "mid_price",
  change: -0.0015, error: null, delayed: null, last_known: true, delayed_by_minutes: null,
  fetched_at: "2026-12-17 11:19:40+08:00", ...over,
} as Reference);
const ibkr = ref({ id: "r2", code: "SPX", source: "ibkr", change: 0.0117, last_known: null, field: "last_price" });

describe("the References as pills", () => {
  it("draws one pill per label, its readings by source, the first with its move", () => {
    render(<ReferencePills references={[ref(), ibkr]} />);
    const pills = document.querySelectorAll(".nx-pill");
    expect(pills).toHaveLength(1);
    // yahoo's figure is its last known one, so it carries that mark; ibkr's is a last trade, live,
    // and "last" is not drawn (the owner, 2026-12-17)
    expect(pills[0]!.querySelector("[aria-hidden]")!.textContent).toBe("SPX6974.08−0.15%yahoo(last known)·6974.08ibkr");
  });

  it("keeps each reading's whole old wording on hover and for a reader", () => {
    render(<ReferencePills references={[ref(), ibkr]} />);
    const pill = screen.getByRole("button", { name: /SPX \(yahoo, last known\) 6974\.08 −0\.15%/ });
    expect(pill.getAttribute("title")).toBe("SPX (yahoo, last known) 6974.08 −0.15%\nSPX (ibkr) 6974.08 +1.17% last");
    expect(pill.textContent).toContain("SPX (ibkr) 6974.08 +1.17% last");
  });

  it("says a reading's time and a dash's reason outside the session", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-17T03:30:00Z") });
    render(<ReferencePills references={[ref({ figure: null, change: null, error: "no quote" })]}
                           timeOf={() => "11:19 SGT"} />);
    expect(screen.getByRole("button").getAttribute("title")).toBe("SPX (yahoo, last known) — tried at 11:19 SGT (no quote)");
  });

  it("draws no read-at time on the pill outside the session: it is the reading's words alone", () => {
    render(<ReferencePills references={[ref(), ibkr]} timeOf={() => "11:19 SGT"} />);
    const pill = screen.getByRole("button");
    expect(pill.querySelector(".nx-pill-short")!.getAttribute("aria-hidden")).toBe("true");
    expect(pill.querySelector(".nx-pill-short")!.textContent).not.toMatch(/read at|tried at|11:19/);
    // and still said on hover and to a reader
    expect(pill.title).toContain("read at 11:19 SGT");
    expect(pill.querySelector(".sr-only")!.textContent).toContain("read at 11:19 SGT");
  });

  it("shows the whole words when tapped, and hides them again", () => {
    render(<ReferencePills references={[ref(), ibkr]} />);
    const pill = screen.getByRole("button");
    expect(pill.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(pill);
    expect(pill.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("SPX (ibkr) 6974.08 +1.17% last", { selector: "li" })).toBeTruthy();
    fireEvent.click(pill);
    expect(screen.queryByText("SPX (ibkr) 6974.08 +1.17% last", { selector: "li" })).toBeNull();
  });

  it("keeps the move muted, coloured neither up nor down (the owner, 2026-12-17)", () => {
    render(<ReferencePills references={[ref({ change: 0 }), ref({ id: "v", label: "VIX", change: 0.01 }), ref({ id: "w", label: "W", change: -0.01 })]} />);
    const moves = [...document.querySelectorAll<HTMLElement>(".nx-pill-change")];
    expect(moves.map((c) => c.textContent)).toEqual(["+0.00%", "+1.00%", "−1.00%"]);
    for (const c of moves) expect(c.hasAttribute("data-sign")).toBe(false);
  });

  it("marks a figure that is not live, in the vendor's own words, and nothing for a live one", () => {
    render(<ReferencePills references={[
      ref({ id: "a", label: "A", last_known: true }),
      ref({ id: "b", label: "B", last_known: false, delayed: true, delayed_by_minutes: 15 }),
      ref({ id: "c", label: "C", last_known: false, delayed: true }),
      ref({ id: "d", label: "D", last_known: null, field: "last_price" }),
      ref({ id: "e", label: "E", last_known: true, delayed: true, delayed_by_minutes: 15 }),
    ]} />);
    const marks = (name: string) => [...screen.getByRole("button", { name: new RegExp(`^${name} `) })
      .querySelectorAll(".nx-pill-mark")].map((m) => m.textContent);
    // in brackets after its source (the owner, 2026-12-17): `·` is only between readings
    expect(marks("A")).toEqual(["(last known)"]);
    expect(marks("B")).toEqual(["(15m late)"]);
    expect(marks("C")).toEqual(["(delayed)"]);
    // a last trade from a live feed is live: "last" stays in its words, never drawn
    expect(marks("D")).toEqual([]);
    expect(marks("E")).toEqual(["(15m late, last known)"]);
    for (const pill of document.querySelectorAll(".nx-pill")) expect(pill.querySelectorAll(".nx-pill-sep")).toHaveLength(0);
  });

  it("marks SPX's figure with an asterisk where it is not current, the reason on hover and to a reader", () => {
    render(<ReferencePills references={[ref(), ibkr]} spxNotes={["index not computed overnight — the last close's level"]} />);
    const mark = document.querySelector("[data-spx-mark]")!;
    expect(mark.textContent).toBe("*");
    // on the word SPX, not on one reading's figure: the note is about SPX, whichever source
    expect(mark.closest(".nx-pill-name")!.textContent).toBe("SPX*");
    expect(document.querySelector(".nx-pill-fig")!.textContent).toBe("6974.08");
    const pill = screen.getByRole("button");
    expect(pill.getAttribute("title")).toContain("* SPX: index not computed overnight — the last close's level");
    expect(pill.textContent).toContain("* SPX: index not computed overnight — the last close's level");
  });

  it("says SPX's note as a line of its own where no pill is SPX's, so it is never lost", () => {
    render(<ReferencePills references={[ref({ label: "VIX", code: "^VIX" })]} spxNotes={["index not computed overnight — the last close's level"]} />);
    expect(document.querySelector("[data-spx-mark]")).toBeNull();
    expect(screen.getByText("* SPX: index not computed overnight — the last close's level")).toBeTruthy();
  });

  it("draws nothing with nothing kept and nothing to note", () => {
    const { container } = render(<ReferencePills references={[]} />);
    expect(container.firstChild).toBeNull();
  });
});

const health = { provider: { name: "moomoo", ok: false }, monitor: { alarms: { label: "active", bad: false } } } as unknown as Health;

describe("needs-you carries each item's name and state as data", () => {
  it("names the row and says its state apart, the line's words unchanged", () => {
    const items = needsYou([
      { id: "w", code: "1218_7150P", legs: [], triggered: true, held: false } as never,
    ], [], health, null);
    expect(items).toEqual([
      { kind: "fault", name: "moomoo", state: "down — the figures are stale", text: "moomoo down — the figures are stale", service: true },
      { kind: "entry", name: "1218_7150P", state: "entry signal", text: "1218_7150P entry signal", ref: "w" },
    ]);
  });

  it("splits a row's error after its name, and a holding's Level", () => {
    const items = needsYou([{ id: "x", code: "X", legs: [], error: "unknown contract" } as never], [], null,
      [{ id: "p", name: "1231_7000P", schedule: { reached: "stop", manage_by_due: true } } as unknown as Holding]);
    expect(items.map((n) => [n.name, n.state, n.text])).toEqual([
      ["X", "— unknown contract", "X — unknown contract"],
      ["1231_7000P", "at stop", "1231_7000P at stop"],
      ["1231_7000P", "at its manage-by", "1231_7000P at its manage-by"],
    ]);
  });
});

describe("the needs-you line", () => {
  const items = [
    { kind: "alarm", name: "20270122_P6350_P6300", state: "ringing", text: "20270122_P6350_P6300 ringing", ref: "a" },
    { kind: "entry", name: "20270122 P6350", state: "entry signal", text: "20270122 P6350 entry signal", ref: "b" },
  ] as const;

  const down = { kind: "fault", name: "moomoo", state: "down — the figures are stale",
                 text: "moomoo down — the figures are stale", service: true } as const;

  it("on the desk: says only what no row shows, the rows being highlighted (the owner, 2026-12-24)", () => {
    render(<NeedsLine items={[down, ...items]} arrangement="desk" entryStyle="opportunity" />);
    const line = screen.getByRole("status", { name: "needs you" });
    // what a reader hears and a copy takes: the label, its count and each item apart
    expect(line.textContent).toBe("needs you 1: moomoo down — the figures are stale");
    expect([...line.querySelectorAll(".nx-need")].map((n) => [
      n.querySelector(".nx-need-name")!.textContent, n.querySelector(".nx-need-state")!.textContent,
    ])).toEqual([["moomoo", "down — the figures are stale"]]);
  });

  it("on the desk: is not drawn where every item is a row's own", () => {
    const { container } = render(<NeedsLine items={[...items]} arrangement="desk" entryStyle="opportunity" />);
    expect(container.firstChild).toBeNull();
  });

  it("on the phone: one line, the most serious item, a button to its row (the owner, 2026-12-24)", () => {
    const onReveal = vi.fn();
    render(<NeedsLine items={[items[0]]} arrangement="phone" entryStyle="opportunity" onReveal={onReveal} />);
    const line = screen.getByRole("status", { name: "needs you" });
    // the glyph and the state say what it is: the label is a reader's
    expect(line.querySelector(".nx-needs-label")).toBeNull();
    expect(within(line).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(line).getByRole("button", { name: "20270122_P6350_P6300 ringing" }));
    expect(onReveal).toHaveBeenCalledWith("a");
  });

  it("on the phone: counts the others beside it, and a tap on the count lists them", () => {
    const onReveal = vi.fn();
    render(<NeedsLine items={[...items, { ...down }]} arrangement="phone" entryStyle="opportunity" onReveal={onReveal} />);
    const line = screen.getByRole("status", { name: "needs you" });
    const more = within(line).getByRole("button", { name: "2 more need you" });
    expect(more.textContent).toContain("+2");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(within(line).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(within(line).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(within(line).getByRole("button", { name: "20270122 P6350 entry signal" }));
    expect(onReveal).toHaveBeenCalledWith("b");
    fireEvent.click(more);
    expect(within(line).getAllByRole("listitem")).toHaveLength(1);
  });

  it("is not drawn at all with nothing to say", () => {
    const { container } = render(<NeedsLine items={[]} arrangement="desk" entryStyle="opportunity" />);
    expect(container.firstChild).toBeNull();
  });
});
