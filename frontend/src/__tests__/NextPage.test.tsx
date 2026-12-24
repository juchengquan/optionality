/** The page as a whole (ADR 0023, #287): what it asks the service for in session and out
 *  of it, that it draws the same page at every hour, and the settings that change what it draws. Layout is the browser suite's (`NextLayout`); this is
 *  behaviour, which jsdom can answer.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Next } from "../Next";
import { until } from "../testing/until";

const health = {
  db: true, provider: { name: "moomoo", ok: true },
  monitor: { last_sweep_at: "x", alarms: { label: "active", bad: false }, fetched_at: "x" },
  settings: { sweep_seconds: 15, expired_retention_days: 7, manage_by_dte: 21, display_tz: "Asia/Singapore" },
};
const spread = {
  id: "w1", code: "1218_7150P", strike_date: "2026-12-18", option_type: "CMB",
  field: "mid_price", threshold: 6.01, direction: "above", compare: "abs", triggered: false,
  quote: null, legs: [{ sign: -1, option_type: "PUT", strike: 7150 }, { sign: 1, option_type: "PUT", strike: 7100 }],
  combo_value: 2, combo_greeks: {}, dte: 38, scope: null, positions: [], cost_to_close: null,
  entry: null, pnl: null, fill: 33, schedule: null, watched: 2, distance: 4.01, in_combos: [],
  held: false,
};
const shortLeg = {
  ...spread, id: "w2", code: "US.SPXW261218P7150000", option_type: "PUT", field: "option_delta",
  threshold: 0.2, legs: undefined, combo_value: undefined, combo_greeks: undefined,
  quote: { name: "SPXW 261218 7150.00P", option_delta: -0.15 }, watched: -0.15, distance: 0.05,
  in_combos: ["w1"],
};
const quarantined = {
  id: "q1", code: "US.SPXW261211C8300000", strike_date: "2026-12-11", option_type: "CALL",
  strike: 8300, field: "option_delta", threshold: 0.1, direction: "above", compare: "abs",
  legs: null, enabled: false, scope: null, positions: [], disabled_reason: "unknown-contract",
  triggered: false, last_value: null, last_checked_at: null, created_at: null,
};
const holding = {
  id: "p1", name: "1231_7000P", strategy: null, strike_date: "2026-12-31", contracts: 1,
  entry: 3, legs: [{ side: "short", option_type: "PUT", strike: 7000 }, { side: "long", option_type: "PUT", strike: 6950 }],
  created_at: null, opened_at: "2026-11-03", closed_on: null, exit: null, realized_points: null,
  cost_to_close: 1.2, pnl: 180, contract_size: 100, greeks: {}, fetched_at: "x", dte: 51,
  schedule: null, captured: 0.6,
};

const holdingRule = {
  ...spread, id: "r1", code: "1231_7000P", strike_date: "2026-12-31", field: "option_delta",
  threshold: 0.3, positions: [{ id: "p1", name: "1231_7000P" }], scope: "all", held: true,
  watched: 0.22, distance: 0.08,
};

const reference = {
  id: "ref1", code: "US..SPX", label: "S&P 500", source: "moomoo", figure: 7612.25, change: 0.0042,
  field: "mid_price", name: "S&P 500", error: null, last_known: false,
};
/** a Reference its source could not price: a dash, read at a time like any other */
const unread = {
  id: "ref2", code: "VIX", label: null, source: "ibkr", figure: null, change: null, field: null,
  name: null, error: "no ibkr client in this build", last_known: null,
};
/** what the fake service serves, and the stamps it writes on them in DISPLAY_TZ (+08:00) — never
 *  the zone this suite runs in (TZ=UTC), so a time drawn from the device's clock would differ */
let references: object[] = [];
/** what `/monitors/closes` answers: each rule's last close (#402) */
let closes: object[] = [];
let referenceStamp = "";
let holdingStamp = "";
/** the market-closed line, wherever the arrangement draws it */
const closedLine = () => document.querySelector<HTMLElement>(".nx-status-session");

/** the GETs the page made, by path; writes are kept apart in `writes` */
let calls: string[] = [];
let writes: string[] = [];
/** every GET since the test began, with when — `calls` is reset, this is not — and how many of
 *  them the fake service has not yet answered */
let heard: string[] = [];
let unanswered = 0;
/** what the page asked for, in order and when, for a failure to say */
const said = () => `asked since the reset: ${JSON.stringify(calls)}\nall, in ms:\n${heard.join("\n")}`;
/** paths the fake service refuses, with a 502 as a Provider outage gives */
let refusing = new Set<string>();
let quotes: object[] = [spread, shortLeg];
/** holdings `/positions/values` lists beside `holding`: an unreadable one, where a test says (#422) */
let alsoValued: object[] = [];
/** when set, every valuation waits for the test to settle it, in the order asked */
let held: { settle: (ok: boolean, body?: unknown) => void }[] | null = null;

const reply = (ok: boolean, body: unknown) => Promise.resolve(ok
  ? { ok: true, status: 200, json: () => Promise.resolve(body) }
  : { ok: false, status: 502, json: () => Promise.resolve({ detail: "moomoo call failed" }) });

function serve() {
  calls = [];
  writes = [];
  heard = [];
  unanswered = 0;
  refusing = new Set();
  quotes = [spread, shortLeg];
  alsoValued = [];
  held = null;
  references = [reference, unread];
  closes = [];
  referenceStamp = "2026-11-10 06:58:11+08:00";
  holdingStamp = "2026-11-10 07:00:12+08:00";
  window.fetch = ((url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/api/, "");
    if (init?.method && init.method !== "GET") {
      writes.push(`${init.method} ${path}`);
      return reply(true, {});
    }
    calls.push(path);
    heard.push(`${performance.now().toFixed(1)} ${path}`);
    unanswered += 1;
    const answered = <T,>(p: Promise<T>) => p.finally(() => { unanswered -= 1; });
    if (path === "/positions/values" && held) {
      const queue = held;
      return answered(new Promise((resolve) => {
        queue.push({ settle: (ok, body = [{ ...holding, fetched_at: holdingStamp }]) => resolve(reply(ok, body)) });
      }));
    }
    if (refusing.has(path)) return answered(reply(false, null));
    const body = path === "/quotes" ? quotes
      : path === "/monitors" ? [quarantined]
        : path === "/health" ? health
          : path === "/references" ? references.map((r) => ({ fetched_at: referenceStamp, ...r }))
            : path === "/positions/values" ? [{ ...holding, fetched_at: holdingStamp }, ...alsoValued]
              // every holding on record, as stored: the closed trades' fold reads it (#296, #373)
              : path === "/positions" ? [holding]
                // its days, an empty week: the shape the service answers, so the history drawn
                // (#353) is drawn from samples rather than said to be unreadable
                : path === "/positions/p1/samples" ? { levels: null, plan: [], samples: [] }
                  : path === "/monitors/closes" ? closes : null;
    return answered(reply(true, body));
  }) as unknown as typeof fetch;
}

/** A Monday in the session (10:00 EST) or a Sunday, so the clock decides the session. Only the
 *  clock and the poll's interval are faked: the fetches resolve on real microtasks. */
function at(iso: string) {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date(iso) });
}
const SESSION = "2026-11-09T15:00:00Z";
const SUNDAY = "2026-11-08T15:00:00Z";

/** How long a wait on a condition may take under a full suite's load, well past waitFor's 1s. */
const SLOW = 10_000;

