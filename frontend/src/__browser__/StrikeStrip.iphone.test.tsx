/** The strike strip (#297) on the phone, MEASURED under Playwright's iPhone profile — touch,
 *  `isMobile`, a 390px screen — on the owner-shaped book: every card's strip and the sheet's sit
 *  inside their card and the screen, push nothing sideways, keep each label inside the strip and
 *  clear of every other, and put SPX's dot on the scale. With no derived price the same strikes
 *  and Δ are drawn and the reason wraps inside the card. Runs in the suite's `iphone` instance.
 */
import { page, userEvent } from "vitest/browser";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Entry, Holding } from "../shared/api";
import { Next } from "../Next";
import { StrikeStrip } from "../StrikeStrip";
import { stripOfHolding, type Strip } from "../strip";
import { HOLDINGS, MONITORS, payoffAnswer, QUOTES, samplesAnswer, volAnswer, served } from "../testing/ownerBook";
import { STALE_SPX_REASON } from "../testing/pageWalk";
import { overflowsSideways, settle } from "./nextBook";
import { tooSmall } from "./targets";

afterEach(cleanup);

/* The owner-shaped book, served from this file: a non-test module may not import test support. */
const health = {
  db: true, provider: { name: "moomoo", ok: true },
  monitor: { last_sweep_at: "2026-11-10 23:14:05+08:00", alarms: { label: "active", bad: false },
    fetched_at: "2026-11-10 23:14:05+08:00" },
  settings: { sweep_seconds: 15, expired_retention_days: 7, manage_by_dte: 21, display_tz: "Asia/Singapore" },
};

const REASON = "the Provider gives no option premium to derive it from";
function bare<T extends Entry | Holding>(row: T): T {
  return { ...row, spx: null, spx_reason: REASON,
    short_strikes: row.short_strikes.map((s) => ({ ...s, points: null, sigma: null, one_sigma: null })) };
}

function serve(quotes: object[], holdings: object[]): void {
  window.fetch = ((url: string, init?: RequestInit) => {
    // the payoff beside the strip is a read, POST included, and is answered (#291)
    const payoff = payoffAnswer(String(url).replace(/^.*\/api/, ""));
    // and a holding's samples (#295), a read too: an empty list in their place would break the page
    const read = payoff ?? samplesAnswer(String(url).replace(/^.*\/api/, ""))
      // and the pace split (#333), read once when a holding is opened
      ?? volAnswer(String(url).replace(/^.*\/api/, ""));
    if (read) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(read) });
    if (init?.method && init.method !== "GET") {
      return Promise.resolve({ ok: false, status: 409, json: () => Promise.resolve({ detail: "refused" }) });
    }
    const path = String(url).replace(/^.*\/api/, "");
    const body = path === "/quotes" ? quotes : path === "/monitors" ? MONITORS
      : path === "/health" ? health : path === "/positions/values" ? holdings : [];
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  }) as unknown as typeof fetch;
}

/** A debit put spread on the watchlist, bought at 6950 and sold at 6900: its SHORT strike is the
 *  outermost mark, so its label — strike and Δ, the widest on a strip — sits at the scale's edge. */
const DEBIT = {
  ...QUOTES.find((q) => q.id === "w-dec04")!, id: "w-debit", code: "1204_P6950D", strike_date: "2026-12-04",
  legs: [{ sign: 1, option_type: "PUT", strike: 6950 }, { sign: -1, option_type: "PUT", strike: 6900 }],
  short_strikes: [served("2026-12-04", "PUT", 6900, -0.481, 38, 7100.25)], spx: 7100.25,
  triggered: false, fill: 40,
};

async function show(priced = true) {
  serve(priced ? [...QUOTES, DEBIT] : QUOTES.map(bare), priced ? HOLDINGS : HOLDINGS.map(bare));
  render(<Next />);
  await settle();
  await settle();
  window.scrollTo(0, 0);
}

const SPREADS = ["h-puts", "h-calls", "h-ic", "w-dec04", "w-dec18", "w-dec31"];
const PRICED = [...SPREADS, "w-debit"];
const card = (ref: string) =>
  [...document.querySelectorAll<HTMLElement>(".nxp-card[data-ref]")].find((el) => el.dataset.ref === ref)!;

