/** The References, as pills since 2026-12-17 (the strip before): what they say, and what they refuse
 *  to say (ADR 0018). A reading's whole words are its pill's hover and its name to a reader. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { servedWhen } from "../session";
import { setDisplayZone } from "../shared/times";
import { Still } from "../snapshot/Still";
import type { Reference } from "../shared/api";
import { ReferencePills } from "../shared/ReferencePills";
import { referenceTitle, referenceWords } from "../shared/readings";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const spx = (over: Partial<Reference> = {}): Reference => ({
  id: "r1", code: "US.SPY", label: "SPX", source: "moomoo",
  name: "SPDR S&P 500 ETF Trust", figure: 7587.3, field: "mid_price",
  change: 0.003982956650611325, error: null,
  // moomoo reports no grade at all, which is the default a fixture should carry: null, not false
  delayed: null, last_known: null, delayed_by_minutes: null,
  // the service's stamp on the read, in DISPLAY_TZ (#371)
  fetched_at: "2026-11-13 21:04:11+08:00",
  ...over,
} as Reference);

describe("what it is called", () => {
  it("names the vendor that answered, which is why an outside source is allowed at all", () => {
    // a figure on this strip is acted on by a person whether or not any code depends on it, so
    // the one thing it must never hide is where it came from (ADR 0019)
    expect(referenceTitle(spx())).toBe("SPX (moomoo)");
  });

  it("names a vendor that is not the Provider, which is the whole point", () => {
    expect(referenceTitle(spx({ label: "SPX", code: "SPX", source: "ibkr" })))
      .toBe("SPX (ibkr)");
  });

  it("falls back to the code where there is no label, still naming the vendor", () => {
    // the code is already the truth about itself; the vendor is the part no code can tell you
    expect(referenceTitle(spx({ label: null, source: "moomoo", code: "US.QQQ" })))
      .toBe("QQQ (moomoo)");
  });

  it("shows no arithmetic, because there is none left", () => {
    // `SPX (via SPY ×10)` until ADR 0019 dropped the scale: a scaled stand-in is a simulation
    // rather than a reading
    expect(referenceTitle(spx())).not.toMatch(/via|×/);
  });
});

describe("how fresh the vendor says it is", () => {
  it("says nothing where the vendor said nothing", () => {
    // moomoo reports no grade. A bare `(moomoo)` therefore means "it never said" — which is why
    // the Service panel records which vendors report freshness (ADR 0019)
    expect(referenceTitle(spx())).toBe("SPX (moomoo)");
  });

  it("says nothing where the vendor said it is live and updating", () => {
    // false is a CLAIM, and the claim is reassuring, so it earns no words on the strip
    expect(referenceTitle(spx({ source: "ibkr", delayed: false, last_known: false })))
      .toBe("SPX (ibkr)");
  });

  it("names the tier where the vendor reports one and no duration", () => {
    // IBKR reports a tier and no minutes, so "delayed" is what it actually said
    expect(referenceTitle(spx({ source: "ibkr", delayed: true, last_known: false })))
      .toBe("SPX (ibkr, delayed)");
  });

  it("states the minutes where the vendor states them", () => {
    // Yahoo reports exchangeDataDelayedBy: 15
    expect(referenceTitle(spx({
      source: "yahoo", code: "^VIX", label: "VIX", delayed: true, delayed_by_minutes: 15,
      last_known: false,
    }))).toBe("VIX (yahoo, 15m late)");
  });

  it("says both where both are true, because grade 4 is both", () => {
    // the combination IBKR draws per contract, and the one that has nowhere to go if the four
    // grades are collapsed into three states
    expect(referenceTitle(spx({ source: "ibkr", delayed: true, last_known: true })))
      .toBe("SPX (ibkr, delayed, last known)");
  });

  it("says last known on its own, for a live-entitled figure out of session", () => {
    expect(referenceTitle(spx({ source: "ibkr", delayed: false, last_known: true })))
      .toBe("SPX (ibkr, last known)");
  });
});

describe("the figure", () => {
  it("is two-placed with no separator, as the strikes and breakevens beside it are written", () => {
    render(<ReferencePills references={[spx()]} />);
    expect(screen.getByText("7587.30")).toBeTruthy();
  });

  it("carries the day's move, signed", () => {
    render(<ReferencePills references={[spx()]} />);
    expect(screen.getByText("+0.40%")).toBeTruthy();
  });

  it("signs a day down the other way", () => {
    render(<ReferencePills references={[spx({ change: -0.0123 })]} />);
    expect(screen.getByText("\u22121.23%")).toBeTruthy();
  });

  it("says nothing about the move where no close arrived", () => {
    render(<ReferencePills references={[spx({ change: null })]} />);
    expect(screen.queryByText(/%/)).toBeNull();
  });
});

describe("where the figure came from", () => {
  it("stays quiet about a mid, which is what every other figure on the page is", () => {
    render(<ReferencePills references={[spx()]} />);
    expect(screen.queryByText("last")).toBeNull();
  });

  it("says so when it is the last trade, because that can be a session old", () => {
    // measured: SPY's last read 755.72 while its own book gave 758.73
    render(<ReferencePills references={[spx({ field: "last_price", figure: 7557.2 })]} />);
    expect(screen.getByRole("button").getAttribute("title")).toBe("SPX (moomoo) 7557.20 +0.40% last");
  });
});

describe("a Reference with no figure", () => {
  it("is a dash, and still a Reference", () => {
    render(<ReferencePills references={[spx({
      figure: null, field: null, change: null, name: null,
      error: "snapshot API failed: US stock indices are not supported",
    })]} />);
    // the row stays: removing it is the owner's decision, and its absence is not an event
    expect(screen.getByRole("button", { name: /^SPX \(moomoo\) — / })).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("is never painted as urgent", () => {
    const { container } = render(<ReferencePills references={[spx({
      figure: null, field: null, change: null, error: "Client connection failed!",
    })]} />);
    // `bad` is the class the top line uses for a fault, and a backdrop must never claim to be one
    expect(container.querySelectorAll(".bad")).toHaveLength(0);
  });

  it("carries the reason where a pointer can reach it", () => {
    const { container } = render(<ReferencePills references={[spx({
      figure: null, error: "snapshot API failed: US stock indices are not supported",
    })]} />);
    expect(container.querySelector(".nx-pill")!.getAttribute("title"))
      .toContain("US stock indices are not supported");
  });
});

describe("nothing kept", () => {
  it("draws nothing at all", () => {
    const { container } = render(<ReferencePills references={[]} />);
    expect(container.firstChild).toBeNull();
  });
});

/** Outside New York's session the strip is read once, not polled, so every reading says when it was
 *  read, from the service's stamp — and a reading that cannot say when is not drawn at all (#371,
 *  ADR 0023 amended 2026-11-13; ADR 0018's frozen figure that looks live). */