/** Until the page has stopped asking: every request answered, and none new for QUIET turns of
 *  the event loop, each drawn through `act` — so a read that an answer sets off (a holding drawn,
 *  then its samples asked for) has been asked by the next turn. What the page reads is whatever it
 *  asks for, not a list kept here: a read added outside the session is waited for without this test knowing
 *  its name. Turns, not milliseconds — every request here is answered on microtasks — so load
 *  cannot make it stop early. */
const QUIET = 3;
async function quiet() {
  let still = 0;
  let seen = -1;
  await until(() => {
    if (unanswered === 0 && heard.length === seen) still += 1;
    else { still = 0; seen = heard.length; }
    expect(still, `still asking (${unanswered} unanswered)\n${said()}`).toBeGreaterThanOrEqual(QUIET);
  });
}

async function open() {
  render(<Next />);
  await waitFor(() => expect(screen.getByText("1218_7150P")).toBeTruthy(), { timeout: SLOW });
}

const COOKIES = ["ui_up", "ui_entry", "ui_privacy", "ui_arrangement", "ui_refresh"];
beforeEach(serve);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const n of COOKIES) document.cookie = `${n}=;path=/;max-age=0`;
});

/** How many times each path was asked, since the last reset of `calls`. */
const count = (path: string) => calls.filter((c) => c === path).length;
const LINE = ["/quotes", "/monitors", "/health"];
const VALUED = ["/positions/values", "/references"];
/** Monday 18:00 New York, after the close */
const EVENING = "2026-11-09T23:00:00Z";

/** `n` polls of the page's interval, each waited out until the page has stopped asking. */
async function polls(n: number) {
  for (let i = 0; i < n; i++) {
    await act(async () => { vi.advanceTimersByTime(15_000); });
    await quiet();
  }
}

/** The session clock read again now, as a phone woken or a window focused reads it. */
async function readClock(iso: string) {
  vi.setSystemTime(new Date(iso));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
}

describe("what it asks for, by New York's session (#371)", () => {
  for (const where of ["desk", "phone"] as const) {
    it(`polls the line, the holdings and the References in session on the ${where}`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      at(SESSION);
      await open();
      await quiet();
      calls = [];
      await polls(3);
      for (const path of [...LINE, ...VALUED]) expect(count(path), `${path}, each poll\n${said()}`).toBe(3);
    });
  }

  for (const [when, now] of [["an evening", EVENING], ["a Sunday", SUNDAY]] as const) {
    it(`outside the session on ${when}: values once on opening, then polls only the line`, async () => {
      document.cookie = "ui_arrangement=desk;path=/";
      at(now);
      await open();
      await quiet();
      for (const path of VALUED) expect(count(path), `${path}, once on opening\n${said()}`).toBe(1);
      calls = [];
      await polls(3);
      for (const path of LINE) expect(count(path), `${path}, each poll\n${said()}`).toBe(3);
      for (const path of VALUED) expect(count(path), `${path}, never by the poll\n${said()}`).toBe(0);
    });
  }

  it("at the open, asks everything at once and polls it from then on", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T14:29:30Z"); // Monday 09:29:30 New York
    await open();
    await quiet();
    await polls(1);
    calls = [];
    await readClock("2026-11-09T14:30:05Z"); // 09:30:05
    await quiet();
    for (const path of VALUED) expect(count(path), `${path}, once at the open\n${said()}`).toBe(1);
    calls = [];
    await polls(2);
    for (const path of [...LINE, ...VALUED]) expect(count(path), `${path}, each poll\n${said()}`).toBe(2);
  });

  it("crosses the night by the clock: from the Curb's end to 09:30 the next day", async () => {
    // the Curb (16:15 to 17:00) is polled as the session is (#416): SPX options trade in it
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T21:59:59Z"); // Monday 16:59:59, the Curb's last second
    await open();
    await quiet();
    calls = [];
    await polls(1); // 17:00:14: the clock is read past the Curb, and nothing trades till 20:15
    calls = [];
    await polls(3);
    for (const path of VALUED) expect(count(path), `${path}, after the Curb\n${said()}`).toBe(0);
    vi.setSystemTime(new Date("2026-11-10T14:29:50Z")); // Tuesday 09:29:50
    await polls(1); // 09:30:05: the clock reads the open
    calls = [];
    await polls(2);
    for (const path of [...LINE, ...VALUED]) expect(count(path), `${path}, from the open\n${said()}`).toBe(2);
  });

  for (const [what, from, to] of [
    ["a whole session", "2026-11-10T01:00:00Z", "2026-11-11T01:00:00Z"], // Monday 20:00 → Tuesday 20:00
    ["a weekend and a session", "2026-11-07T01:00:00Z", "2026-11-10T01:00:00Z"], // Friday 20:00 → Monday 20:00
  ] as const) {
    it(`values the book once on waking from ${what} slept through, out of session at both ends`, async () => {
      // iOS suspends a tab's timers: nothing ticks between the two, and the session reads false at
      // both ends, so only WHICH session it is after can say the valuation is a session old
      document.cookie = "ui_arrangement=desk;path=/";
      at(from);
      await open();
      await quiet();
      calls = [];
      vi.setSystemTime(new Date(to));
      const visible = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      try {
        await act(async () => {
          window.dispatchEvent(new Event("focus"));
          document.dispatchEvent(new Event("visibilitychange"));
        });
      } finally {
        delete (document as unknown as { visibilityState?: unknown }).visibilityState;
        if (visible) Object.defineProperty(Document.prototype, "visibilityState", visible);
      }
      await quiet();
      for (const path of VALUED) expect(count(path), `${path}, once on waking\n${said()}`).toBe(1);
    });
  }

  it("the Curb's end stops polling the holdings and the References", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T21:14:00Z"); // Monday 16:14
    await open();
    await quiet();
    await readClock("2026-11-09T22:01:00Z"); // 17:01: the Curb is over, and nothing trades
    await quiet();
    calls = [];
    await polls(3);
    for (const path of LINE) expect(count(path), `${path}\n${said()}`).toBe(3);
    for (const path of VALUED) expect(count(path), `${path}\n${said()}`).toBe(0);
  });

  for (const [what, now] of [
    ["the Curb", "2026-11-09T21:40:00Z"], // Monday 16:40 New York
    ["GTH", "2026-11-10T01:30:00Z"], // Monday 20:30 New York, Tuesday's overnight session
    ["GTH from Sunday 20:15", "2026-11-16T01:15:00Z"], // Sunday 20:15 starts Monday's trade date
  ] as const) {
    it(`polls the holdings and the References in ${what}, as in session (#416)`, async () => {
      document.cookie = "ui_arrangement=desk;path=/";
      at(now);
      await open();
      await quiet();
      calls = [];
      await polls(2);
      for (const path of [...LINE, ...VALUED]) expect(count(path), `${path}\n${said()}`).toBe(2);
    });
  }
});