const inside = (inner: DOMRect, outer: DOMRect) =>
  inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5;
const overlap = (a: DOMRect, b: DOMRect) =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

/** Everything wrong with one strip's geometry, in words: a strip outside its box or the screen, a
 *  label outside the strip, two labels on top of each other, a dot off the scale. */
function faults(fig: HTMLElement, box: HTMLElement): string[] {
  const out: string[] = [];
  const edge = document.documentElement.clientWidth;
  const f = fig.getBoundingClientRect();
  if (!inside(f, box.getBoundingClientRect())) out.push(`strip ${f.left}–${f.right} outside its box`);
  if (f.left < 0 || f.right > edge + 0.5) out.push(`strip ${f.left}–${f.right} past the screen`);
  // a strike's label, and each distance drawn on the scale (2026-11-17): the same rules hold for both
  const labels = [...fig.querySelectorAll<HTMLElement>(".nxs-l, .nxs-spx-l:not([data-unfit]), .nxs-gap:not([data-unfit]) .nxs-gap-l")];
  if (labels.length === 0) out.push("no labels drawn");
  for (const l of labels) {
    if (!inside(l.getBoundingClientRect(), f)) out.push(`label ${l.textContent} outside the strip`);
  }
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      if (overlap(labels[i]!.getBoundingClientRect(), labels[j]!.getBoundingClientRect())) {
        out.push(`labels ${labels[i]!.textContent} and ${labels[j]!.textContent} overlap`);
      }
    }
  }
  const words = fig.querySelector<HTMLElement>(".nxs-words")!;
  if (!inside(words.getBoundingClientRect(), f)) out.push("the words reach past the strip");
  const dot = fig.querySelector<HTMLElement>(".nxs-spx");
  if (dot && !inside(dot.getBoundingClientRect(), fig.querySelector<HTMLElement>(".nxs-scale")!.getBoundingClientRect())) {
    out.push("SPX's dot off the scale");
  }
  return out;
}

