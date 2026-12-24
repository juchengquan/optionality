/** The pace explained (#333, ADR 0011): the gap in words wherever the page shows it, and in the
 *  desk's inspector and the phone's holding detail the target on decay alone, the DTE at open and the √T
 *  working behind the icon beside "on pace" (2026-12-23), and the split of the gap that `/positions/{id}/vol` serves — read once when a
 *  holding is opened, never polled, and never shown under another holding.
 *
 *  Every figure is the service's. The split's gap is the one at the last close (the route's `gap`),
 *  which the fixtures keep apart from the schedule's live `pace_gap`, so a page that split the live
 *  gap itself would say other figures than these. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Holding, Vol } from "../shared/api";
import type { BookProps } from "../Book";
import { DeskBook } from "../desk/DeskBook";
import { PhoneBook } from "../phone/PhoneBook";
import { HOLDINGS, MONITORS, payoffAnswer, QUOTES, samplesAnswer, volAnswer, VOLS } from "../testing/ownerBook";
import { heldOrNot } from "../testing/held";

/** Every request the page made, as `METHOD path`. */
let asked: string[] = [];
/** answers held back by path, released by the test: how a slow `/vol` is made */
let held: Map<string, (body: Vol) => void>;
let holdBack: RegExp | null;
/** a holding's split served in place of the owner's book's */
let volOver: Record<string, Vol>;

beforeEach(() => {
  asked = [];
  held = new Map();
  holdBack = null;
  volOver = {};
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api/, "");
    asked.push(`${init?.method ?? "GET"} ${path}`);
    const ok = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) });
    if (holdBack?.test(path)) {
      return new Promise((resolve) => { held.set(path, (body) => resolve(ok(body))); });
    }
    // every route the inspector and the sheet read, answered by name: the vol split, the payoff
    // and the samples
    const over = /^\/positions\/([^/]+)\/vol$/.exec(path)?.[1];
    const body = (over ? volOver[over] : undefined) ?? volAnswer(path) ?? payoffAnswer(path) ?? samplesAnswer(path);
    return Promise.resolve(body ? ok(body)
      : { ok: false, status: 404, json: () => Promise.resolve({ detail: "not served here" }) });
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A schedule as `/positions/values` serves it, with a live gap that is not the split's. */
const schedule = (pace_gap: number | null) => ({
  dte_at_open: 45, on_pace: 1.84, pace_gap, target: 1, stop: 4, target_dte: 11, manage_by_dte: 21,
  reached: null, manage_by_due: false,
});
const GAPS: Record<string, number> = { "h-puts": -0.5, "h-calls": 0.47 };
/** the condor's two spreads scheduled; the 4-leg condor with no Opened, so no schedule */
const scheduled: Holding[] = HOLDINGS.map((h) =>
  h.id in GAPS ? { ...h, schedule: schedule(GAPS[h.id]!) } : h);

function props(over: Partial<BookProps> = {}): BookProps {
  return {
    quotes: QUOTES, monitors: MONITORS, holdings: scheduled, holdingsError: null, holdingsAt: null,
    session: false, privacy: false, entryStyle: "opportunity", ...over,
  };
}

const volAsked = () => asked.filter((a) => a.endsWith("/vol"));
const deskRow = (id: string) =>
  [...document.querySelectorAll<HTMLElement>(".nxd-row[data-ref]")].find((r) => r.dataset.ref === id)!;
/** The value cell, where the gap is drawn beside the cost since 2026-11-16, and the gap in it. */
const valueCell = (id: string) => deskRow(id).querySelector<HTMLElement>('[data-col="value"] .nxd-v');
const gapIn = (el: HTMLElement | null) => el?.querySelector<HTMLElement>("[data-outcome]") ?? null;

function inspect(id: string, name: string) {
  fireEvent.click(within(deskRow(id)).getByRole("button", { name: heldOrNot(name) }));
  return screen.getByRole("complementary", { name: `inspector: ${name}` });
}
const paceOf = (root: HTMLElement) => within(root).getByRole("region", { name: "the pace explained" });
const splitOf = async (root: HTMLElement) => {
  const pace = paceOf(root);
  await waitFor(() => expect(pace.querySelector("[data-split]")).toBeTruthy());
  return pace.querySelector<HTMLElement>("[data-split]")!;
};