describe("the market-closed line and its refresh (#371)", () => {
  for (const where of ["desk", "phone"] as const) {
    it(`says when the service valued the holdings outside the session on the ${where}`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      at(EVENING);
      holdingStamp = "2026-11-10 07:00:12+08:00";
      await open();
      await until(() => expect(closedLine()?.textContent).toContain("market closed — valued at 07:00"));
    });

    it(`is not drawn in session on the ${where}`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      at(SESSION);
      await open();
      await quiet();
      expect(closedLine()).toBeNull();
    });
  }

  it("dates a valuation from before the session's last edge (#371's review)", async () => {
    // Monday 18:00 New York, Tuesday 07:00 in the service's +08:00; valued on Saturday's +08 morning,
    // which is Friday's close in New York: "valued at 05:15" alone would read as this morning's
    document.cookie = "ui_arrangement=desk;path=/";
    at(EVENING);
    holdingStamp = "2026-11-07 05:15:00+08:00";
    await open();
    await until(() => expect(closedLine()?.textContent).toContain("market closed — valued at Sat 05:15"));
  });

  it("says no time when the valuation failed", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(EVENING);
    refusing.add("/positions/values");
    await open();
    await until(() => expect(screen.getByText(/could not be valued/)).toBeTruthy());
    expect(closedLine()?.textContent).toMatch(/^market closed/);
    expect(closedLine()?.textContent).not.toMatch(/valued at/);
  });

  it("says no time when nothing is held, rather than the device's clock in the service's place", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(EVENING);
    held = [];
    await open();
    await until(() => expect(held!.length).toBe(1));
    await act(async () => { held![0]!.settle(true, []); });
    // valued, and nothing held: the book says nothing of it while it has watches (2026-11-17)
    await until(() => expect(screen.queryByText("valuing…")).toBeNull());
    expect(screen.queryByText(/^nothing held/)).toBeNull();
    expect(closedLine()?.firstElementChild?.textContent).toBe("market closed");
  });

  // ONE refresh button since #410: the header's. The line says when, and has nothing to press
  for (const where of ["desk", "phone"] as const) {
    it(`has no button of its own on the ${where} (#410)`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      at(SUNDAY);
      await open();
      await quiet();
      expect(closedLine()).toBeTruthy();
      expect(within(closedLine()!).queryByRole("button")).toBeNull();
      expect(screen.getAllByRole("button", { name: /refresh/ }).map((b) => b.getAttribute("aria-label")))
        .toEqual(["refresh now"]);
    });

    it(`is valued once more by the header's refresh on the ${where}: holdings, References, closes and the line, and no poll of it`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      at(SUNDAY);
      await open();
      await quiet();
      calls = [];
      fireEvent.click(screen.getByRole("button", { name: "refresh now" }));
      await quiet();
      // everything the line's own button asked for, which was this same press (#371), and the closes
      for (const path of [...VALUED, ...LINE, "/monitors/closes"]) {
        expect(count(path), `${path}, once by the press\n${said()}`).toBeGreaterThanOrEqual(1);
      }
      for (const path of VALUED) expect(count(path), `${path}, once by the press\n${said()}`).toBe(1);
      calls = [];
      await polls(3);
      for (const path of VALUED) expect(count(path), `${path}, never after\n${said()}`).toBe(0);
    });
  }

  it("is disabled while its valuation is out", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(SUNDAY);
    await open();
    await quiet();
    held = [];
    const button = screen.getByRole("button", { name: "refresh now" });
    fireEvent.click(button);
    await until(() => expect(held!.length).toBe(1));
    expect(button.hasAttribute("disabled")).toBe(true);
    await act(async () => { held![0]!.settle(true); });
    await until(() => expect(button.hasAttribute("disabled")).toBe(false));
  });
});

describe("the References outside the session (#371)", () => {
  for (const where of ["desk", "phone"] as const) {
    it(`is drawn on the ${where} with the service's time on every reading`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      at(EVENING);
      await open();
      await until(() => expect(document.querySelectorAll(".nx-pills .nx-pill-reading")).toHaveLength(2));
      // each reading's whole words, its pill's hover and its name to a reader (2026-12-17)
      for (const r of [...document.querySelectorAll<HTMLElement>(".nx-pill")].flatMap((p) => p.title.split("\n"))) {
        expect(r, "every reading says when").toMatch(/(read|tried) at 06:58 SGT( \(.*\))?$/);
      }
    });
  }

  it("dates a reading from another day (#371's review)", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(EVENING);
    referenceStamp = "2026-11-03 21:04:11+08:00";
    await open();
    await until(() => expect(document.querySelectorAll(".nx-pills .nx-pill-reading")).toHaveLength(2));
    expect(document.querySelector(".nx-pills")!.textContent).toContain("read at Tue 20261103 21:04");
  });

  it("never draws a reading without its time", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(EVENING);
    references = [reference, { ...unread, fetched_at: undefined }];
    await open();
    await until(() => expect(document.querySelectorAll(".nx-pills .nx-pill-reading")).toHaveLength(1));
    expect(document.querySelector(".nx-pills")!.textContent).toContain("read at 06:58");
    expect(document.querySelector(".nx-pills")!.textContent).not.toContain("VIX");
  });

  it("is drawn in session as it was, with no time", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(SESSION);
    await open();
    await until(() => expect(document.querySelectorAll(".nx-pills .nx-pill-reading")).toHaveLength(2));
    expect(document.querySelector(".nx-pills")!.textContent).not.toContain("read at");
  });

  it("is read again by the refresh, with its new time", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(EVENING);
    await open();
    await until(() => expect(document.querySelector(".nx-pills")!.textContent).toContain("read at 06:58"));
    referenceStamp = "2026-11-10 07:09:30+08:00";
    fireEvent.click(screen.getByRole("button", { name: "refresh now" }));
    await until(() => expect(document.querySelector(".nx-pills")!.textContent).toContain("read at 07:09"));
  });
});

describe("a holding's history in session (#353)", () => {
  for (const where of ["desk", "phone"] as const) {
    it(`is read once when opened on the ${where}, and never by the poll`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      at(SESSION);
      await open();
      await quiet();
      fireEvent.click(await screen.findByRole("button",
        { name: where === "desk" ? "1231_7000P held" : "details of 1231_7000P held" }));
      await quiet();
      expect(calls.filter((c) => c.endsWith("/samples")), `shut, nothing\n${said()}`).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "History" }));
      await quiet();
      expect(calls.filter((c) => c === "/positions/p1/samples"), `opened, once\n${said()}`).toHaveLength(1);
      // three polls with it open, each its own new valuation of the holding
      calls = [];
      for (let i = 0; i < 3; i++) {
        await act(async () => { vi.advanceTimersByTime(15_000); });
        await quiet();
      }
      expect(new Set(calls), said()).toEqual(
        new Set(["/quotes", "/monitors", "/health", "/references", "/positions/values"]));
    });
  }
});