describe("on the cards", () => {
  it("every held and watched spread's card has a strip that fits it, pushing nothing sideways", async () => {
    await show();
    for (const ref of PRICED) {
      const fig = within(card(ref)).getByRole("figure", { name: "strike strip" });
      expect(faults(fig, card(ref)), ref).toEqual([]);
      expect(fig.querySelector(".nxs-spx"), ref).toBeTruthy();
    }
    expect(overflowsSideways()).toBe(false);
  });

  for (const width of [390, 320]) {
    it(`keeps every label inside its strip and apart when the reader's text is larger, at ${width}px`, async () => {
      // a larger text size widens every label while the scale stays the card's width: the scale's
      // padding keeps most labels centred on the outermost mark inside the strip, and at 320px the
      // widest, a short strike's, moves in from the edge
      await page.viewport(width, 664);
      document.documentElement.style.fontSize = "24px";
      try {
        await show();
        for (const ref of PRICED) {
          const fig = within(card(ref)).getByRole("figure", { name: "strike strip" });
          expect(faults(fig, card(ref)), ref).toEqual([]);
        }
        expect(overflowsSideways()).toBe(false);
      } finally {
        document.documentElement.style.fontSize = "";
        await page.viewport(390, 664);
      }
    });

    it(`leaves every strike's label centred on its mark at the usual text size, at ${width}px`, async () => {
      await page.viewport(width, 664);
      try {
        await show();
        const off = PRICED.flatMap((ref) => [...card(ref).querySelectorAll(".nxs-l")].map((l) =>
          ({ ref, label: l.textContent, by: middle(l) - l.parentElement!.getBoundingClientRect().left })));
        expect(off.length).toBeGreaterThan(PRICED.length);
        expect(off.filter((l) => Math.abs(l.by) > 0.1)).toEqual([]);
      } finally {
        await page.viewport(390, 664);
      }
    });
  }

  it("moves a strike's label in from either edge by no more than it was past it", () => {
    document.documentElement.style.fontSize = "24px";
    try {
      // the one short strike SPX is far above, and the one it is far below, with no long beyond them
      const ends: [Strip, "left" | "right"][] = [
        [{ shorts: [served("2026-12-18", "PUT", 6900, -0.48, 38, 7400)], longs: [{ option_type: "PUT", strike: 6950 }], spx: 7400, reason: null }, "left"],
        [{ shorts: [served("2026-12-18", "CALL", 7400, 0.48, 38, 6900)], longs: [{ option_type: "CALL", strike: 7350 }], spx: 6900, reason: null }, "right"],
      ];
      for (const [strip, edge] of ends) {
        const fig = drawn(strip, 238);
        const label = fig.querySelector(".nxs-k[data-side=short] .nxs-l")!;
        const [l, f] = [label.getBoundingClientRect(), fig.getBoundingClientRect()];
        expect(Math.abs(edge === "left" ? l.left - f.left : f.right - l.right), edge).toBeLessThan(0.1);
        expect(faults(fig, screen.getByTestId("box")), edge).toEqual([]);
      }
    } finally {
      document.documentElement.style.fontSize = "";
    }
  });

  it("with no derived price, keeps its strikes and Δ, marks its dash, and the book says the reason once, inside the screen", async () => {
    await show(false);
    for (const ref of SPREADS) {
      const fig = within(card(ref)).getByRole("figure", { name: "strike strip" });
      expect(faults(fig, card(ref)), ref).toEqual([]);
      expect(fig.querySelector(".nxs-spx"), ref).toBeNull();
      // the reason is the book's, said once (2026-11-17): the strip's dash carries its mark
      expect(fig.querySelector(".nxs-spx-words")!.textContent, ref).toBe("SPX —*");
    }
    const note = screen.getByText(`* SPX: ${REASON}`);
    expect(note.getBoundingClientRect().right).toBeLessThanOrEqual(document.documentElement.clientWidth);
    expect(overflowsSideways()).toBe(false);
  });

  it("takes no tap from the card: a tap on the strip opens the card's sheet", async () => {
    await show();
    const fig = within(card("h-puts")).getByRole("figure", { name: "strike strip" });
    fig.scrollIntoView({ block: "center" });
    const r = fig.getBoundingClientRect();
    expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.getAttribute("aria-label"))
      .toBe("details of 1218_P6400 held");
  });
});

describe("in the detail sheet", () => {
  it("draws the 4-leg condor's strip inside the sheet", async () => {
    await show();
    window.scrollTo(0, 400);
    await settle();
    await userEvent.click(within(card("h-ic")).getByRole("button", { name: /details of/ }));
    const sheet = await screen.findByRole("dialog");
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    await new Promise((r) => setTimeout(r, 50));
    const fig = within(sheet).getByRole("figure", { name: "strike strip" });
    expect(faults(fig, sheet)).toEqual([]);
    expect(overflowsSideways()).toBe(false);
  });
});

/** The owner's condor of 2026-12-24, and each of its spreads, with SPX wherever a case puts it. */
const EXPIRY = "2027-02-19";
const putSpread = (spx: number): Strip => ({ shorts: [served(EXPIRY, "PUT", 6200, -0.045, 101, spx)],
  longs: [{ option_type: "PUT", strike: 6150 }], spx, reason: null });
const callSpread = (spx: number): Strip => ({ shorts: [served(EXPIRY, "CALL", 7800, 0.139, 101, spx)],
  longs: [{ option_type: "CALL", strike: 7850 }], spx, reason: null });
const condor = (spx: number): Strip => ({ shorts: [...putSpread(spx).shorts, ...callSpread(spx).shorts],
  longs: [...putSpread(spx).longs, ...callSpread(spx).longs], spx, reason: null });

function drawn(strip: Strip, width: number): HTMLElement {
  cleanup();
  render(<div style={{ width: `${width}px` }} data-testid="box"><StrikeStrip strip={strip} /></div>);
  return screen.getByRole("figure", { name: "strike strip" });
}
const middle = (el: Element) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
/** How far each distance's label stands from the middle of its own bar. */
const slides = (fig: HTMLElement) =>
  [...fig.querySelectorAll(".nxs-gap")].map((g) => middle(g.querySelector(".nxs-gap-l")!) - middle(g));