/** What a note behind an icon says (the owner, 2026-12-23): its icon, found by what it is about, pressed,
 *  and the note's own box, which is drawn over the page and not in `root`. */
async function noteOf(root: HTMLElement, about: string): Promise<HTMLElement> {
  fireEvent.click(within(root).getByRole("button", { name: `about ${about}` }));
  return screen.findByRole("dialog", { name: `about ${about}` });
}
/** a figure of the exit schedule, by its label: a label with a note's icon beside it is a word in its `dt` */
const scheduleSays = (root: HTMLElement, label: string) =>
  within(root.querySelector<HTMLElement>("[data-section='schedule']")!).getByText(label).closest("dt")!.nextElementSibling!.textContent;

describe("the gap beside the cost in the desk's value column: signed, its words beside it for a pointer and a reader (#379, 2026-11-16)", () => {
  it("writes behind as + and ahead as −, in the outcome colour, and the cost alone without a schedule", () => {
    render(<DeskBook {...props()} />);
    expect(gapIn(valueCell("h-calls"))?.textContent).toBe("+0.47");
    expect(valueCell("h-calls")?.title).toBe("cost to close 4.40, pace gap behind by 0.47");
    expect(gapIn(valueCell("h-calls"))?.dataset.outcome).toBe("loss");
    expect(gapIn(valueCell("h-puts"))?.textContent).toBe("\u22120.50");
    expect(valueCell("h-puts")?.title).toBe("cost to close 1.00, pace gap ahead by 0.50");
    expect(gapIn(valueCell("h-puts"))?.dataset.outcome).toBe("gain");
    expect(valueCell("h-ic")?.textContent).toBe("1.00");
    expect(gapIn(valueCell("h-ic"))).toBeNull();
  });
});

describe("a gap of nothing, to two places (review of #415)", () => {
  it("is on pace in words, drawn 0.00 in no colour, and never ahead or behind by 0.00", async () => {
    const { costAndPace, paceOutcome, paceSigned, paceWords } = await import("../pace");
    for (const g of [0, 0.001, -0.004]) {
      expect(paceWords(g)).toBe("on pace");
      expect(paceSigned(g)).toBe("0.00");
      expect(paceOutcome(g)).toBeUndefined();
      expect(costAndPace({ cost_to_close: 3.05, schedule: { pace_gap: g } as never }))
        .toEqual({ cost: "3.05", gap: "0.00", text: "3.05 0.00", words: "3.05, on pace" });
    }
    // the first gap that rounds away from nothing is said and coloured as it is
    expect(paceWords(0.005)).toBe("behind by 0.01");
    expect(paceOutcome(0.005)).toBe("loss");
    expect(paceSigned(-0.005)).toBe("\u22120.01");
  });

  it("is drawn in the desk's value column with no colour and titled on pace", () => {
    render(<DeskBook {...props({ holdings: scheduled.map((h) => h.id === "h-calls" ? { ...h, schedule: schedule(0) } : h) })} />);
    expect(valueCell("h-calls")?.textContent).toBe("4.40 0.00");
    expect(valueCell("h-calls")?.title).toBe("cost to close 4.40, on pace");
    expect(valueCell("h-calls")?.querySelector("[data-outcome]")?.getAttribute("data-outcome") ?? null).toBeNull();
  });
});