describe("the desk inspector's history, by the session (#372)", () => {
  const samplesAsked = () => calls.filter((c) => c === "/positions/p1/samples").length;
  const history = () => screen.getByRole("button", { name: "History" });
  const inspect = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "1231_7000P held" }));
    await quiet();
  };
  const shut = async () => {
    fireEvent.click(screen.getByRole("button", { name: "close the inspector" }));
    await quiet();
  };

  it("starts shut in session, and asks for nothing until it is opened", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(SESSION);
    await open();
    await quiet();
    await inspect();
    expect(history().getAttribute("aria-expanded")).toBe("false");
    await polls(2);
    expect(samplesAsked(), `shut, nothing\n${said()}`).toBe(0);
  });

  for (const [when, now] of [["an evening", EVENING], ["a Sunday", SUNDAY]] as const) {
    it(`starts open outside the session, on ${when}, and reads the samples once`, async () => {
      document.cookie = "ui_arrangement=desk;path=/";
      at(now);
      await open();
      await quiet();
      await inspect();
      expect(history().getAttribute("aria-expanded")).toBe("true");
      expect(samplesAsked(), `open, once\n${said()}`).toBe(1);
      // the charts load once: polls, and shutting and opening the section, ask nothing more
      await polls(3);
      fireEvent.click(history());
      fireEvent.click(history());
      await quiet();
      expect(samplesAsked(), `still once\n${said()}`).toBe(1);
    });
  }

  it("crossing 16:15 with the inspector open does not unfold its shut section", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T21:14:00Z"); // Monday 16:14 New York
    await open();
    await quiet();
    await inspect();
    expect(history().getAttribute("aria-expanded")).toBe("false");
    await readClock("2026-11-09T22:01:00Z"); // 17:01: the session and the Curb are over
    await quiet();
    expect(closedLine(), "the page has not seen the close").toBeTruthy();
    expect(history().getAttribute("aria-expanded"), "the close unfolded it under the reader").toBe("false");
    expect(samplesAsked()).toBe(0);
    // the next holding opened takes the new default: here the same one, opened afresh
    await shut();
    await inspect();
    expect(history().getAttribute("aria-expanded")).toBe("true");
    expect(samplesAsked()).toBe(1);
  });

  it("crossing 09:30 with the history open outside the session does not fold it", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T14:29:00Z"); // Monday 09:29 New York
    await open();
    await quiet();
    await inspect();
    expect(history().getAttribute("aria-expanded")).toBe("true");
    await readClock("2026-11-09T14:31:00Z"); // 09:31: the session is open
    await quiet();
    expect(closedLine(), "the page has not seen the open").toBeNull();
    expect(history().getAttribute("aria-expanded"), "the open folded it under the reader").toBe("true");
    await shut();
    await inspect();
    expect(history().getAttribute("aria-expanded")).toBe("false");
    // read once, for the opening outside the session, and not again
    expect(samplesAsked(), said()).toBe(1);
  });
});

describe("a holding's history in the phone's sheet, by the session (#374)", () => {
  const samples = () => calls.filter((c) => c === "/positions/p1/samples").length;
  const toggle = () => within(screen.getByRole("dialog")).getByRole("button", { name: "History" });
  async function openSheet() {
    fireEvent.click(await screen.findByRole("button", { name: "details of 1231_7000P held" }));
    await screen.findByRole("dialog");
    await quiet();
  }

  for (const [when, now] of [["an evening", EVENING], ["a Sunday", SUNDAY]] as const) {
    it(`opens with it open outside the session, on ${when}, read once and never by the poll`, async () => {
      document.cookie = "ui_arrangement=phone;path=/";
      at(now);
      await open();
      await quiet();
      calls = [];
      await openSheet();
      expect(toggle().getAttribute("aria-expanded")).toBe("true");
      expect(samples(), `open, once\n${said()}`).toBe(1);
      await polls(3);
      expect(samples(), `never by the poll\n${said()}`).toBe(1);
    });
  }

  it("opens with it shut in session, reading nothing", async () => {
    document.cookie = "ui_arrangement=phone;path=/";
    at(SESSION);
    await open();
    await quiet();
    calls = [];
    await openSheet();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    await polls(3);
    expect(samples(), `shut, nothing\n${said()}`).toBe(0);
  });

  it("neither folds nor unfolds an open sheet's history when the session changes; the next sheet takes it", async () => {
    document.cookie = "ui_arrangement=phone;path=/";
    at("2026-11-09T21:14:00Z"); // Monday 16:14 New York
    await open();
    await quiet();
    calls = [];
    await openSheet();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    await readClock("2026-11-09T22:01:00Z"); // past the Curb, with the sheet open
    await quiet();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(samples(), `still shut, nothing\n${said()}`).toBe(0);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "close sheet" }));
    await until(() => expect(screen.queryByRole("dialog")).toBeNull());
    await openSheet();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(samples(), `the next sheet, open, once\n${said()}`).toBe(1);
  });
});

describe("asking again", () => {
  it("values the holdings and reads the References afresh when Settings opens outside the session", async () => {
    at(SUNDAY);
    await open();
    await quiet();
    calls = [];
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    reveal(screen.getByRole("dialog", { name: "Settings" }), "Needs you");
    await quiet();
    expect(calls, said()).toContain("/positions/values");
    // nothing polls either outside the session, and Settings is where References are kept or dropped
    expect(calls, said()).toContain("/references");
    expect(screen.getByText(/holdings valued at/)).toBeTruthy();
  });

  it("values them afresh when the desk's Settings panel opens outside the session", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(SUNDAY);
    await open();
    await quiet();
    calls = [];
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    await quiet();
    for (const path of VALUED) expect(count(path), `${path}\n${said()}`).toBe(1);
  });
});

describe("what is read again, and when", () => {
  it("reads the References again after one is kept from Settings, outside the session too", async () => {
    at(SUNDAY);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", { name: "Service" }));
    await quiet();
    expect(calls, said()).toContain("/references");
    calls = [];
    fireEvent.change(screen.getByLabelText("code"), { target: { value: "US.QQQ" } });
    fireEvent.click(screen.getByRole("button", { name: "add reference" }));
    await until(() => expect(writes).toContain("POST /references"));
    await quiet();
    expect(calls, said()).toContain("/references");
  });

  it("does not ask again on opening Settings in session, which polls both already", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(SESSION);
    await open();
    await quiet();
    calls = [];
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    await quiet();
    for (const path of VALUED) expect(count(path), `${path}\n${said()}`).toBe(0);
  });

  it("keeps the newer valuation when an older one lands after the close", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T21:14:00Z"); // Monday 16:14 New York
    await open();
    await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy());
    held = [];
    await act(async () => { vi.advanceTimersByTime(15_000); }); // the session's poll asks: #0
    await until(() => expect(held!.length).toBe(1));
    await readClock("2026-11-09T21:16:00Z"); // the close: asked once more, #1
    await until(() => expect(held!.length).toBe(2));
    await act(async () => { held![1]!.settle(true); });
    await act(async () => { held![0]!.settle(false); }); // the older one fails, late
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-ref="p1"]')).toBeTruthy();
    expect(screen.queryByText(/could not be valued/)).toBeNull();
  });

  it("keeps the newer figures when an older valuation succeeds late", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T21:14:00Z");
    await open();
    await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy());
    held = [];
    await act(async () => { vi.advanceTimersByTime(15_000); });
    await until(() => expect(held!.length).toBe(1));
    await readClock("2026-11-09T21:16:00Z");
    await until(() => expect(held!.length).toBe(2));
    await act(async () => { held![1]!.settle(true, [{ ...holding, pnl: 180 }]); });
    await act(async () => { held![0]!.settle(true, [{ ...holding, pnl: 999 }]); });
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-ref="p1"] [data-money]')!.textContent).toBe("+$180");
  });

  it("still lands a valuation when every one takes longer than the poll", async () => {
    // a half-up Provider answers in 10-18 s, past a 15 s poll: dropping every answer that had a
    // newer ask behind it left the old figures drawn for ever. The poll no longer stacks a newer
    // ask behind one still out (`skipWhileOut`): the ticks meanwhile ask nothing, and the answer lands
    at(SESSION);
    await open();
    await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy());
    held = [];
    for (let i = 0; i < 3; i++) await act(async () => { vi.advanceTimersByTime(15_000); });
    await until(() => expect(held!.length).toBe(1));
    await act(async () => { held![0]!.settle(false); });
    await waitFor(() => expect(screen.getByText(/could not be valued/)).toBeTruthy());
    expect(document.querySelector('[data-ref="p1"]')).toBeNull();
    // the next tick asks again, and its answer lands
    await act(async () => { vi.advanceTimersByTime(15_000); });
    await until(() => expect(held!.length).toBe(2));
    await act(async () => { held![1]!.settle(true); });
    await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy());
  });

  it("lands a poll's valuation that answers before a refresh asked after it, then the refresh's", async () => {
    // the poll asks, the owner presses refresh while it is out, and the POLL's answers first: it
    // is the newest to have landed, so it is drawn — "only the latest ASK lands" would drop it and
    // draw nothing new until the refresh answered, which with a slow Provider is never
    document.cookie = "ui_arrangement=desk;path=/";
    at(SESSION);
    await open();
    await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy());
    held = [];
    await act(async () => { vi.advanceTimersByTime(15_000); }); // the poll's: #0
    await until(() => expect(held!.length).toBe(1));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "refresh now" })); });
    await until(() => expect(held!.length).toBe(2)); // the refresh's: #1
    const money = () => document.querySelector('[data-ref="p1"] [data-money]')!.textContent;
    await act(async () => { held![0]!.settle(true, [{ ...holding, pnl: 150 }]); });
    await waitFor(() => expect(money()).toBe("+$150"));
    await act(async () => { held![1]!.settle(true, [{ ...holding, pnl: 210 }]); });
    await waitFor(() => expect(money()).toBe("+$210"));
  });

  it("forgets when the holdings were valued once a valuation fails", async () => {
    at(SUNDAY);
    await open();
    refusing.add("/positions/values");
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    reveal(screen.getByRole("dialog", { name: "Settings" }), "Needs you");
    await waitFor(() => expect(screen.getByText(/not valued/)).toBeTruthy());
    expect(screen.queryByText(/holdings valued at/)).toBeNull();
  });
});