describe("the distances share one row on the strip (2026-12-24)", () => {
  // a card's strip as the page lays it out: 328px on the iPhone, 258px on a 320px screen
  for (const width of [328, 258]) {
    for (const [name, make, levels] of [
      ["the condor", condor, { between: 7378.4, "20 from 7800": 7780, "20 from 6200": 6220, "past 7800": 7820, "past 6200": 6180 }],
      ["a put spread", putSpread, { far: 7378.4, near: 6220, past: 6180 }],
      ["a call spread", callSpread, { far: 7378.4, near: 7780, past: 7820 }],
    ] as const) {
      it(`${name}, at ${width}px: every distance on the strip wherever SPX is, none touching another, the strip one height`, () => {
        const heights = new Set<number>();
        for (const [where, spx] of Object.entries(levels)) {
          const fig = drawn(make(spx), width);
          expect(faults(fig, screen.getByTestId("box")), where).toEqual([]);
          expect(fig.querySelectorAll("[data-unfit]"), where).toHaveLength(0);
          // nothing under the strip but what is a reader's
          for (const words of fig.querySelectorAll(".nxs-words > span")) expect(words.className, where).toContain("sr-only");
          // one row, in the order of the strikes
          const rects = [...fig.querySelectorAll(".nxs-gap-l")].map((l) => l.getBoundingClientRect());
          expect(new Set(rects.map((r) => r.top)).size, where).toBe(1);
          if (rects.length === 2) expect(rects[0]!.right, where).toBeLessThan(rects[1]!.left - 3);
          heights.add(fig.getBoundingClientRect().height);
        }
        expect([...heights]).toHaveLength(1);
      });
    }
  }

  it("moves only the label that does not fit, by no more than clears the long strike's, and never drifts", async () => {
    const fig = drawn(condor(7378.4), 328);
    const [put, call] = slides(fig);
    expect(Math.abs(put!)).toBeLessThan(0.6);
    expect(call!).toBeLessThan(-5);
    const room = () => [...fig.querySelectorAll(".nxs-k[data-side=long] .nxs-l")][1]!.getBoundingClientRect().left
      - [...fig.querySelectorAll(".nxs-gap-l")][1]!.getBoundingClientRect().right;
    expect(room()).toBeGreaterThan(2);
    expect(room()).toBeLessThan(4);
    // narrower and back: measured from where each stands unmoved, so it lands where it was
    screen.getByTestId("box").style.width = "258px";
    await vi.waitFor(() => expect(Math.abs(slides(fig)[0]!)).toBeGreaterThan(1));
    screen.getByTestId("box").style.width = "328px";
    await vi.waitFor(() => expect(Math.abs(slides(fig)[0]!)).toBeLessThan(0.6));
    expect(slides(fig)[1]!).toBeCloseTo(call!, 1);
  });

  it("leaves a real gap beside a long strike's label, not a touch, with SPX past the strike and the strip narrow", () => {
    // 1218_P7150 watched, SPX 249.50 under it, in the inspector of a large iPhone on its side: 238px
    const strip: Strip = { shorts: [served("2026-12-18", "PUT", 7150, -0.62, 38, 6900.5)],
      longs: [{ option_type: "PUT", strike: 7100 }], spx: 6900.5, reason: null };
    for (let width = 225; width <= 265; width++) {
      const fig = drawn(strip, width);
      const words = fig.querySelector<HTMLElement>(".nxs-gap-l")!;
      expect(words.textContent).toContain("\u2212249.50 pts");
      expect(fig.querySelector("[data-unfit]"), `${width}px`).toBeNull();
      const gap = fig.querySelector(".nxs-k[data-side=long] .nxs-l")!.getBoundingClientRect().left - words.getBoundingClientRect().right;
      expect(gap, `${width}px`).toBeGreaterThan(2.9);
    }
  });

  it("leaves a label that fits centred under its own bar", () => {
    for (const strip of [putSpread(7378.4), callSpread(7378.4)]) {
      for (const by of slides(drawn(strip, 328))) expect(Math.abs(by)).toBeLessThan(0.6);
    }
  });

  it("draws a very short bar's distance beside it, and SPX's price clear of the strike it is near", () => {
    const fig = drawn(condor(7780), 258);
    const bar = fig.querySelectorAll(".nxs-gap")[1]!.getBoundingClientRect();
    const label = fig.querySelectorAll(".nxs-gap-l")[1]!.getBoundingClientRect();
    expect(bar.width).toBeLessThan(5);
    expect(label.right).toBeLessThan(bar.left + 5);
    expect(fig.querySelector(".nxs-spx-l")!.textContent).toBe("SPX7780.00");
  });
});

