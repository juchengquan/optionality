/** Telling the owner: a message Telegram did not take is kept and tried again (#576). The clock and the
 *  timers are vitest's fakes, and the sender is a list, so nothing here waits and nothing reaches Telegram. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { settingsFor, type Settings } from "./env.ts";
import { Outbox, type NotifySender } from "./notify.ts";
import { TelegramRefusal } from "./telegram.ts";

const TELEGRAM = { telegramBotToken: "t", telegramChatId: "42", displayTz: "Asia/Singapore" };
/** 22:14:30 in Singapore */
const START = new Date("2026-12-26T14:14:30Z");

let sent: string[];
let said: string[];
/** what the sender throws at a message, or a function saying so of each; null, and it takes it */
let fault: unknown;
/** the messages the sender hangs on, neither taking nor refusing them */
let hangs: (text: string) => boolean;
let outbox: Outbox;

const down = () => new TypeError("fetch failed");
const refusal = (error_code: number, retry_after?: number) =>
  new TelegramRefusal({ error_code, ...(retry_after === undefined ? {} : { parameters: { retry_after } }) });

/** Every send asked for, taken or not, by the seconds since START. */
let tried: [number, string][];
const send: NotifySender = async (text) => {
  tried.push([(Date.now() - START.getTime()) / 1000, text]);
  if (hangs(text)) await new Promise(() => { /* never */ });
  const err = typeof fault === "function" ? (fault as (text: string) => unknown)(text) : fault;
  if (err !== null) throw err;
  sent.push(text);
};
const open = (over: Partial<Settings> = {}, sender: NotifySender = send) =>
  new Outbox({ settings: settingsFor({ ...TELEGRAM, ...over }), send: sender, now: () => new Date() });