describe("the pace explained, in the desk's inspector", () => {
  it("says the target on decay alone in the schedule, the DTE at open and the √T working behind an icon there, and the live gap once", async () => {
    render(<DeskBook {...props()} />);
    const insp = inspect("h-puts", "1218_P6400");
    // the live gap is the inspector's figure, in words, and said there and nowhere else in it
    expect(within(insp).getByText("pace gap").nextElementSibling!.textContent).toBe("ahead by 0.50");
    expect(insp.textContent!.split("ahead by 0.50")).toHaveLength(2);
    expect(scheduleSays(insp, "on pace")).toBe("1.84");
    expect(scheduleSays(insp, "target on decay alone")).toBe("11 DTE");
    // what "on pace" means is behind its icon, and nowhere in sight until it is asked for
    expect(document.body.textContent).not.toMatch(/opened at 45 DTE|A shape, not a price/);
    const note = await noteOf(insp, "on pace");
    expect(note.textContent).toContain("opened at 45 DTE");
    // the served on-pace with its working in the row's own served figures: Entry, DTE and D₀
    expect(note.textContent).toContain("on pace 1.84 = 2.00 × √(38 ÷ 45)");
    expect(note.textContent).toMatch(/A shape, not a price/);
    await splitOf(insp);
  });

  for (const surface of ["desk", "phone"] as const) {
    it(`opens and shuts the note on "on pace" with the detail left open, by its icon and by Escape, on the ${surface}`, async () => {
      let detail: HTMLElement;
      if (surface === "desk") {
        render(<DeskBook {...props()} />);
        detail = inspect("h-puts", "1218_P6400");
      } else {
        drawPhone();
        fireEvent.click(within(card("h-puts")).getByRole("button", { name: /details of 1218_P6400/ }));
        detail = await screen.findByRole("dialog");
      }
      const icon = within(detail).getByRole("button", { name: "about on pace" });
      const shut = async () => {
        await waitFor(() => expect(screen.queryByRole("dialog", { name: "about on pace" })).toBeNull());
        expect(detail.isConnected && !detail.hidden).toBe(true);
        expect(within(detail).getByRole("button", { name: "about on pace" })).toBe(icon);
        expect(document.body.textContent).not.toMatch(/A shape, not a price/);
      };
      expect((await noteOf(detail, "on pace")).textContent).toMatch(/A shape, not a price/);
      fireEvent.click(icon);
      await shut();
      fireEvent.keyDown(await noteOf(detail, "on pace"), { key: "Escape" });
      await shut();
    });
  }

  it("splits the gap with the route's own figures, at the close they were measured to", async () => {
    render(<DeskBook {...props()} />);
    const split = await splitOf(inspect("h-puts", "1218_P6400"));
    // the route's gap (-0.42 at the 20261109 close), not the schedule's live -0.50
    expect(split.textContent).toContain("at the 20261109 close: ahead by 0.42");
    // in the outcome colour, as every gap in words is
    expect(within(split).getByText("ahead by 0.42").dataset.outcome).toBe("gain");
    // vol 0.31 hurt and the rest -0.73 helped, as served: a page subtracting from the live gap
    // would say the rest saved 0.81
    expect(split.textContent).toContain("vol cost you 0.31 · the rest saved you 0.73");
    // the days it is over and the vega it is worked with, behind the icon beside it
    expect(split.textContent).not.toMatch(/over 6 days/);
    expect((await noteOf(split, "what vol did")).textContent).toBe("over 6 days from 20261103 · position ν −0.86");
    // the hypothetical is never shown beside a measurement
    expect(split.textContent).not.toMatch(/would cover/);
    expect(volAsked()).toEqual(["GET /positions/h-puts/vol"]);
  });

  it("says why the route cannot split it, in the route's words, and what would cover the gap", async () => {
    render(<DeskBook {...props()} />);
    const split = await splitOf(inspect("h-calls", "1218_C7300"));
    expect(split.textContent).toContain("at the 20261109 close: behind by 2.27");
    expect(within(split).getByText("behind by 2.27").dataset.outcome).toBe("loss");
    expect(split.textContent).toContain(`vol cannot be split out: ${VOLS["h-calls"]!.reason}`);
    expect(split.textContent).toContain("1.82 vol points would cover this gap · position ν −1.25");
    expect(split.textContent).not.toMatch(/cost you|saved you/);
  });

  it("says the route's rest as served, and adds up nothing of its own", async () => {
    // figures no sum of the page's could reach: the rest is what the service said, whatever the
    // gap and the vol part beside it would make of it
    volOver["h-puts"] = { ...VOLS["h-puts"]!, rest: -0.5 };
    render(<DeskBook {...props()} />);
    const split = await splitOf(inspect("h-puts", "1218_P6400"));
    expect(split.textContent).toContain("vol cost you 0.31 · the rest saved you 0.50");
  });

  it("says nothing has moved on the day it was opened, rather than that vol cost nothing", async () => {
    volOver["h-puts"] = { vol: 0, from: "2026-11-09", to: "2026-11-09", days: 0,
      reason: "only 20261109, the day it was Opened, is recorded: nothing has moved yet",
      at: "2026-11-09", timing: "in-hours", gap: 0, gap_reason: null, rest: null, vega: -0.86,
      cover: 0, cover_reason: null };
    render(<DeskBook {...props()} />);
    const split = await splitOf(inspect("h-puts", "1218_P6400"));
    expect(split.textContent).toContain(
      "vol cannot be split out: only 20261109, the day it was Opened, is recorded: nothing has moved yet");
    expect(split.textContent).not.toMatch(/cost you|saved you/);
  });

  it("says why no figure covers the gap, in the route's words", async () => {
    volOver["h-calls"] = { ...VOLS["h-calls"]!, vega: 0, cover: null,
      cover_reason: "its legs' vegas cancel out, so no move in vol would cover the gap" };
    render(<DeskBook {...props()} />);
    const split = await splitOf(inspect("h-calls", "1218_C7300"));
    expect(split.textContent).toContain("vol cannot be split out");
    expect(split.textContent).toContain("its legs' vegas cancel out, so no move in vol would cover the gap");
    expect(split.textContent).not.toMatch(/would cover this gap/);
  });

  it("says a reason once where the vol part and the gap share it", async () => {
    const none = "no day has been recorded for it yet";
    volOver["h-puts"] = { vol: null, from: null, to: null, days: null, reason: none, at: null, timing: null,
      gap: null, gap_reason: none, rest: null, vega: null, cover: null, cover_reason: none };
    render(<DeskBook {...props()} />);
    const split = await splitOf(inspect("h-puts", "1218_P6400"));
    expect(split.textContent).toContain(`vol cannot be split out: ${none}`);
    expect(split.textContent!.split(none)).toHaveLength(2);
  });

  describe("says what the sample the split is at was, as the route says it", () => {
    it.each([
      ["in-hours", "as of 20261109, in hours:"],
      ["before-open", "as of 20261109, before the open:"],
      ["after-close", "as of 20261109, after the close:"],
      ["unrecorded", "as of 20261109:"],
    ] as const)("%s", async (timing, words) => {
      volOver["h-puts"] = { ...VOLS["h-puts"]!, timing };
      render(<DeskBook {...props()} />);
      const split = await splitOf(inspect("h-puts", "1218_P6400"));
      expect(split.textContent).toContain(`${words} ahead by 0.42`);
      expect(split.textContent).not.toMatch(/at the 20261109 close/);
    });
  });

  describe("says why there is no gap to split, as served, and invents nothing", () => {
    // each cause the service names, under a vol part it did measure
    it.each([
      "20261109 has no Cost to close",
      "Entry is not recorded, so there is no On-pace to measure a gap from",
      "there is no On-pace at 0 DTE for a holding opened at 0 DTE",
    ])("%s", async (why) => {
      volOver["h-puts"] = { ...VOLS["h-puts"]!, gap: null, rest: null, cover: null,
        gap_reason: why, cover_reason: why };
      render(<DeskBook {...props()} />);
      const split = await splitOf(inspect("h-puts", "1218_P6400"));
      expect(split.textContent).toContain("vol cost you 0.31");
      expect(split.textContent).toContain(`no gap to split: ${why}`);
      // said once, though it is the cover's reason too
      expect(split.textContent!.split(why)).toHaveLength(2);
      expect(split.textContent).not.toMatch(/the rest|close:/);
    });
  });

  it("asks nothing and says nothing for a holding with no schedule", async () => {
    render(<DeskBook {...props()} />);
    const insp = inspect("h-ic", "1231_IC");
    expect(within(insp).queryByRole("region", { name: "the pace explained" })).toBeNull();
    await act(async () => {});
    expect(volAsked()).toEqual([]);
  });

  it("says the read failed, and keeps the rest of the explanation", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      const path = String(url).replace(/^.*\/api/, "");
      if (path.endsWith("/vol")) {
        return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ detail: "internal error" }) });
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(payoffAnswer(path) ?? samplesAnswer(path)) });
    }));
    render(<DeskBook {...props()} />);
    const insp = inspect("h-puts", "1218_P6400");
    await waitFor(() => expect(paceOf(insp).textContent).toMatch(/what vol did could not be read/));
    expect(scheduleSays(insp, "target on decay alone")).toBe("11 DTE");
    expect((await noteOf(insp, "on pace")).textContent).toContain("opened at 45 DTE");
  });

  it.each([true, false])("reads it once and never polls it, in session: %s", async (session) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = render(<DeskBook {...props({ session })} />);
    await splitOf(inspect("h-puts", "1218_P6400"));
    // the figures move as polls and refreshes deliver them, and time passes: nothing more is asked
    for (const pnl of [90, 80, 70]) {
      const moved = scheduled.map((h) => ({ ...h, pnl }));
      view.rerender(<DeskBook {...props({ session, holdings: moved })} />);
      await act(async () => { vi.advanceTimersByTime(60_000); });
    }
    expect(volAsked()).toEqual(["GET /positions/h-puts/vol"]);
  });

  it("never shows one holding's split under another, whichever answer lands last", async () => {
    holdBack = /\/vol$/;
    render(<DeskBook {...props()} />);
    inspect("h-calls", "1218_C7300");
    const insp = inspect("h-puts", "1218_P6400");
    expect(volAsked()).toEqual(["GET /positions/h-calls/vol", "GET /positions/h-puts/vol"]);
    // the first holding's answer lands after the second was asked for: it lands nowhere
    await act(async () => { held.get("/positions/h-calls/vol")!(VOLS["h-calls"]!); });
    expect(paceOf(insp).querySelector("[data-split]")).toBeNull();
    expect(paceOf(insp).textContent).not.toMatch(/2\.27|1\.82/);
    await act(async () => { held.get("/positions/h-puts/vol")!(VOLS["h-puts"]!); });
    expect((await splitOf(insp)).textContent).toContain("ahead by 0.42");
  });

  it("never shows the last holding's split under the next while the next's is asked for", async () => {
    holdBack = /\/vol$/;
    render(<DeskBook {...props()} />);
    inspect("h-calls", "1218_C7300");
    await act(async () => { held.get("/positions/h-calls/vol")!(VOLS["h-calls"]!); });
    // the first holding's split arrived and was shown; the next one opened asks for its own
    const insp = inspect("h-puts", "1218_P6400");
    expect(paceOf(insp).querySelector("[data-split]")).toBeNull();
    expect(paceOf(insp).textContent).toMatch(/reading what vol did/);
  });

  it("keeps the shown holding's split when an older answer lands after it", async () => {
    holdBack = /\/vol$/;
    render(<DeskBook {...props()} />);
    inspect("h-calls", "1218_C7300");
    const insp = inspect("h-puts", "1218_P6400");
    await act(async () => { held.get("/positions/h-puts/vol")!(VOLS["h-puts"]!); });
    await act(async () => { held.get("/positions/h-calls/vol")!(VOLS["h-calls"]!); });
    expect((await splitOf(insp)).textContent).toContain("vol cost you 0.31");
  });

  it("says nothing a stranger could read under privacy: no money and no contract count", async () => {
    const seven = scheduled.map((h) => ({ ...h, contracts: 7 }));
    render(<DeskBook {...props({ privacy: true, holdings: seven })} />);
    const insp = inspect("h-puts", "1218_P6400");
    await splitOf(insp);
    const pace = paceOf(insp);
    // every figure in it is points per contract, so it is all kept and none of it is money
    expect(pace.textContent).not.toMatch(/\$|×7|7 contracts/);
    expect(pace.textContent).toContain("vol cost you 0.31");
  });
});