describe("two short strikes close together (review of #423)", () => {
  /** An iron fly — both shorts at 7000 — and 8000P with 8050C while SPX is far below. */
  const FLY: Strip = {
    shorts: [served("2026-12-18", "PUT", 7000, -0.48, 38, 6900.5), served("2026-12-18", "CALL", 7000, 0.47, 38, 6900.5)],
    longs: [{ option_type: "PUT", strike: 6950 }, { option_type: "CALL", strike: 7050 }],
    spx: 6900.5, reason: null,
  };
  const FAR: Strip = {
    shorts: [served("2026-12-18", "PUT", 8000, -0.9, 38, 7416.62), served("2026-12-18", "CALL", 8050, 0.04, 38, 7416.62)],
    longs: [{ option_type: "PUT", strike: 7950 }, { option_type: "CALL", strike: 8100 }],
    spx: 7416.62, reason: null,
  };

  for (const size of ["", "24px"]) {
    for (const [name, strip] of [["an iron fly", FLY], ["8000P and 8050C, SPX far off", FAR]] as const) {
      it(`${name}, at 358px${size ? ` and a ${size} text size` : ""}: no label over another, each short's Δ drawn under the scale`, async () => {
        document.documentElement.style.fontSize = size;
        try {
          render(<div style={{ width: "358px" }} data-testid="box"><StrikeStrip strip={strip} /></div>);
          const fig = screen.getByRole("figure", { name: "strike strip" });
          const box = screen.getByTestId("box");
          // the long strikes keep their labels; none touches another, or leaves the strip
          expect(faults(fig, box)).toEqual([]);
          // each short's Δ readable: drawn in the line under the scale, not hidden, inside the strip
          const words = [...fig.querySelectorAll<HTMLElement>("[data-short-words]")];
          expect(words).toHaveLength(2);
          // and nothing slides: a crowded pair keeps the line (2026-12-24)
          for (const by of slides(fig)) expect(Math.abs(by)).toBeLessThan(0.6);
          for (const [i, k] of strip.shorts.entries()) {
            const line = words[i]!;
            expect(line.className).not.toContain("sr-only");
            expect(line.querySelector(".sr-only"), line.textContent!).toBeNull();
            expect(line.textContent).toContain(`Δ ${k.delta! < 0 ? "\u2212" : ""}${Math.abs(k.delta!).toFixed(3)}`);
            expect(inside(line.getBoundingClientRect(), fig.getBoundingClientRect())).toBe(true);
          }
          expect(overflowsSideways()).toBe(false);
        } finally {
          document.documentElement.style.fontSize = "";
        }
      });
    }
  }

  it("a distance with room is drawn on the scale, between SPX's dot and the strike, and said under it to a reader only", () => {
    // a call spread, 8050/8100, SPX far below
    const calls: Strip = { ...FAR, shorts: [FAR.shorts[1]!], longs: [FAR.longs[1]!] };
    render(<div style={{ width: "358px" }} data-testid="box"><StrikeStrip strip={calls} /></div>);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    const gap = fig.querySelector<HTMLElement>(".nxs-gap")!;
    expect(gap.hasAttribute("data-unfit")).toBe(false);
    expect(getComputedStyle(gap).visibility).toBe("visible");
    expect(gap.textContent).toMatch(/^633\.38 pts[\d.]+σ$/);
    // it runs from SPX's dot to the short strike's tick
    const dot = fig.querySelector(".nxs-spx")!.getBoundingClientRect();
    const tick = fig.querySelector(".nxs-k[data-side=short]")!.getBoundingClientRect();
    const g = gap.getBoundingClientRect();
    expect(Math.abs(g.left - (dot.left + dot.width / 2))).toBeLessThan(1.5);
    expect(Math.abs(g.right - tick.left)).toBeLessThan(1.5);
    expect(faults(fig, screen.getByTestId("box"))).toEqual([]);
    expect(fig.querySelector("[data-short-words]")!.className).toContain("sr-only");
  });

  it("a distance with truly no room — the condor at a 24px text size — is said under the scale instead, and comes back when the strip widens", async () => {
    document.documentElement.style.fontSize = "24px";
    try {
      const fig = drawn(condor(7378.4), 314);
      const [put, call] = [...fig.querySelectorAll<HTMLElement>(".nxs-gap")];
      // as many as fit stay on the scale
      expect(put!.hasAttribute("data-unfit")).toBe(false);
      expect(call!.hasAttribute("data-unfit")).toBe(true);
      // only its label hides: the bar stays drawn (2026-12-23)
      expect(getComputedStyle(call!).visibility).toBe("visible");
      expect(getComputedStyle(call!.querySelector(".nxs-gap-l")!).visibility).toBe("hidden");
      const lines = [...fig.querySelectorAll<HTMLElement>("[data-short-words]")];
      expect(lines.map((l) => l.className.includes("sr-only"))).toEqual([true, false]);
      expect(lines[1]!.textContent).toMatch(/421\.60 pts/);
      expect(faults(fig, screen.getByTestId("box"))).toEqual([]);
      screen.getByTestId("box").style.width = "600px";
      await vi.waitFor(() => expect(call!.hasAttribute("data-unfit")).toBe(false));
      expect(lines[1]!.className).toContain("sr-only");
    } finally {
      document.documentElement.style.fontSize = "";
    }
  });

  it("a short strike with room keeps its Δ on the scale, and the line under it says it to a reader only", () => {
    render(<div style={{ width: "358px" }}><StrikeStrip strip={{ ...FAR, shorts: [FAR.shorts[1]!] }} /></div>);
    const fig = screen.getByRole("figure", { name: "strike strip" });
    expect(fig.querySelector(".nxs-k[data-side=short] .nxs-l")!.textContent).toBe("8050Δ 0.040");
    expect(fig.querySelector("[data-short-words] .sr-only")!.textContent).toBe("Δ 0.040 ·");
  });
});