const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);
const times = () => tried.map(([at]) => at);

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  sent = [];
  said = [];
  tried = [];
  fault = null;
  hangs = () => false;
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...words: unknown[]) => { said.push(words.map(String).join(" ")); });
  }
  outbox = open();
});
afterEach(() => {
  outbox.stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a message to the owner", () => {
  it("that works first time is sent as it is, and nothing is said about it", async () => {
    expect(await outbox.deliver("hello")).toBe("sent");
    expect(sent).toEqual(["hello"]);
    expect(said).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is not sent where Telegram is not configured, and nothing waits", async () => {
    for (const blank of [{ telegramBotToken: "" }, { telegramChatId: "" }]) {
      const quiet = open(blank);
      expect(await quiet.deliver("hello")).toBe("unconfigured");
      expect(await quiet.once("hello"), "nothing to retry, so it counts as delivered").toBe(true);
    }
    expect(tried).toEqual([]);
    expect(said).toEqual(Array(4).fill("telegram not configured; alarm suppressed: hello"));
  });

  it("that fails twice and then works arrives once, saying when it was meant for", async () => {
    fault = down();
    expect(await outbox.deliver("⚠️ crossed\nsecond line")).toBe("waiting");
    await seconds(5);
    fault = null;
    await seconds(60);
    expect(sent).toEqual(["⏱ from 22:14\n⚠️ crossed\nsecond line"]);
    expect(times()).toEqual([0, 5, 15]);
    expect(said).toEqual([
      "telegram send failed, trying again for up to 10 minutes: ⚠️ crossed\nsecond line TypeError: fetch failed",
      "telegram still failing, next try in 10s: TypeError: fetch failed",
      "telegram message delivered late, meant for 2026-12-26 22:14:30+08:00: ⚠️ crossed\nsecond line",
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is tried again after 5 seconds, then at doubling gaps of at most 30", async () => {
    fault = down();
    await outbox.deliver("hello");
    await seconds(130);
    expect(times()).toEqual([0, 5, 15, 35, 65, 95, 125]);
  });

  it("is given up on 10 minutes after it was meant for, with its text in the log, and never sent later", async () => {
    fault = down();
    await outbox.deliver("hello");
    await seconds(599);
    expect(said.some((line) => line.includes("given up"))).toBe(false);
    await seconds(1);
    expect(said.at(-1)).toBe("telegram message given up on after 10 minutes, meant for 2026-12-26 22:14:30+08:00: hello");
    const tries = tried.length;
    fault = null;
    await seconds(3600);
    expect(tried).toHaveLength(tries);
    expect(sent).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is given up on by its own 10 minutes, not those of the one before it", async () => {
    fault = down();
    await outbox.deliver("first");
    await seconds(300);
    await outbox.deliver("second");
    await seconds(301);
    fault = null;
    await seconds(60);
    expect(sent).toEqual(["⏱ from 22:19\nsecond"]);
  });

  it("is given up on at once where its 10 minutes passed while the machine slept", async () => {
    fault = down();
    await outbox.deliver("hello");
    vi.setSystemTime(new Date(START.getTime() + 3_600_000));
    fault = null;
    await seconds(5);
    expect(sent).toEqual([]);
    expect(said.at(-1)).toContain("given up on after 10 minutes");
  });

  it("that Telegram refuses for good is logged as today and never tried again", async () => {
    for (const code of [400, 401, 403]) {
      fault = refusal(code);
      expect(await outbox.deliver("hello"), String(code)).toBe("failed");
      expect(said.at(-1)).toBe(`telegram send failed: ${String(fault)}`);
    }
    fault = null;
    await seconds(700);
    expect(tried).toHaveLength(3);
    // and nothing waits behind it: the next goes at once, unmarked
    expect(await outbox.deliver("next")).toBe("sent");
    expect(sent).toEqual(["next"]);
  });

  it("that a 429 turned away waits at least the retry_after it names", async () => {
    fault = refusal(429, 47);
    expect(await outbox.deliver("hello")).toBe("waiting");
    fault = null;
    await seconds(46);
    expect(times()).toEqual([0]);
    await seconds(1);
    expect(times()).toEqual([0, 47]);
    expect(sent).toEqual(["⏱ from 22:14\nhello"]);
  });

  it("waits its own gap where the retry_after is shorter", async () => {
    fault = refusal(429, 1);
    await outbox.deliver("hello");
    fault = null;
    await seconds(4);
    expect(times()).toEqual([0]);
    await seconds(1);
    expect(times()).toEqual([0, 5]);
  });

  it("is given up on at its 10 minutes where the retry_after is longer, and the next still waits it out", async () => {
    fault = refusal(429, 900);
    await outbox.deliver("first");
    fault = null;
    await seconds(400);
    await outbox.deliver("second");
    await seconds(200);
    expect(said.at(-1)).toBe("telegram message given up on after 10 minutes, meant for 2026-12-26 22:14:30+08:00: first");
    await seconds(299);
    expect(times()).toEqual([0]);
    await seconds(1);
    expect(times()).toEqual([0, 900]);
    expect(sent).toEqual(["⏱ from 22:21\nsecond"]);
  });

  it("still arrives late where DISPLAY_TZ names no zone", async () => {
    outbox = open({ displayTz: "Asia/Nowhere" });
    fault = down();
    await outbox.deliver("hello");
    fault = null;
    await seconds(5);
    expect(sent).toEqual(["⏱ from 14:14\nhello"]); // the suite's own zone is UTC
  });
});

describe("the order of what waits", () => {
  it("is the order it was made in, and a message made meanwhile goes after, untried", async () => {
    fault = down();
    expect(await outbox.deliver("one")).toBe("waiting");
    expect(await outbox.deliver("two")).toBe("waiting");
    expect(times(), "only the first was tried").toEqual([0]);
    expect(said.at(-1)).toBe("telegram message waiting behind 1 more: two");
    await seconds(5);
    fault = null;
    expect(await outbox.deliver("three")).toBe("waiting");
    expect(sent).toEqual([]);
    await seconds(10);
    expect(sent).toEqual(["⏱ from 22:14\none", "⏱ from 22:14\ntwo", "⏱ from 22:14\nthree"]);
    // nothing waits any more: the next is a first attempt again, as it is
    expect(await outbox.deliver("four")).toBe("sent");
    expect(sent.at(-1)).toBe("four");
  });

  it("stops at a failure until the next try, 5 seconds on where the one before it got through", async () => {
    fault = down();
    for (const text of ["one", "two", "three"]) await outbox.deliver(text);
    await seconds(5);
    fault = (text: string) => (text.endsWith("two") ? down() : null);
    await seconds(10);
    expect(sent, "`three` does not overtake `two`").toEqual(["⏱ from 22:14\none"]);
    fault = null;
    await seconds(5);
    expect(sent.slice(1)).toEqual(["⏱ from 22:14\ntwo", "⏱ from 22:14\nthree"]);
    expect(times()).toEqual([0, 5, 15, 15, 20, 20]);
  });

  it("goes on past a message Telegram refuses for good", async () => {
    fault = down();
    for (const text of ["one", "two"]) await outbox.deliver(text);
    fault = (text: string) => (text.endsWith("one") ? refusal(400) : null);
    await seconds(5);
    expect(sent).toEqual(["⏱ from 22:14\ntwo"]);
    expect(said.some((line) => line.startsWith(
      "telegram send failed for good, meant for 2026-12-26 22:14:30+08:00: one Error: telegram sendMessage failed:",
    ))).toBe(true);
    await seconds(700);
    expect(tried).toHaveLength(3);
  });

  it("holds between two first attempts made at once: one is sent at a time", async () => {
    let take: () => void = () => {};
    outbox = open({}, (text) => new Promise((resolve) => {
      tried.push([0, text]);
      take = () => { sent.push(text); resolve(); };
    }));
    const [one, two] = [outbox.deliver("one"), outbox.deliver("two")];
    expect(tried).toEqual([[0, "one"]]);
    take();
    expect(await one).toBe("sent");
    expect(tried).toEqual([[0, "one"], [0, "two"]]);
    take();
    expect(await two, "and neither was late").toBe("sent");
    expect(sent).toEqual(["one", "two"]);
  });

  it("holds between two first attempts made at once where the first fails: both wait", async () => {
    fault = down();
    expect(await Promise.all([outbox.deliver("one"), outbox.deliver("two")])).toEqual(["waiting", "waiting"]);
    expect(tried).toEqual([[0, "one"]]);
    expect(said.at(-1)).toBe("telegram message waiting behind 1 more: two");
    fault = null;
    await seconds(5);
    expect(sent).toEqual(["⏱ from 22:14\none", "⏱ from 22:14\ntwo"]);
  });

  it("does not make a new message wait for a retry that hangs", async () => {
    fault = down();
    await outbox.deliver("one");
    hangs = () => true;
    await seconds(5);
    expect(times()).toEqual([0, 5]);
    expect(await outbox.deliver("two")).toBe("waiting");
    await seconds(60);
    expect(times(), "one at a time, so nothing is tried beside it").toEqual([0, 5]);
  });
});

describe("a message sent once", () => {
  it("is never kept: whether it got through is the answer, and the caller's to act on", async () => {
    fault = down();
    expect(await outbox.once("manage dec-condor")).toBe(false);
    expect(said).toEqual(["telegram send failed: TypeError: fetch failed"]);
    fault = null;
    await seconds(700);
    expect(times()).toEqual([0]);
    expect(await outbox.once("manage dec-condor")).toBe(true);
    expect(sent).toEqual(["manage dec-condor"]);
  });

  it("does not wait behind what does, a retry that hangs included", async () => {
    fault = down();
    await outbox.deliver("one");
    hangs = (text) => text.endsWith("one");
    await seconds(5);
    fault = null;
    expect(await outbox.once("manage dec-condor")).toBe(true);
    expect(sent).toEqual(["manage dec-condor"]);
  });
});

describe("a stop", () => {
  const NOT_DELIVERED = "telegram message not delivered before the stop, meant for 2026-12-26 22:14:30+08:00: ";

  it("logs what still waits, and sends none of it", async () => {
    fault = down();
    for (const text of ["one", "two %s"]) await outbox.deliver(text);
    said = [];
    outbox.stop();
    expect(said).toEqual([`${NOT_DELIVERED}one`, `${NOT_DELIVERED}two %s`]);
    expect(vi.getTimerCount()).toBe(0);
    fault = null;
    await seconds(700);
    expect(sent).toEqual([]);
    outbox.stop();
    expect(said, "said once").toHaveLength(2);
  });

  it("says nothing where nothing waits", async () => {
    await outbox.deliver("hello");
    outbox.stop();
    expect(said).toEqual([]);
  });

  it("logs a first attempt it cut short, and lets go of whoever waited for it", async () => {
    hangs = () => true;
    const one = outbox.deliver("one");
    outbox.stop();
    expect(await one).toBe("failed");
    expect(said).toEqual([`${NOT_DELIVERED}one`]);
  });

  it("is not undone by a send that ends after it", async () => {
    let fail: (err: unknown) => void = () => {};
    outbox = open({}, () => new Promise((_, reject) => { fail = reject; }));
    void outbox.deliver("one");
    outbox.stop();
    said = [];
    fail(down());
    await seconds(700);
    expect(said).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("logs a message made after it, and does not try it", async () => {
    outbox.stop();
    expect(await outbox.deliver("late to the door")).toBe("failed");
    expect(tried).toEqual([]);
    expect(said).toEqual([`${NOT_DELIVERED}late to the door`]);
  });
});

describe("the retry's timer", () => {
  it("never keeps the process alive", async () => {
    vi.useRealTimers();
    const timeouts = () => process.getActiveResourcesInfo().filter((what) => what === "Timeout").length;
    const before = timeouts();
    fault = down();
    await outbox.deliver("hello");
    expect(timeouts(), "a timer that holds the process would be counted").toBe(before);
  });
});