describe("outside the session, every reading says when it was read", () => {
  const vix = spx({ id: "r2", code: "^VIX", label: "VIX", source: "yahoo", figure: 16.82, change: null,
    fetched_at: "2026-11-13 21:04:40+08:00" });
  // each reading's whole words, as its pill's hover says them, a line a reading
  const readings = () => [...document.querySelectorAll<HTMLElement>(".nx-pill")].flatMap((p) => p.title.split("\n"));
  // Friday 13 November, 21:30 in the service's +08:00: the stamps are today's, after the last edge
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-13T13:30:00Z") });
    setDisplayZone("Asia/Singapore");
  });
  const timeOf = (served: string | null | undefined) => servedWhen(served);

  it("puts the service's time on each reading, to the minute", () => {
    render(<ReferencePills references={[spx(), vix]} timeOf={timeOf} />);
    expect(readings()).toEqual([
      "SPX (moomoo) 7587.30 +0.40% read at 21:04 SGT",
      "VIX (yahoo) 16.82 read at 21:04 SGT",
    ]);
  });

  it("draws an IB Gateway index's close as last known, with no move and no \"last\" (#492)", () => {
    // overnight IB sends SPX's previous close and nothing else, and the service lets it stand: the
    // row reads as Yahoo's last known one does, never a bare dash. The figure is invented.
    const close = spx({ code: "SPX", source: "ibkr", figure: 7412.63, field: "prev_close_price",
      change: null, delayed: false, last_known: true });
    render(<ReferencePills references={[close]} timeOf={timeOf} />);
    expect(readings()).toEqual(["SPX (ibkr, last known) 7412.63 read at 21:04 SGT"]);
    expect(referenceWords(close, "21:04 SGT")).toBe("SPX (ibkr, last known) 7412.63 read at 21:04 SGT");
  });

  it("says a dash was TRIED at that time: its source was asked and gave nothing (#371's review)", () => {
    render(<ReferencePills references={[spx({ figure: null, change: null, error: "no quote" })]} timeOf={timeOf} />);
    expect(readings()).toEqual(["SPX (moomoo) — tried at 21:04 SGT (no quote)"]);
  });

  it("dates a reading from another day", () => {
    render(<ReferencePills references={[spx({ fetched_at: "2026-11-12 21:04:11+08:00" })]} timeOf={timeOf} />);
    expect(readings()).toEqual(["SPX (moomoo) 7587.30 +0.40% read at Thu 21:04 SGT"]);
  });

  it("never draws a reading without its time", () => {
    for (const stamp of [undefined, null, "", "x"]) {
      render(<ReferencePills references={[spx(), vix, spx({ id: "r3", label: "NDX", fetched_at: stamp as never })]}
                             timeOf={timeOf} />);
      for (const r of readings()) expect(r, "a reading drawn without its time").toMatch(/(read|tried) at \d\d:\d\d SGT$/);
      expect(readings().some((r) => r.startsWith("NDX"))).toBe(false);
      cleanup();
    }
  });

  it("draws nothing when no reading can say when", () => {
    render(<ReferencePills references={[spx({ fetched_at: undefined as never })]} timeOf={timeOf} />);
    expect(document.querySelector(".nx-pills")).toBeNull();
  });

  it("says no time in session, where it is polled", () => {
    render(<ReferencePills references={[spx(), vix]} />);
    expect(readings().every((r) => !r.includes("read at"))).toBe(true);
    expect(readings()).toHaveLength(2);
  });

  it("goes into the saved picture with its time outside the session, and without it in (#394)", () => {
    const still = (session: boolean) => render(
      <Still quotes={[]} monitors={[]} holdings={[]} holdingsError={null}
             holdingsAt={null} session={session} privacy={false}
             needs={[]} health={null} polledAt={null} error={null} hidden={new Set()} takenAt={new Date()}
             references={[spx(), vix, spx({ id: "r3", label: "NDX", fetched_at: undefined as never })]} />);
    // one a line (#400)
    const line = () => [...[...document.querySelectorAll(".nx-still-lines > div")]
      .find((d) => d.querySelector("dt")!.textContent === "References:")!.querySelectorAll("dd > [data-item]")]
      .map((item) => item.textContent!);
    still(false);
    // the strip's own words, each with the time it was read; one with no time is not said at all
    expect(line()).toHaveLength(2);
    for (const r of line()) expect(r, "a reading said without its time").toMatch(/read at 21:04 SGT$/);
    cleanup();
    still(true);
    expect(line()).toHaveLength(3);
    expect(line().every((r) => !r.includes("read at"))).toBe(true);
  });

});