describe("the SPX label over its dot (2026-12-23)", () => {
  /** SPX between the strikes, well clear of both: the label it wears over its dot is a strike's. */
  const CENTRED: Strip = {
    shorts: [served("2026-12-18", "PUT", 6800, -0.3, 38, 7000), served("2026-12-18", "CALL", 7200, 0.3, 38, 7000)],
    longs: [{ option_type: "PUT", strike: 6750 }, { option_type: "CALL", strike: 7250 }],
    spx: 7000, reason: null,
  };

  for (const size of ["", "24px"]) {
    it(`draws SPX over its dot inside the strip${size ? ` at a ${size} text size` : ""}, and hides the caption's SPX words`, () => {
      document.documentElement.style.fontSize = size;
      try {
        render(<div style={{ width: "358px" }} data-testid="box"><StrikeStrip strip={CENTRED} /></div>);
        const fig = screen.getByRole("figure", { name: "strike strip" });
        const label = fig.querySelector<HTMLElement>(".nxs-spx-l")!;
        expect(label.hasAttribute("data-unfit")).toBe(false);
        expect(label.querySelector("i")!.textContent).toBe("SPX");
        expect(label.querySelector("b")!.textContent).toBe("7000.00");
        expect(label.getBoundingClientRect().width).toBeGreaterThan(0);
        // hidden from view but kept for a reader
        expect(fig.querySelector(".nxs-spx-words")!.className).toContain("sr-only");
        expect(faults(fig, screen.getByTestId("box"))).toEqual([]);
        expect(overflowsSideways()).toBe(false);
      } finally {
        document.documentElement.style.fontSize = "";
      }
    });
  }

  const NEAR: Strip = { shorts: [served("2026-12-18", "PUT", 6900, -0.3, 38, 6900.5)],
    longs: [{ option_type: "PUT", strike: 6850 }], spx: 6900.5, reason: null };
  const EDGE: Strip = { shorts: [served("2026-12-18", "CALL", 8050, 0.4, 38, 8035)],
    longs: [{ option_type: "CALL", strike: 8100 }], spx: 8035, reason: null };

  // until 2026-12-24 the label hid in both, and the caption's SPX was a line more under the strip
  for (const [why, strip, size] of [["touch a strike's label", NEAR, ""], ["leave the strip", EDGE, "24px"]] as const) {
    it(`slides the label where it would ${why}, its dot staying where SPX is`, () => {
      document.documentElement.style.fontSize = size;
      try {
        const fig = drawn(strip, 358);
        const label = fig.querySelector<HTMLElement>(".nxs-spx-l")!;
        expect(label.hasAttribute("data-unfit")).toBe(false);
        expect(Math.abs(middle(label) - middle(fig.querySelector(".nxs-spx")!))).toBeGreaterThan(1);
        expect(fig.querySelector(".nxs-spx-words")!.className).toContain("sr-only");
        expect(faults(fig, screen.getByTestId("box"))).toEqual([]);
      } finally {
        document.documentElement.style.fontSize = "";
      }
    });
  }

  it("hides the label where the strip has no room for it, and the caption says SPX again", () => {
    const fig = drawn(NEAR, 70);
    const label = fig.querySelector<HTMLElement>(".nxs-spx-l")!;
    expect(label.hasAttribute("data-unfit")).toBe(true);
    expect(getComputedStyle(label).visibility).toBe("hidden");
    const words = fig.querySelector<HTMLElement>(".nxs-spx-words")!;
    expect(words.className).not.toContain("sr-only");
    expect(words.textContent).toMatch(/^SPX 6900\.50/);
  });

  it("keeps the icon that says why the price is not current beside the word SPX when the label slides", () => {
    const fig = drawn({ ...condor(7780), reason: "the last close's level" }, 328);
    const word = fig.querySelector(".nxs-spx-l > i")!.getBoundingClientRect();
    const icon = fig.querySelector(".nxs-note-at")!.getBoundingClientRect();
    expect(icon.left).toBeGreaterThan(word.left);
    expect(Math.abs(icon.right - word.right)).toBeLessThan(1.5);
  });
});