describe("when part of the service fails", () => {
  it("still says the Provider is down and what is quarantined when /quotes fails", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(SESSION);
    window.fetch = ((url: string) => {
      const path = String(url).replace(/^.*\/api/, "");
      const body = path === "/health" ? { ...health, provider: { name: "moomoo", ok: false } }
        : path === "/monitors" ? [quarantined] : [];
      return path === "/quotes"
        ? Promise.resolve({ ok: false, status: 502, json: () => Promise.resolve({ detail: "moomoo call failed" }) })
        : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    }) as unknown as typeof fetch;
    render(<Next />);
    const line = await screen.findByRole("status", { name: "needs you" });
    expect(line.textContent).toContain("moomoo down");
    // the desk's line leaves a quarantined rule to its own list, which is drawn whatever failed
    expect(document.querySelector(`.nxd-row[data-ref="${quarantined.id}"]`)!.getAttribute("data-state")).toBe("fault");
    // in plain words, the raw status kept for a pointer (part N)
    expect(screen.getByRole("alert").textContent).toContain("the service failed (502); tried again at the next poll");
    expect(screen.getByRole("alert").querySelector("[data-raw] code")!.textContent).toBe("/quotes → 502");
  });

  it("keeps a watched row's last close, read apart from /quotes, through a Provider outage (#402)", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(SESSION);
    await open();
    await quiet();
    const row = () => document.querySelector<HTMLElement>('[data-ref="w1"]')!;
    expect(row().textContent).not.toContain("(Fri 16:14)");
    // Friday's close, stored; then /quotes fails: the closes are read, and the row says the close
    closes = [{ id: "w1", last_close: { price: -3.85, observed_on: "2026-11-06",
      observed_at: "2026-11-07 05:14:00+08:00", timing: "close" } }];
    refusing.add("/quotes");
    calls = [];
    await act(async () => { vi.advanceTimersByTime(15_000); });
    await quiet();
    expect(calls, said()).toContain("/monitors/closes");
    await waitFor(() => expect(row().textContent).toContain("−3.85 (Fri 16:14 ET)"));
    // in plain words, the raw status kept for a pointer (part N)
    expect(screen.getByRole("alert").textContent).toContain("the service failed (502); tried again at the next poll");
    expect(screen.getByRole("alert").querySelector("[data-raw] code")!.textContent).toBe("/quotes → 502");
  });

  it("does not read the closes on a poll in the session while /quotes answers", async () => {
    at(SESSION);
    await open();
    await quiet();
    calls = [];
    await polls(2);
    expect(count("/monitors/closes"), said()).toBe(0);
  });

  it("keeps a holding's rules on the page when its valuation fails", async () => {
    at(SESSION);
    quotes = [spread, holdingRule];
    refusing.add("/positions/values");
    render(<Next />);
    await waitFor(() => expect(screen.getByText(/could not be valued/)).toBeTruthy());
    expect(document.querySelector('[data-testid="unplaced"] [data-ref="r1"]')).toBeTruthy();
  });

  it("drops the money of a valuation that has since failed, rather than showing it as current", async () => {
    at(SESSION);
    await open();
    await waitFor(() => expect(document.querySelector('[data-ref="p1"] [data-money]')).toBeTruthy());
    refusing.add("/positions/values");
    await act(async () => { vi.advanceTimersByTime(15_000); });
    await waitFor(() => expect(screen.getByText(/could not be valued/)).toBeTruthy());
    expect(document.querySelector('[data-ref="p1"]')).toBeNull();
    expect(document.body.textContent).not.toContain("$180");
  });
});

/** One page at every hour, with no switch (#375; ADR 0023 amended 2026-11-13: one page, by the
 *  session). What is drawn is the same at 10:00 and at 21:00 New York; only the market-closed line
 *  says which side of the session it is, and only what is fetched differs (above). */