// ---- the phone

function drawPhone(over: Partial<BookProps> = {}) {
  return render(<div className="nx"><PhoneBook {...props({ session: true, ...over })} /></div>);
}
const card = (ref: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-ref]")].find((el) => el.dataset.ref === ref)!;

describe("the pace explained, in the phone's holding detail", () => {
  it("says the gap in words in the exit schedule, and explains it beneath", async () => {
    drawPhone();
    fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of 1218_C7300/ }));
    const sheet = await screen.findByRole("dialog");
    const gap = within(sheet).getByText("pace gap").nextElementSibling as HTMLElement;
    expect(gap.textContent).toBe("behind by 0.47");
    expect(gap.dataset.outcome).toBe("loss");
    // said once in the sheet: the explanation beneath does not say it again
    await splitOf(sheet);
    expect(sheet.textContent!.split("behind by 0.47")).toHaveLength(2);
    expect(scheduleSays(sheet, "target on decay alone")).toBe("11 DTE");
    const note = await noteOf(sheet, "on pace");
    expect(note.textContent).toContain("opened at 45 DTE");
    expect(note.textContent).toContain("on pace 1.84 = 2.00 × √(38 ÷ 45)");
    const split = await splitOf(sheet);
    expect(split.textContent).toContain(`vol cannot be split out: ${VOLS["h-calls"]!.reason}`);
    expect(split.textContent).toContain("1.82 vol points would cover this gap");
  });

  it("reads it once per holding opened, and never under the next one", async () => {
    holdBack = /\/vol$/;
    // outside the session, the sheet's history open from the start (#374) beside it
    drawPhone({ session: false });
    fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of 1218_C7300/ }));
    await screen.findByRole("dialog");
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(card("h-puts")).getByRole("button", { name: /details of 1218_P6400/ }));
    const sheet = await screen.findByRole("dialog");
    await waitFor(() => expect(within(sheet).getByRole("heading", { name: "1218_P6400" })).toBeTruthy());
    await act(async () => { held.get("/positions/h-calls/vol")?.(VOLS["h-calls"]!); });
    expect(paceOf(sheet).textContent).not.toMatch(/2\.27|1\.82/);
    await act(async () => { held.get("/positions/h-puts/vol")!(VOLS["h-puts"]!); });
    expect((await splitOf(sheet)).textContent).toContain("vol cost you 0.31 · the rest saved you 0.73");
    expect(volAsked().filter((a) => a.includes("h-puts"))).toEqual(["GET /positions/h-puts/vol"]);
  });

  for (const session of [true, false]) {
    it(`draws no pace gap on the card, the sheet's exit schedule keeping it labelled, with its words and colour (2026-12-23, ${session ? "in" : "out of"} session)`, async () => {
      drawPhone({ session });
      for (const [id, drawn] of [["h-puts", "1.00 / 2.00"], ["h-calls", "4.40 / 2.00"]] as const) {
        const cost = card(id).querySelector<HTMLElement>(".nxp-hero-cost")!;
        expect(cost.querySelector(":scope > [aria-hidden='true']")!.textContent, id).toBe(drawn);
        expect(cost.querySelector("[data-outcome]"), id).not.toBeNull();
        expect(within(card(id)).queryByText("pace gap"), id).toBeNull();
        expect(card(id).textContent, id).not.toMatch(/behind by|ahead by/);
        expect(card(id).querySelector(".nxp-facts"), id).toBeNull();
      }
      // the gap lives in the sheet's exit schedule, labelled
      fireEvent.click(within(card("h-calls")).getByRole("button", { name: /details of 1218_C7300/ }));
      const sheet = await screen.findByRole("dialog");
      const gap = within(sheet).getByText("pace gap").nextElementSibling as HTMLElement;
      expect(gap.textContent).toBe("behind by 0.47");
      expect(gap.dataset.outcome).toBe("loss");
    });
  }
});