describe("a whole strip is drawn bolder (2026-12-23)", () => {
  it("draws 16px strike figures, a 4px axis line and gap bar, and a 16px SPX dot, the desk's compact scale as it was", () => {
    // inside `.nx`, where the two types' colours are defined
    render(<div className="nx" style={{ width: "358px" }}><StrikeStrip strip={stripOfHolding(HOLDINGS[1]!)!} /></div>);
    const whole = screen.getByRole("figure", { name: "strike strip" });
    expect(getComputedStyle(whole.querySelector(".nxs-line")!).height).toBe("4px");
    expect(getComputedStyle(whole.querySelector(".nxs-k[data-side=short] .nxs-l > b")!).fontSize).toBe("16px");
    expect(getComputedStyle(whole.querySelector(".nxs-spx")!).width).toBe("16px");
    const gap = whole.querySelector<HTMLElement>(".nxs-gap")!;
    expect(getComputedStyle(gap).height).toBe("4px");
    expect(getComputedStyle(gap).visibility).toBe("visible");
    // the bar is SPX's ink, not the colour the short strike's mark takes from its type (2026-12-24)
    const bar = getComputedStyle(gap, "::before").backgroundColor;
    expect(bar).toBe(getComputedStyle(whole.querySelector(".nxs-spx")!).backgroundColor);
    expect(bar).not.toBe(getComputedStyle(whole.querySelector(".nxs-k[data-side=short]")!, "::before").backgroundColor);
    cleanup();

    render(<StrikeStrip strip={stripOfHolding(HOLDINGS[1]!)!} compact />);
    const compact = document.querySelector<HTMLElement>(".nxs[data-compact]")!;
    expect(parseFloat(getComputedStyle(compact.querySelector(".nxs-scale")!).height)).toBeCloseTo(14.4, 1);
    expect(getComputedStyle(compact.querySelector(".nxs-line")!).height).toBe("1px");
    expect(getComputedStyle(compact.querySelector(".nxs-spx")!).width).toBe("8px");
  });
});