describe("one page at every hour (#375)", () => {
  const MORNING = SESSION; // Monday 10:00 New York
  const NIGHT = "2026-11-10T02:00:00Z"; // Monday 21:00 New York
  const labelOf = (el: Element) => el.getAttribute("aria-label") ?? el.textContent ?? "";
  /** what the page draws, as far as the hour could change it: never a figure */
  function drawn(where: "desk" | "phone") {
    const book = document.querySelector(".nx-book")!;
    const fold = screen.getByRole("region", { name: "closed trades" });
    return {
      // the header's controls and title; the desk's status line under the title is the session line's
      // place since 2026-12-17, and differs by the hour as that line does
      header: [...document.querySelectorAll(".nx-head > :not(.nx-head-title), .nx-head-title > h1")]
        .map((el) => `${el.tagName}:${labelOf(el)}`),
      columns: where === "desk"
        ? [...document.querySelectorAll(".nxd-head [data-col]")].map((h) => h.getAttribute("data-col")) : null,
      // no bar of views, on either arrangement (#410)
      tabs: screen.queryAllByRole("navigation").length,
      rows: [...book.querySelectorAll<HTMLElement>("[data-ref]")].map((el) => el.dataset.ref),
      // the fold: in the book, after every row of it, shut
      foldLast: book.contains(fold) && [...book.querySelectorAll("[data-ref]")].every((el) =>
        fold.contains(el) || !(fold.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)),
      foldOpen: within(fold).getByRole("button", { name: "Closed trades" }).getAttribute("aria-expanded"),
      attributes: [...document.querySelector(".nx")!.attributes].map((a) => a.name).sort(),
    };
  }

  for (const where of ["desk", "phone"] as const) {
    it(`draws the same ${where} at 10:00, 18:00 and 21:00 New York: only the session line differs`, async () => {
      const seen: Record<string, ReturnType<typeof drawn>> = {};
      for (const [name, now] of [["10:00", MORNING], ["18:00", EVENING], ["21:00", NIGHT]] as const) {
        document.cookie = `ui_arrangement=${where};path=/`;
        at(now);
        await open();
        await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy(), { timeout: SLOW });
        await quiet();
        seen[name] = drawn(where);
        // the session line, and nothing else, says which side of the session it is
        if (name === "10:00") expect(closedLine(), "in session, no market-closed line").toBeNull();
        else if (name === "18:00") expect(closedLine()?.textContent).toContain("market closed");
        // 21:00 is GTH (#416): SPX options trade, and the line says so rather than "market closed"
        else expect(closedLine()?.textContent).toContain("overnight session — live quotes, thin");
        // no switch, at either hour: no mode group, no Live or Review, no "by the clock"
        expect(screen.queryByRole("group", { name: "mode" })).toBeNull();
        expect(screen.queryByRole("button", { name: /^(live|review)$/i })).toBeNull();
        expect(screen.queryByText(/by the clock|your choice/)).toBeNull();
        expect(document.querySelector("[data-mode]")).toBeNull();
        cleanup();
        vi.useRealTimers();
      }
      expect(seen["10:00"]!.rows.length).toBeGreaterThan(1);
      expect(seen["10:00"]!.foldLast).toBe(true);
      expect(seen["10:00"]!.foldOpen).toBe("false");
      if (where === "desk") expect(seen["10:00"]!.columns!.length).toBeGreaterThan(1);
      expect(seen["10:00"]!.tabs).toBe(0);
      expect(seen["10:00"]!.header.slice(-2)).toEqual(["BUTTON:add", "BUTTON:settings"]);
      expect(seen["18:00"]).toEqual(seen["10:00"]);
      expect(seen["21:00"]).toEqual(seen["10:00"]);
    });
  }

  it("reads the clock again when the page comes back into view, without waiting for its timer", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T14:29:00Z"); // 09:29 New York
    await open();
    await until(() => expect(closedLine()).toBeTruthy());
    vi.setSystemTime(new Date("2026-11-09T14:31:00Z")); // a phone woken at 09:31
    const visible = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    try {
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    } finally {
      delete (document as unknown as { visibilityState?: unknown }).visibilityState;
      if (visible) Object.defineProperty(Document.prototype, "visibilityState", visible);
    }
    expect(closedLine()).toBeNull();
  });

  it("reads the clock again when the window takes focus", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at("2026-11-09T14:29:00Z");
    await open();
    await until(() => expect(closedLine()).toBeTruthy());
    vi.setSystemTime(new Date("2026-11-09T14:31:00Z"));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(closedLine()).toBeNull();
  });

  it("puts Add and Settings in the phone's header at every hour, with no tab bar (#410)", async () => {
    for (const now of [SESSION, SUNDAY]) {
      at(now);
      await open();
      expect(document.querySelector(".nx")!.getAttribute("data-arrangement")).toBe("phone");
      expect(screen.queryByRole("navigation")).toBeNull();
      const head = document.querySelector<HTMLElement>(".nx-head")!;
      expect(within(head).getAllByRole("button").map((b) => b.getAttribute("aria-label")))
        .toEqual(["save as image", "copy as text", "refresh now", "add", "settings"]);
      // Settings is a sheet OVER the book, which stays drawn under it
      fireEvent.click(within(head).getByRole("button", { name: "settings" }));
      const sheet = await screen.findByRole("dialog", { name: "Settings" });
      expect(sheet.getAttribute("data-side")).toBe("bottom");
      fireEvent.click(within(sheet).getByRole("button", { name: "Look" }));
      expect(within(sheet).getByLabelText("up / down colours")).toBeTruthy();
      expect(screen.getByRole("region", { name: "Book", hidden: true })).toBeTruthy();
      fireEvent.click(within(sheet).getByRole("button", { name: "close sheet" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
      // and Add the sheet it was from the tab bar
      fireEvent.click(within(head).getByRole("button", { name: "add" }));
      expect((await screen.findByRole("dialog", { name: "Add a spread or contract" })).getAttribute("data-side"))
        .toBe("bottom");
      cleanup();
      vi.useRealTimers();
    }
  });
});

describe("the needs-you line", () => {
  for (const [when, now] of [["in session", SESSION], ["outside the session", SUNDAY]] as const) {
    it(`leaves a quarantined rule on the desk to its highlighted row ${when} (the owner, 2026-12-24)`, async () => {
      document.cookie = "ui_arrangement=desk;path=/";
      at(now);
      await open();
      expect(screen.queryByRole("status", { name: "needs you" })).toBeNull();
      const row = document.querySelector<HTMLElement>(`.nxd-row[data-ref="${quarantined.id}"]`)!;
      expect(row.getAttribute("data-state")).toBe("fault");
      expect(row.textContent).toContain("20261211 C8300");
    });

    it(`names a quarantined rule as a fault on the phone ${when}`, async () => {
      document.cookie = "ui_arrangement=phone;path=/";
      at(now);
      await open();
      const line = screen.getByRole("status", { name: "needs you" });
      expect(line.textContent).toContain("20261211 C8300 Δ quarantined — the provider does not know its contract");
      expect(line.getAttribute("data-tone")).toBe("bad");
    });
  }

  it("is not drawn when nothing needs you", async () => {
    at(SESSION);
    window.fetch = ((url: string) => Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve(String(url).endsWith("/health") ? health
        : String(url).endsWith("/quotes") ? [spread] : []),
    })) as unknown as typeof fetch;
    await open();
    expect(screen.queryByRole("status", { name: "needs you" })).toBeNull();
  });
});

describe("a combo drawn in the Watchlist because it names a contract its holding does not hold (#346)", () => {
  /** −P7000 +P6950 −P6900: the whole of the holding `1231_7000P` and an unheld P6900, so the
   *  service links it with scope `all` and serves it the holding's Levels */
  const moved = {
    ...holdingRule, id: "r2", code: "1231_7000W", field: "mid_price",
    legs: [{ sign: -1, option_type: "PUT", strike: 7000 }, { sign: 1, option_type: "PUT", strike: 6950 },
           { sign: -1, option_type: "PUT", strike: 6900 }],
    schedule: { reached: null, manage_by_due: true, position_id: "p1" },
  };

  for (const [when, now] of [["in session", SESSION], ["outside the session", SUNDAY]] as const) {
    it(`does not say its holding's manage-by under its own name ${when}`, async () => {
      document.cookie = "ui_arrangement=phone;path=/";
      at(now);
      serve();
      quotes = [spread, shortLeg, moved];
      await open();
      // the holdings have arrived — its row is held — and the combo is drawn apart from it (its
      // overlap is said in its inspector, no longer under its row: 2026-11-17)
      await screen.findByRole("button", { name: "details of 1231_7000P held" }, { timeout: SLOW });
      const line = screen.getByRole("status", { name: "needs you" });
      expect(line.textContent).toContain("quarantined");
      expect(line.textContent).not.toContain("1231_7000W at its manage-by");
    });
  }
});