describe("the icon that says why SPX's price is not current (the owner, 2026-12-24)", () => {
  afterEach(async () => {
    document.documentElement.style.fontSize = "";
    await page.viewport(390, 664);
  });
  const animationsDone = async () => {
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    await new Promise((r) => setTimeout(r, 50));
  };

  for (const [width, size] of [[390, ""], [320, ""], [390, "20px"], [390, "24px"], [320, "24px"]] as const) {
    it(`takes a tap where it is drawn, lies over no strike's label, and its note stays on the screen, at ${width}px${size ? ` and a ${size} text size` : ""}`, async () => {
      await page.viewport(width, 664);
      document.documentElement.style.fontSize = size;
      for (const ref of ["h-puts", "h-calls", "h-ic", "w-dec04"]) {
        cleanup();
        const old = <T extends Entry | Holding>(row: T): T => ({ ...row, spx_reason: STALE_SPX_REASON });
        serve(QUOTES.map(old), HOLDINGS.map(old));
        render(<Next />);
        await settle();
        await userEvent.click(within(card(ref)).getByRole("button", { name: /details of/ }));
        const sheet = await screen.findByRole("dialog");
        await animationsDone();
        const fig = within(sheet).getByRole("figure", { name: "strike strip" });
        const icon = within(fig).getByRole("button", { name: "about SPX's price" });
        icon.scrollIntoView({ block: "center" });
        expect(faults(fig, sheet), ref).toEqual([]);
        // the picture itself, against every word drawn on the strip: a finger's area may lie over
        // them, being drawn nowhere and they being nothing to press
        const drawn = icon.querySelector("svg")!.getBoundingClientRect();
        expect(inside(drawn, fig.getBoundingClientRect()), ref).toBe(true);
        const words = [...fig.querySelectorAll<HTMLElement>(".nxs-l, .nxs-spx-l > b, .nxs-gap-l")]
          .filter((l) => getComputedStyle(l).visibility === "visible");
        expect(words.length, ref).toBeGreaterThan(2);
        expect(words.filter((l) => overlap(l.getBoundingClientRect(), drawn)).map((l) => l.textContent), ref).toEqual([]);
        expect(tooSmall([icon]), ref).toEqual([]);
        // a tap at the middle of what is drawn is the icon's
        const at = icon.getBoundingClientRect(), mark = icon.querySelector("svg")!.getBoundingClientRect();
        expect(icon.contains(document.elementFromPoint(middle(icon.querySelector("svg")!), mark.top + mark.height / 2)), ref).toBe(true);
        await userEvent.click(icon, { position: { x: middle(icon.querySelector("svg")!) - at.left, y: mark.top + mark.height / 2 - at.top } });
        const note = await screen.findByRole("dialog", { name: "about SPX's price" });
        await animationsDone();
        expect(note.textContent).toBe(`This SPX price is not current: ${STALE_SPX_REASON}.`);
        const r = note.getBoundingClientRect();
        expect(r.left, ref).toBeGreaterThanOrEqual(0);
        expect(r.top, ref).toBeGreaterThanOrEqual(0);
        expect(r.right, ref).toBeLessThanOrEqual(document.documentElement.clientWidth + 0.5);
        expect(r.bottom, ref).toBeLessThanOrEqual(innerHeight + 0.5);
        await userEvent.keyboard("{Escape}");
        await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "about SPX's price" })).toBeNull());
        expect(sheet.isConnected, ref).toBe(true);
        expect(overflowsSideways(), ref).toBe(false);
      }
    });
  }
});