describe("the book", () => {
  it("draws a short leg's delta rule as a row of its own, not under its spread (2026-11-17)", async () => {
    at(SESSION);
    await open();
    const row = document.querySelector('[data-ref="w1"]')!;
    expect(row.textContent).toContain("price ≥ 6.01 — now 2.00, 4.01 away");
    expect(document.querySelector('[data-ref="w2"]')!.textContent)
      .toContain("|Δ| ≥ 0.20 — now −0.150, 0.050 away");
    // a contract row of its own, in Contracts: not inside the spread's list item
    expect(row.closest("li")!.contains(document.querySelector('[data-ref="w2"]'))).toBe(false);
    expect(document.querySelector('[data-ref="w2"]')!.closest('[data-section="contracts"]')).toBeTruthy();
  });

  it("hides the money and keeps the share captured when privacy is on", async () => {
    document.cookie = "ui_privacy=on;path=/";
    at(SESSION);
    await open();
    await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy());
    const money = [...document.querySelectorAll("[data-money]")];
    expect(money.length).toBeGreaterThan(0);
    for (const m of money) expect(m.textContent).not.toMatch(/\d/);
    const card = document.querySelector<HTMLElement>('[data-ref="p1"]')!;
    expect(card.querySelector(".nxp-hero-sub")!.textContent).toBe("· 60%");
  });

  it("shows the money otherwise", async () => {
    at(SESSION);
    await open();
    await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy());
    expect(document.querySelector('[data-ref="p1"] [data-money]')!.textContent).toBe("+$180");
  });

  it("hides and shows the money from the desk header's eye, the setting Settings shows", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    at(SESSION);
    await open();
    await waitFor(() => expect(document.querySelector('[data-ref="p1"]')).toBeTruthy());
    const money = () => document.querySelector('[data-ref="p1"] [data-money]')!.textContent;
    expect(money()).toBe("+$180");
    // a toggle: one name, its state in aria-pressed (pressed is hidden), as the account page's
    const eye = within(document.querySelector<HTMLElement>(".nx-head")!).getByRole("button", { name: "hide the money" });
    expect(eye.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(eye);
    expect(eye.getAttribute("aria-pressed")).toBe("true");
    for (const m of document.querySelectorAll("[data-money]")) expect(m.textContent).not.toMatch(/\d/);
    expect(document.cookie).toMatch(/(^|; )ui_privacy=on(;|$)/);
    // the one setting: Settings says it, and turning it back there unpresses the eye
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    reveal(screen.getByRole("dialog", { name: "Settings" }), "Look");
    const amounts = screen.getByLabelText<HTMLSelectElement>("dollar amounts");
    expect(amounts.value).toBe("hidden");
    fireEvent.change(amounts, { target: { value: "shown" } });
    expect(eye.getAttribute("aria-pressed")).toBe("false");
    expect(money()).toBe("+$180");
    expect(document.cookie).toMatch(/(^|; )ui_privacy=off(;|$)/);
  });
});

/** Reaches a group's controls: the desk lists the groups as tabs beside every mounted pane, the
 *  phone lists them as rows that open one group at a time. */
function reveal(scope: HTMLElement, name: string) {
  const tab = within(scope).queryByRole("tab", { name });
  if (tab) fireEvent.click(tab);
  else fireEvent.click(within(scope).getByRole("button", { name }));
}

describe("a banner leads to its row", () => {
  it("marks a rule nested under its spread", async () => {
    at(SESSION);
    quotes = [spread, { ...shortLeg, triggered: true }];
    await open();
    const banners = screen.getByRole("status", { name: "needs you" });
    fireEvent.click(within(banners).getByRole("button", { name: /more needs? you/ }));
    fireEvent.click(within(banners).getByRole("button", { name: /20261218 P7150 entry signal/ }));
    await waitFor(() =>
      expect(document.querySelector('[data-ref="w2"]')!.hasAttribute("data-revealed")).toBe(true));
  });
});

describe("every item that needs you carries its glyph", () => {
  it("on the line, in the banners and in Settings' full list", async () => {
    for (const where of ["desk", "phone"]) {
      document.cookie = `ui_arrangement=${where};path=/`;
      at(SESSION);
      // the desk's line says only what no row shows: the Provider down
      const book = window.fetch;
      window.fetch = ((url: string, init?: RequestInit) => (String(url).endsWith("/health")
        ? reply(true, { ...health, provider: { name: "moomoo", ok: false } }) : book(url, init))) as typeof fetch;
      quotes = [spread, { ...shortLeg, triggered: true }];
      await open();
      const line = screen.getByRole("status", { name: "needs you" });
      const items = [...line.querySelectorAll("[data-kind]")];
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) expect(item.querySelector("svg.nx-glyph")).toBeTruthy();
      cleanup();
      vi.useRealTimers();
    }
    at(SESSION);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    reveal(screen.getByRole("dialog", { name: "Settings" }), "Needs you");
    const full = [...screen.getByTestId("needs").querySelectorAll("li")];
    expect(full.length).toBeGreaterThan(0);
    for (const item of full) expect(item.querySelector("svg.nx-glyph")).toBeTruthy();
  });
});

describe("settings' claim of a whole list", () => {
  it("is withdrawn out of hours where a holding was not valued because the Provider was down (#387)", async () => {
    // the service answers 200 out of the session, dashing the holding the failed call would have
    // priced: a holding at its Level is the one need only a valuation shows, so nothing may claim
    // that nothing needs you
    document.cookie = "ui_arrangement=desk;path=/";
    at(SUNDAY);
    held = [];
    await open();
    await until(() => expect(held!.length).toBe(1));
    await act(async () => {
      held![0]!.settle(true, [{
        ...holding, fetched_at: null, cost_to_close: null, pnl: null, captured: null, schedule: null,
        valued_from: "live", valued_on: null, valued_timing: null,
        valued_reason: "moomoo call failed: connect ECONNREFUSED 127.0.0.1:33333",
      }]);
    });
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    const needs = screen.getByTestId("needs");
    expect(needs.textContent).toContain("the holdings are not valued, so this may be short");
    expect(needs.textContent).not.toContain("nothing needs you");
  });
});

describe("settings", () => {
  // Settings is a sheet on both arrangements since #410, and the arrangement can be switched from
  // inside it: ONE history entry for as long as it is open, whichever sheet draws it. Each sheet
  // giving its entry up and taking another as the switch landed raced — the browser's asynchronous
  // back() ran after the new push and went one entry further — so the next close left the page.
  for (const [from, to] of [["desk", "phone"], ["phone", "desk"]] as const) {
    it(`keeps one Back entry when the ${from} turns into the ${to} with it open, and gives it back on closing`, async () => {
      // jsdom's traversal is not to be relied on (BackButton.test.tsx), so watch the calls
      const pushed = vi.spyOn(window.history, "pushState");
      const back = vi.spyOn(window.history, "back");
      document.cookie = `ui_arrangement=${from};path=/`;
      at(SESSION);
      await open();
      fireEvent.click(screen.getByRole("button", { name: "settings" }));
      expect(pushed).toHaveBeenCalledTimes(1);
      reveal(screen.getByRole("dialog", { name: "Settings" }), "Look");
      fireEvent.change(screen.getByLabelText("layout"), { target: { value: to } });
      expect(document.querySelector(".nx")!.getAttribute("data-arrangement")).toBe(to);
      await waitFor(() => expect(screen.getAllByRole("dialog", { name: "Settings" })).toHaveLength(1));
      expect(pushed, "a second entry for the same Settings").toHaveBeenCalledTimes(1);
      expect(back, "its entry given up while it stays open").toHaveBeenCalledTimes(0);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());
      expect(back).toHaveBeenCalledTimes(1);
      pushed.mockRestore();
      back.mockRestore();
    });
  }

  it("turns the page red-up and remembers it", async () => {
    at(SESSION);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", { name: "Look" }));
    fireEvent.change(screen.getByLabelText("up / down colours"), { target: { value: "red" } });
    expect(document.querySelector(".nx")!.getAttribute("data-up")).toBe("red");
    expect(document.cookie).toContain("ui_up=red");
  });

  it("draws a fired entry signal as an alarm when asked, and remembers it", async () => {
    at(SESSION);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", { name: "Look" }));
    fireEvent.change(screen.getByLabelText("entry signal colour"), { target: { value: "risk" } });
    expect(document.querySelector(".nx")!.getAttribute("data-entry")).toBe("risk");
    expect(document.cookie).toContain("ui_entry=risk");
  });

  it("forces the desk on a phone-sized screen, and the desk's settings open as a panel", async () => {
    at(SESSION);
    await open();
    expect(document.querySelector(".nx")!.getAttribute("data-arrangement")).toBe("phone");
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Settings" })).getByRole("button", { name: "Look" }));
    fireEvent.change(screen.getByLabelText("layout"), { target: { value: "desk" } });
    expect(document.querySelector(".nx")!.getAttribute("data-arrangement")).toBe("desk");
    // still open, now as the desk's panel over the page — whose "add" is behind it
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "add", hidden: true })).toBeTruthy();
  });
});

describe("a holding the service cannot read (#422)", () => {
  /** as `/positions/values` lists it since #422: no legs, no figures, and why */
  const broken = {
    ...holding, id: "p9", name: "1231_broken", legs: [], cost_to_close: null, pnl: null, captured: null,
    contract_size: null, fetched_at: null, schedule: null,
    unreadable: 'position 1231_broken cannot be read: legs[0].side must be "short" or "long"',
  };

  for (const where of ["desk", "phone"] as const) {
    it(`is listed with its id and why, named in the needs-you line, and the rest of the book drawn (${where})`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      alsoValued = [broken];
      at(SESSION);
      await open();
      await quiet();
      const listed = await screen.findByRole("status", { name: "holdings that cannot be read" });
      expect(within(listed).getByText("1231_broken")).toBeTruthy();
      expect(listed.textContent).toContain("cannot be read — its stored row is damaged");
      // the service's reason and the id, one tap away (#420's standard)
      const details = listed.querySelector("details[data-raw] code");
      expect(details?.textContent).toContain("legs[0].side must be");
      expect(details?.textContent).toContain("(id p9)");
      // a fault in the line, in the same plain words
      expect(document.body.textContent).toContain("1231_broken cannot be read — its stored row is damaged");
      // and the readable holding is drawn as ever, while the broken one is no row of the book
      expect(screen.getAllByText("1231_7000P").length).toBeGreaterThan(0);
      expect(document.querySelectorAll("[data-unreadable]").length).toBe(1);
      // the phone's needs-you line names it, its name drawn apart from its state (2026-12-17); the
      // desk's leaves it to its list (the owner, 2026-12-24)
      const needs = screen.queryByRole("status", { name: "needs you" });
      expect(needs !== null).toBe(where === "phone");
      expect(screen.getAllByText("1231_broken").filter((el) => !needs?.contains(el)),
        "drawn once, in its list, and in no row of the book").toHaveLength(1);
    });
  }

  /** why a rule's cost to close is a dash, in the rule's own detail */
  const costWhy = async () => {
    const figures = await screen.findByRole("group", { name: "figures" });
    return figures.querySelector('[data-figure="cost_to_close"] dd')!.textContent;
  };
  /** a rule on the value of a spread it holds, priced, with no cost to close */
  const costless = (positions: { id: string; name: string }[]) => ({
    ...holdingRule, id: "r9", code: "1231_across", field: "mid_price", threshold: 6, positions,
    // "leg", so that a rule on the readable holding alone has a row of its own and is not its stop
    scope: "leg",
    legs: [{ sign: -1, option_type: "PUT", strike: 7000 }, { sign: 1, option_type: "PUT", strike: 6950 }],
    combo_value: 2, watched: 2, distance: 4,
  });
  const CANNOT = "— a holding this rule is linked to cannot be read";
  const itself = { id: "p9", name: "1231_broken" };
  const readable = { id: "p1", name: "1231_7000P" };
  const openRule = (where: "desk" | "phone") => {
    const row = document.querySelector<HTMLElement>('main [data-ref="r9"]')!;
    fireEvent.click(where === "desk" ? within(row).getAllByRole("button")[0]!
      : within(row).getByRole("button", { name: /details of/ }));
  };

  for (const [what, where, positions, why] of [
    ["the damaged holding alone", "desk", [itself], CANNOT],
    ["the damaged holding alone", "phone", [itself], CANNOT],
    ["it and a readable one", "desk", [itself, readable], CANNOT],
    ["a readable holding", "desk", [readable], "— not every leg is held exactly once by one holding"],
  ] as const) {
    it(`says why a rule on ${what} has no cost to close (#566, ${where})`, async () => {
      document.cookie = `ui_arrangement=${where};path=/`;
      alsoValued = [broken];
      quotes = [spread, costless([...positions])];
      at(SESSION);
      await open();
      await quiet();
      openRule(where);
      expect(await costWhy()).toBe(why);
    });
  }

  it("still says it after a later valuation fails, which says nothing new about the record (#566)", async () => {
    document.cookie = "ui_arrangement=desk;path=/";
    alsoValued = [broken];
    quotes = [spread, costless([itself])];
    at(SESSION);
    await open();
    await quiet();
    openRule("desk");
    refusing.add("/positions/values");
    await polls(1);
    expect(screen.queryByRole("status", { name: "holdings that cannot be read" })).toBeNull();
    expect(await costWhy()).toBe(CANNOT);
  });

  it("leads the needs-you banner to its item, which offers the delete a mistaken record is given", async () => {
    document.cookie = "ui_arrangement=phone;path=/";
    alsoValued = [broken];
    at(SESSION);
    await open();
    await quiet();
    const banners = screen.getByRole("status", { name: "needs you" });
    fireEvent.click(within(banners).getByRole("button", { name: /1231_broken cannot be read/ }));
    const item = document.querySelector<HTMLElement>('[data-ref="p9"]')!;
    expect(item.hasAttribute("data-unreadable"), "the banner leads to the unreadable holding's own item").toBe(true);
    await waitFor(() => expect(item.hasAttribute("data-revealed")).toBe(true));
    fireEvent.click(within(item).getByRole("button", { name: "delete…" }));
    // what deleting a DAMAGED record does, never a mistaken one's words about keeping a real trade
    const ask = await within(item).findByRole("group", { name: "delete 1231_broken?" });
    expect(ask.textContent).toContain(
      "Its stored record is damaged and cannot be read. Deleting removes it and its daily samples, which "
      + "cannot be re-entered. The rules on its contracts stay, unlinked — each joins another holding that "
      + "holds its contracts, if one does.");
    expect(ask.textContent).not.toContain("If this was a real trade");
    fireEvent.click(await within(item).findByRole("button", { name: "delete it" }));
    await waitFor(() => expect(writes).toContain("DELETE /positions/p9"));
    await waitFor(() => expect(document.querySelector('[data-unreadable="p9"]')).toBeNull());
  });
});
