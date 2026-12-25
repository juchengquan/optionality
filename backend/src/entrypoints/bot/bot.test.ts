/** The Telegram bot. Ported from tests/test_telegram_bot.py (ADR 0009, phase 7).
 *
 *  Driven through `handleUpdate` with a fake API, exactly as the Python's tests are — and for a reason
 *  that is not convenience: the token allows ONE getUpdates consumer, the Python service is holding it,
 *  and a test that reached the real API would either fail or steal the owner's updates. The real thing
 *  is first exercised at cutover (ADR 0009, phase 9).
 *
 *  Replies are asserted character for character where the formatting is the point. They are read on a
 *  phone, and a column that wraps is a table that cannot be read at all.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildSpxCode } from "optionality/domain/contract";
import { createDatabase } from "../../db/open.ts";
import { toSqliteJson } from "../../db/values.ts";
import { settingsFor, type Settings } from "../../env.ts";
import type { QuoteRecord } from "optionality/quotes";
import { type FakeProvider, fakeFetcher } from "../../../testing/harness.ts";
import { TelegramBot } from "./bot.ts";
import { TABLE_WIDTH } from "./format.ts";

/** Fixed, so a date-relative expectation cannot drift into a different market day overnight. */
const NOW = new Date("2026-10-02T05:00:00Z");
const FUTURE = "2026-11-01";
/** 45 days before FUTURE, so a holding opened then has a schedule to speak of */
const OPENED = "2026-09-17";
const YYMMDD = "261101";
const FAR = "2026-11-11";
/** `/monitors` for the two rules of "says each rule in the short form", character for character.
 *  The contract is written whole, `20261101 C8100` (2026-11-17): never shortened, and its state
 *  `on` where it was `armed` under `now` where it was `state`, so the widest line is 43, the heading's. */
const MONITORS_TABLE = "<pre>contract        rule             last   now\n"
  + "bear-cs         close ≥ 4.05     3.05   on\n"
  + "20261101 C8100  |value| ≥ 30.00  26.41  on</pre>";

let dir: string;
let db: ReturnType<typeof createDatabase>;
let sent: string[];
let calls: [string, Record<string, string>][];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "optionality-bot-"));
  db = createDatabase(join(dir, "test.db"));
  sent = [];
  calls = [];
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const echo: FakeProvider = (codes) => Promise.resolve(codes.map((code) => ({ code })));

function bot(fetchQuotes: FakeProvider = echo, over: Partial<Settings> = {}, extra = {}) {
  return new TelegramBot({
    db,
    settings: settingsFor({ telegramBotToken: "t", telegramChatId: "42", ...over }),
    api: async (method, params) => {
      calls.push([method, params]);
      if (method === "sendMessage") {
        sent.push(params.text!);
        return {};
      }
      return [];
    },
    fetchQuotes: fakeFetcher(fetchQuotes),
    now: () => NOW,
    ...extra,
  });
}

const update = (text: string, chatId: number | string = 42) =>
  ({ update_id: 1, message: { chat: { id: chatId }, text } });

const last = () => sent.at(-1) ?? "";
const lastParams = () => calls.at(-1)?.[1] ?? {};
const monitors = () => db.prepare("select * from monitors").all() as {
  id: string; code: string; strike_date: string; field: string; threshold: number;
  direction: string; compare: string; legs: string | null;
}[];

describe("who may command it", () => {
  it("ignores a message from any other chat, without replying", async () => {
    // a reply would confirm the bot exists to whoever found it
    await bot().handleUpdate(update("/monitors", 999));
    expect(sent).toEqual([]);
  });

  it("ignores a message with no text", async () => {
    await bot().handleUpdate({ update_id: 1, message: { chat: { id: 42 } } });
    expect(sent).toEqual([]);
  });

  it("answers anything it does not recognise with the help", async () => {
    const b = bot();
    await b.handleUpdate(update("hello there"));
    expect(last()).toContain("/watch");
    await b.handleUpdate(update("/nonsense"));
    expect(last()).toContain("/watch");
  });

  it("answers a name every object has with the help, as it answers any other word", async () => {
    // the table is a plain object, so a bare `COMMANDS[name]` finds what Object.prototype has: a
    // lower-cased name reaches two of its members. `/constructor` ran `Object` as the command and
    // its reply, an object, crashed `startsWith`; `/__proto__` called a non-function. Both crashed
    // handleUpdate, and the owner got no reply at all. The Python's table found nothing and
    // answered with the help, which is how the port found it.
    const b = bot();
    for (const name of ["/constructor", "/__proto__", "/Constructor"]) {
      sent = [];
      await b.handleUpdate(update(name));
      expect(sent, name).toHaveLength(1);
      expect(last(), name).toContain("/watch");
    }
  });

  it("takes a command addressed to it by name, as a group chat sends them", async () => {
    await bot().handleUpdate(update("/monitors@optionality_bot"));
    expect(last()).toContain("empty");
  });

  it("takes a capitalised command, which is what a phone keyboard sends", async () => {
    // dispatch has lower-cased the name since it was written and nothing asked it to: a mutation
    // sweep removing the `toLowerCase()` left all 82 tests passing. On iOS the first letter of a
    // message is autocapitalised, so `/Monitors` is what actually arrives — and without this it
    // answers the help text, which reads as the bot not knowing its own command.
    const b = bot();
    await b.handleUpdate(update("/Monitors"));
    expect(last()).toContain("empty");
    await b.handleUpdate(update("/HEALTH"));
    expect(last()).toContain("Service is up");
  });
});

describe("/watch", () => {
  it("creates a monitor, a second one beside it, and says so if an exact copy already exists (#501)", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    expect(last().toLowerCase()).toContain("watching");
    expect(monitors()).toHaveLength(1);
    const code = monitors()[0]!.code;
    expect(code).toMatch(/C6500000$/);
    expect(monitors()[0]!.threshold).toBe(0.6);

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    expect(last()).toBe(`Already watching ${code} (option_delta): |Δ| ≥ 0.60.`);
    expect(monitors()).toHaveLength(1);
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.7`));
    expect(last().toLowerCase()).toContain("watching");
    expect(monitors().map((m) => m.threshold).sort()).toEqual([0.6, 0.7]);
  });

  it("refuses a combo name already meaning other legs, and makes a second rule on the same legs (#501)", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo ic ${FUTURE} -C8100 +C8150 2`));
    await b.handleUpdate(update(`/watchcombo ic ${FUTURE} -C8200 +C8250 2`));
    expect(last()).toBe("'ic' already names a combo with other legs.");
    await b.handleUpdate(update(`/watchcombo ic ${FUTURE} +C8150 -C8100 -3.81 signed below`));
    expect(last().toLowerCase()).toContain("watching");
    expect(monitors()).toHaveLength(2);
  });

  it("does not ask the Provider about a rule it already has", async () => {
    // The two doors onto creation ran the same five steps in a different order: the route checked
    // uniqueness and then probed, the bot probed and then checked. So /watch on something already
    // watched spent a live Provider call to be told what the database already knew — and every
    // call to the Provider in this service is meant to be a bounded, deliberate one (CLAUDE.md's
    // invariants). Both doors go through create-monitor.ts now, which puts the free check first.
    const asked: string[][] = [];
    const counting: FakeProvider = (codes) => {
      asked.push(codes);
      return Promise.resolve(codes.map((code) => ({ code })));
    };
    const b = bot(counting);
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    expect(asked, "creating one must still probe the contract").toHaveLength(1);

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));

    expect(last().toLowerCase()).toContain("already");
    expect(asked, "the duplicate was sent to the Provider anyway").toHaveLength(1);
  });

  it("refuses an unusable threshold before asking the Provider anything", async () => {
    // the same rule one step earlier, and this one already held: a threshold the engine cannot
    // evaluate is a local fact, so the call is not worth making. Pinned here because the extraction
    // below fixes ONE order for both doors, and this is half of what that order has to preserve.
    const asked: string[][] = [];
    const counting: FakeProvider = (codes) => {
      asked.push(codes);
      return Promise.resolve(codes.map((code) => ({ code })));
    };
    await bot(counting).handleUpdate(update(`/watchcombo ic ${FUTURE} -C8100 +C8150 0 mid_price`));

    expect(last().toLowerCase()).toContain("threshold");
    expect(asked, "a local refusal still cost a Provider call").toHaveLength(0);
    expect(monitors()).toHaveLength(0);
  });

  it("normalises a compact date", async () => {
    await bot().handleUpdate(update(`/watch ${FUTURE.replaceAll("-", "")} CALL 6500 0.6`));
    expect(monitors()[0]!.strike_date).toBe(FUTURE);
  });

  it("takes a field, a direction and the signed keyword in any order", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 30 mid_price below`));
    expect(last()).toContain("≤");
    expect(monitors()[0]!.direction).toBe("below");
    expect(monitors()[0]!.field).toBe("mid_price");

    await b.handleUpdate(update("/monitors"));
    expect(last()).toContain("|value| ≤ 30.00"); // the rule cell carries the direction
  });

  it("replies with usage for anything it cannot read", async () => {
    const b = bot();
    for (const text of [
      "/watch nope", "/watch", `/watch ${FUTURE} SIDEWAYS 6500 0.6`,
      `/watch ${FUTURE} CALL six 0.6`, `/watch ${FUTURE} CALL 6500 lots`,
      "/watch 18-12-2026 CALL 6500 0.6",
    ]) {
      await b.handleUpdate(update(text));
      expect(last().toLowerCase(), text).toContain("usage");
    }
    expect(monitors()).toEqual([]);
  });

  it("refuses a contract moomoo does not have, and creates nothing", async () => {
    const poison: FakeProvider = (codes) => Promise.resolve({ records: [], unknown: [...codes] });
    await bot(poison).handleUpdate(update(`/watch ${FUTURE} CALL 99999 0.5`));
    expect(last()).toContain("does not exist");
    expect(monitors()).toEqual([]);
  });

  it("names the field before the threshold when both are wrong", async () => {
    // the same precedence as the route's (monitors.test.ts), which is the point: this door used to
    // answer the threshold first, so the same mistake got two different replies.
    await bot().handleUpdate(update(
      `/watchcombo iv ${FUTURE} -C8100 +C8150 -1 option_implied_volatility`,
    ));
    expect(last()).toContain("not additive");
    expect(monitors()).toEqual([]);
  });

  it("refuses a non-positive threshold, with the advice that fixes it", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 -0.5`));
    expect(last().toLowerCase()).toContain("positive");
    expect(last()).toContain("signed"); // the wording tells you what to add
    expect(monitors()).toEqual([]);
  });
});

describe("a figure past the limit (#574)", () => {
  /** Every word of a chat that types a figure, with one past the limit, and what is said of it. */
  const PAST: [string, string][] = [
    [`/watch ${FUTURE} CALL 1000001 0.6`, "Strike must be between -1000000 and 1000000."],
    [`/watch ${FUTURE} CALL 6500 1000001`, "Threshold must be between -1000000 and 1000000."],
    [`/watch ${FUTURE} CALL 6500 -1000001 signed`, "Threshold must be between -1000000 and 1000000."],
    [`/watchcombo big ${FUTURE} -C8100 +C1000001 2`, "Strike must be between -1000000 and 1000000."],
    [`/watchcombo big ${FUTURE} -C8100 +C8150 1e300`, "Threshold must be between -1000000 and 1000000."],
  ];

  it.each(PAST)("refuses %s in words, adding nothing and asking nothing", async (text, words) => {
    const asked: string[][] = [];
    await bot((codes) => { asked.push(codes); return echo(codes); }).handleUpdate(update(text));
    expect(last()).toBe(words);
    expect(monitors()).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("refuses one by /threshold, and leaves the rule as it was", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 -4.05 signed below`));
    for (const value of ["1000001", "-1000001", "1e300"]) {
      await b.handleUpdate(update(`/threshold bear-cs ${value}`));
      expect(last(), value).toBe("Threshold must be between -1000000 and 1000000.");
      expect(monitors()[0]!.threshold, value).toBe(-4.05);
    }
  });

  it("takes one exactly at the limit, either way", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 -1000000 signed below`));
    expect(monitors()[0]!.threshold).toBe(-1_000_000);
    await b.handleUpdate(update("/threshold bear-cs 1000000"));
    expect(monitors()[0]!.threshold).toBe(1_000_000);
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 1000000`));
    expect(monitors().map((m) => m.threshold)).toEqual([1_000_000, 1_000_000]);
  });
});

describe("a rule whose record is damaged (#574)", () => {
  it("is said by /combo, rather than the message being left unanswered", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 4.05`));
    db.prepare("update monitors set created_at = 'garbage'").run();
    await b.handleUpdate(update("/combo bear-cs"));
    expect(last()).toBe("Combo failed: monitor bear-cs cannot be read: created_at must be a time");
  });

  /** What a column can hold that is no finite number. */
  const NO_FIGURE = ["'high'", "x'0102'", "9e999", "-9e999"];

  it.each(NO_FIGURE)("has a dash in /monitors for a threshold or a last figure of %s, on or off", async (stored) => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 4.05`));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.6`));
    db.exec("update monitors set last_value = 3.05");
    for (const enabled of [1, 0]) {
      const now = enabled === 1 ? "on" : "off";
      db.exec(`update monitors set enabled = ${enabled}, threshold = ${stored} where code = 'bear-cs'`);
      await b.handleUpdate(update("/monitors"));
      expect(last()).toBe("<pre>contract        rule         last   now\n"
        + `bear-cs         |value| ≥ —  3.05   ${now}\n`
        + "20261101 C8100  |Δ| ≥ 0.60   3.050  on</pre>");
      db.exec(`update monitors set threshold = 4.05, last_value = ${stored} where code = 'bear-cs'`);
      await b.handleUpdate(update("/monitors"));
      expect(last()).toBe("<pre>contract        rule            last   now\n"
        + `bear-cs         |value| ≥ 4.05  —      ${now}\n`
        + "20261101 C8100  |Δ| ≥ 0.60      3.050  on</pre>");
      db.exec("update monitors set last_value = 3.05");
    }
  });

  it("has its line in /monitors where its contract is stored as bytes", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.6`));
    db.exec("update monitors set code = x'0102'");
    await b.handleUpdate(update("/monitors"));
    expect(last()).toBe("<pre>contract  rule        last  now\n"
      + "1,2       |Δ| ≥ 0.60  —     on</pre>");
  });

  it("has a threshold too long to write out written short, in /monitors", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.6`));
    db.exec("update monitors set threshold = 1e300");
    await b.handleUpdate(update("/monitors"));
    expect(last()).toContain("|Δ| ≥ 1e+300  —");
  });

  it.each(NO_FIGURE)("is named with a dash wherever a rule is named by its short form, its threshold being %s", async (stored) => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 4.05`));
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 5`));
    db.exec(`update monitors set threshold = ${stored} where threshold = 5`);
    // made at one instant, so listed by id
    const rows = monitors().sort((x, y) => (x.id < y.id ? -1 : 1));
    const words = rows.map((m) => `${m.id.slice(0, 8)} |value| ≥ ${m.threshold === 4.05 ? "4.05" : "—"}`).join(", ");
    for (const command of ["/threshold bear-cs 6", "/unwatch bear-cs"]) {
      await b.handleUpdate(update(command));
      expect(last(), command).toBe(`Ambiguous — matches: ${words}`);
    }
    // each of the rest answers too, and the damaged one is mended by its id
    await b.handleUpdate(update("/rename bear-cs bear"));
    expect(last()).toBe("Renamed bear-cs → bear (alarm state and history kept).");
    const damaged = rows.find((m) => m.threshold !== 4.05)!.id.slice(0, 8);
    await b.handleUpdate(update(`/threshold ${damaged} 6`));
    expect(last()).toBe("bear: alarm when |value| ≥ 6.00");
    db.exec(`update monitors set threshold = ${stored} where threshold = 6`);
    await b.handleUpdate(update(`/unwatch ${damaged}`));
    expect(last()).toBe("Removed monitor for bear.");
  });

  it("is still listed by /monitors, beside the others", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 4.05`));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.6`));
    for (const damage of ["created_at = 'garbage'", "threshold = 9e999", "legs = 'null'", "strike_date = 'soon'"]) {
      db.exec(`update monitors set ${damage} where code = 'bear-cs'`);
      sent = [];
      await b.handleUpdate(update("/monitors"));
      expect(last(), damage).toContain("bear-cs");
      expect(last(), damage).toContain("20261101 C8100  |Δ| ≥ 0.60");
    }
  });
});

describe("/watchcombo", () => {
  const prices = (values: Record<string, number>): FakeProvider =>
    (codes) => Promise.resolve(
      codes.filter((c) => c in values).map((c) => ({ code: c, mid_price: values[c] })),
    );

  it("creates a combo and shows its per-leg breakdown", async () => {
    const a = buildSpxCode(FUTURE, "CALL", 8100);
    const c = buildSpxCode(FUTURE, "CALL", 8150);
    const b = bot(prices({ [a]: 26.4, [c]: 19.25 }));

    await b.handleUpdate(update(`/watchcombo sep-condor ${FUTURE} +C8100 -C8150 10 below`));
    expect(last()).toContain("sep-condor");
    expect(last()).toContain("≤");
    const m = monitors()[0]!;
    expect(m.code).toBe("sep-condor");
    expect(m.field).toBe("mid_price"); // the combo default
    expect(m.direction).toBe("below");
    expect(JSON.parse(m.legs!).map((l: { sign: number }) => l.sign)).toEqual([1, -1]);

    await b.handleUpdate(update("/combo sep-condor"));
    const reply = last();
    expect(reply.startsWith("<pre>")).toBe(true);
    expect(reply).toContain("26.4");
    expect(reply).toContain("19.25");
    expect(reply).toContain("total");
    expect(reply).toContain("7.15"); // 26.4 − 19.25

    await b.handleUpdate(update("/monitors"));
    expect(last()).toContain("sep-condor");

    await b.handleUpdate(update("/unwatch sep-condor"));
    expect(last().toLowerCase()).toContain("removed");
    expect(monitors()).toEqual([]);
  });

  it("needs two legs to be a combo", async () => {
    const b = bot();
    // four arguments is caught by the arity guard before the legs are even counted
    await b.handleUpdate(update(`/watchcombo broken ${FUTURE} +C8100 10`));
    expect(last().toLowerCase()).toContain("usage");
    // five, with one leg, is what reaches the leg count — a one-leg "combo" is a single-leg monitor
    // wearing a name, and its signed sum would be the leg itself
    await b.handleUpdate(update(`/watchcombo broken ${FUTURE} +C8100 10 mid_price`));
    expect(last().toLowerCase()).toContain("usage");
    expect(monitors()).toEqual([]);
  });

  it("takes the signed keyword, and a negative threshold with it", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 -4.05 signed below`));
    // a spread's signed value at or below a negative figure is its cost to close at or above it (#388)
    expect(last()).toBe("Watching combo bear-cs (2 legs): alarm when close ≥ 4.05");
    const m = monitors()[0]!;
    expect(m.compare).toBe("signed");
    expect(m.threshold).toBe(-4.05);
    expect(m.direction).toBe("below");
  });

  it("refuses a negative threshold without it", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo x ${FUTURE} +C8100 -C8150 -4.05`));
    expect(last().toLowerCase()).toContain("positive");
    expect(monitors()).toEqual([]);
  });

  it("refuses implied volatility, because it does not add", async () => {
    const b = bot();
    await b.handleUpdate(update(
      `/watchcombo iv-x ${FUTURE} +C8100 +C8150 10 option_implied_volatility`,
    ));
    expect(last()).toContain("option_implied_volatility");
    expect(last()).toContain("not additive");
    expect(monitors()).toEqual([]);
  });

  it("shows an incomplete total rather than a part sum", async () => {
    // no partial sums, ever: a combo missing a leg has no value, and 26.4 alone is not one.
    // Both legs must exist at creation — the gate demands it — so one is dropped afterwards.
    const a = buildSpxCode(FUTURE, "CALL", 8100);
    const c = buildSpxCode(FUTURE, "CALL", 8150);
    let complete = true;
    const b = bot((codes) => Promise.resolve(
      codes.filter((x) => complete || x !== c)
        .map((x) => ({ code: x, mid_price: x === a ? 26.4 : 19.25 })),
    ));
    await b.handleUpdate(update(`/watchcombo half ${FUTURE} +C8100 -C8150 10 below`));
    expect(last().toLowerCase()).toContain("watching");
    complete = false;
    await b.handleUpdate(update("/combo half"));
    expect(last()).toContain("incomplete");
    expect(last()).toContain("26.4"); // the priced leg still shows; only the total refuses
    expect(last()).toContain("—"); // and the missing one says so
  });

  it("counts a leg's quantity in the total and says it beside the sign (#351)", async () => {
    const a = buildSpxCode(FUTURE, "CALL", 8100);
    const c = buildSpxCode(FUTURE, "CALL", 8150);
    const b = bot(prices({ [a]: 26.4, [c]: 19.25 }));
    db.prepare(
      `insert into monitors (id, code, strike_date, option_type, strike, field, threshold,
         direction, compare, legs, enabled, triggered, created_at)
       values ('m', 'ratio', ?, 'CMB', 0, 'mid_price', 10, 'above', 'abs', ?, 1, 0, '2026-10-01 00:00:00.000000')`,
    ).run(FUTURE, toSqliteJson([
      { sign: 1, option_type: "CALL", strike: 8100 }, { sign: -1, option_type: "CALL", strike: 8150, qty: 2 },
    ]));
    await b.handleUpdate(update("/combo ratio"));
    expect(last()).toContain("\u22122");
    expect(last()).toContain("\u221212.1"); // 26.4 − 2 × 19.25
  });

  it("says so for a combo that does not exist", async () => {
    await bot().handleUpdate(update("/combo ghost"));
    expect(last()).toBe("No combo named 'ghost'.");
  });
});

describe("/monitors", () => {
  it("is a table, parsed as HTML, with short contract labels", async () => {
    const b = bot();
    await b.handleUpdate(update("/monitors"));
    expect(last().toLowerCase()).toContain("empty");

    await b.handleUpdate(update(`/watch ${FUTURE} PUT 6425 0.5`));
    await b.handleUpdate(update("/monitors"));
    const reply = last();
    expect(reply.startsWith("<pre>")).toBe(true);
    expect(reply.endsWith("</pre>")).toBe(true);
    expect(reply).toContain(`20${YYMMDD} P6425`); // not the full moomoo code, and the date whole
    expect(reply).toMatch(/ on<\/pre>$/); // its state, `on` since 2026-11-17
    expect(lastParams().parse_mode).toBe("HTML");
  });

  it("groups by expiry, then calls before puts", async () => {
    // so a condor's legs stay together instead of splitting across CALL and PUT blocks
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} PUT 6425 0.5`));
    await b.handleUpdate(update(`/watch ${FAR} CALL 8100 0.6`));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update("/monitors"));
    const reply = last();
    expect(reply.indexOf("C6500")).toBeLessThan(reply.indexOf("P6425"));
    expect(reply.indexOf("P6425")).toBeLessThan(reply.indexOf("C8100"));
  });

  it("shows the bell, and that a disabled monitor is off", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    const id = monitors()[0]!.id;
    db.prepare("update monitors set triggered = 1, last_value = 0.7123 where id = ?").run(id);
    await b.handleUpdate(update("/monitors"));
    expect(last()).toContain("🔔");
    expect(last()).toContain("0.712"); // three places for a delta

    db.prepare("update monitors set enabled = 0 where id = ?").run(id);
    await b.handleUpdate(update("/monitors"));
    expect(last()).toContain("off");
  });

  it("says each rule in the short form, in four columns, a price to the cent (#388)", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 30 mid_price`));
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 -4.05 signed below`));
    db.prepare("update monitors set last_value = 26.41235 where legs is null").run();
    db.prepare("update monitors set last_value = -3.05 where legs is not null").run();
    await b.handleUpdate(update("/monitors"));
    expect(last()).toBe(MONITORS_TABLE);
    for (const line of last().replace(/<\/?pre>/g, "").split("\n")) expect(line.length).toBeLessThanOrEqual(TABLE_WIDTH);
  });

  /** A contract cut in its middle: eight digits, a gap, and an ellipsis before its side and strike
   *  are whole — `20261218…7300`, `20261218 C7…`. The owner's decision of 2026-11-17: never. */
  const CUT_CONTRACT = /\d{4,8}…|\d{8} [CP]?\d*…/;

  it("writes every contract whole on the owner's book, a ringing one and a wide threshold beside it", async () => {
    // the live book of 2026-11-17: three spreads on a price rule, three contracts on Δ
    const b = bot();
    await b.handleUpdate(update(`/watchcombo 1218-6800 ${FUTURE} -P6800 +P6750 4.51`));
    await b.handleUpdate(update(`/watchcombo 1231_8100 ${FAR} -C8100 +C8150 5.01`));
    await b.handleUpdate(update(`/watchcombo 1231_8050 ${FAR} -C8050 +C8100 5.51`));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.1`));
    await b.handleUpdate(update(`/watch ${FUTURE} PUT 6700 0.16`));
    await b.handleUpdate(update(`/watch ${FUTURE} PUT 6800 0.2`));
    db.prepare("update monitors set last_value = -3.35 where legs is not null").run();
    db.prepare("update monitors set last_value = -0.121 where legs is null").run();
    await b.handleUpdate(update("/monitors"));
    const book = last();
    expect(book, book).not.toMatch(CUT_CONTRACT);
    for (const c of ["20261101 C8100", "20261101 P6700", "20261101 P6800"]) expect(book).toContain(`${c}  `);
    const widest = (t: string) => Math.max(...t.replace(/<\/?pre>/g, "").split("\n").map((l) => l.length));
    expect(widest(book)).toBeLessThanOrEqual(TABLE_WIDTH);
    // a four-digit price threshold and a ringing contract: the row runs wide, the contract stays whole
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 7300 4000 mid_price`));
    db.prepare("update monitors set triggered = 1 where code like '%P6800%'").run();
    await b.handleUpdate(update("/monitors"));
    expect(last(), last()).not.toMatch(CUT_CONTRACT);
    expect(last()).toContain("20261101 P6800  ");
    expect(last()).toContain("20261101 C7300  ");
  });

  it("writes every contract whole in every /monitors the door scenarios hold", () => {
    const dir = join(import.meta.dirname, "../../../../testdata/scenarios/bot");
    const replies = readdirSync(dir).filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as { expect: { reply: { text?: string } | null } })
      .map((sc) => sc.expect.reply?.text ?? "")
      .filter((t) => t.startsWith("<pre>contract"));
    expect(replies.length).toBeGreaterThan(2);
    for (const t of replies) expect(t, t).not.toMatch(CUT_CONTRACT);
  });

  it("shows an em dash for a monitor that has never been swept", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update("/monitors"));
    expect(last()).toContain("—");
  });
});

describe("the live tables", () => {
  const quoting = (fields: QuoteRecord): FakeProvider =>
    (codes) => Promise.resolve(codes.map((code) => ({ code, ...fields })));

  it("/quotes is a pure price view", async () => {
    const b = bot(quoting({
      name: "NAME", option_delta: 0.42, bid_price: 1.0, ask_price: 2.0, mid_price: 1.5,
    }));
    await b.handleUpdate(update("/quotes"));
    expect(last().toLowerCase()).toContain("empty");

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update("/quotes"));
    const reply = last();
    expect(reply.startsWith("<pre>")).toBe(true);
    expect(reply).toContain(`${YYMMDD} C6500`);
    expect(reply).toContain("1.5");
    expect(reply).toContain("1.0/2.0"); // Python's str(1.0), not "1"
    expect(reply).not.toContain("0.42"); // delta lives in /greeks
    expect(lastParams().parse_mode).toBe("HTML");
  });

  it("/greeks shows delta, gamma and theta at the places each needs", async () => {
    const b = bot(quoting({
      option_delta: 0.166096, option_gamma: 0.000124194, option_theta: -1.117809,
      option_implied_volatility: 22.012,
    }));
    await b.handleUpdate(update("/greeks"));
    expect(last().toLowerCase()).toContain("empty");

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.6`));
    await b.handleUpdate(update("/greeks"));
    const reply = last();
    expect(reply).toContain("0.166"); // delta, three places
    expect(reply).toContain("0.00012"); // gamma, five — three would show every gamma as 0.000
    expect(reply).toContain("\u22121.12"); // theta, two
    expect(reply).not.toContain("22.012"); // IV moved to /vol
    expect(lastParams().parse_mode).toBe("HTML");
  });

  it("/vol shows IV and vega", async () => {
    const b = bot(quoting({ option_implied_volatility: 22.012345, option_vega: 5.89497 }));
    await b.handleUpdate(update("/vol"));
    expect(last().toLowerCase()).toContain("empty");

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.6`));
    await b.handleUpdate(update("/vol"));
    expect(last()).toContain("22.012");
    expect(last()).not.toContain("22.012345");
    expect(last()).toContain("5.89");
  });

  it("/holdings says where each Position stands, which no other command can", async () => {
    // thirteen commands and every one about rules: there was no way to ask Telegram about the
    // thing with money in it. The figures come from holdings.ts, the same function the dashboard's
    // /positions/values asks — not a second definition of cost, P&L and the schedule.
    const b = bot(quoting({ mid_price: 1.5, option_contract_size: 100 }));
    await b.handleUpdate(update("/holdings"));
    expect(last().toLowerCase(), "and it says so rather than printing an empty table")
      .toContain("no holdings");

    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at,
                              opened_at, manage_notified_at)
       values (?, 'spread', null, ?, 1, 2.0, ?, '2026-08-01 00:00:00.000000', ?, null)`,
    ).run("p".repeat(32), FUTURE, toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8100 },
    ]), OPENED);

    await b.handleUpdate(update("/holdings"));
    const reply = last();
    expect(reply.startsWith("<pre>"), "a table reply is <pre> + HTML").toBe(true);
    expect(lastParams().parse_mode).toBe("HTML");
    expect(reply).toContain("spread");
    expect(reply).toContain("1.50");        // cost to close, from the mid
    expect(reply).toContain("50");          // P&L: (2.00 - 1.50) x 100
    expect(reply.split("\n")[0]!.length, "four columns inside forty characters")
      .toBeLessThanOrEqual(40);
  });

  it("/holdings reads its clock once: a reply begun in the session is not called closed (#380)", async () => {
    // 16:14:59 New York on Monday 9 November, and the Provider call takes long enough that the
    // clock reads 16:15:03 after it: the table is live, so no market-closed line goes under it
    const clock = [new Date("2026-11-09T21:14:59Z"), new Date("2026-11-09T21:15:03Z")];
    let reads = 0;
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at,
                              opened_at, manage_notified_at)
       values (?, 'spread', null, ?, 1, 2.0, ?, '2026-08-01 00:00:00.000000', ?, null)`,
    ).run("p".repeat(32), FUTURE, toSqliteJson([{ side: "short", option_type: "CALL", strike: 8100 }]), OPENED);
    const b = bot(quoting({ mid_price: 1.5, option_contract_size: 100 }), {},
      { now: () => clock[Math.min(reads++, 1)]! });
    await b.handleUpdate(update("/holdings"));
    expect(last()).toContain("1.50");
    expect(last()).not.toContain("market closed");
  });

  it("/holdings says a pace gap in words, never as a bare sign", async () => {
    // CONTEXT.md's Pace gap entry: said in words wherever it is shown, "because 'behind' is bad
    // while a positive P&L is good and a bare sign beside one invites reading the other". A
    // mutation sweep found this: swapping the words for a signed number broke nothing at all.
    const b = bot(quoting({ mid_price: 1.8, option_contract_size: 100 }));
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at,
                              opened_at, manage_notified_at)
       values (?, 'pacer', null, ?, 1, 2.0, ?, '2026-08-01 00:00:00.000000', ?, null)`,
    ).run("r".repeat(32), FUTURE, toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8100 },
    ]), OPENED);

    await b.handleUpdate(update("/holdings"));
    // opened at 45 DTE, now 30: on-pace is 2.00 x sqrt(30/45) = 1.63, and 1.80 costs more.
    // The word and the figure asserted TOGETHER: the holding was first named "behindOne", so
    // "behind" appeared in the name column and the assertion could not fail.
    expect(last()).toContain("behind 0.17");
  });

  it("/holdings names a Level it has reached, in place of the pace", async () => {
    // a Target is reached or not reached (CONTEXT.md: Level), and reaching one is the thing worth
    // saying — the pace gap is what it says when no Level has been
    const b = bot(quoting({ mid_price: 0.5, option_contract_size: 100 }));
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at,
                              opened_at, manage_notified_at)
       values (?, 'atTarget', null, ?, 1, 2.0, ?, '2026-08-01 00:00:00.000000', ?, null)`,
    ).run("q".repeat(32), FUTURE, toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8100 },
    ]), OPENED);

    await b.handleUpdate(update("/holdings"));
    // 0.50 is exactly half of a 2.00 credit, which is the Target
    expect(last()).toContain("TARGET");
  });

  it("shows an em dash per missing field rather than failing the table", async () => {
    const b = bot(quoting({}));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.6`));
    for (const command of ["/quotes", "/greeks", "/vol"]) {
      await b.handleUpdate(update(command));
      expect(last(), command).toContain("—");
      expect(last().startsWith("<pre>"), command).toBe(true);
    }
  });

  it("says what failed when OpenD does, rather than nothing", async () => {
    const b = bot(() => Promise.reject(new Error("Client connection failed!")));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 8100 0.6`)); // refused, but try anyway
    db.prepare(
      `insert into monitors (id, code, strike_date, option_type, strike, field, threshold,
         direction, compare, enabled, triggered, created_at)
       values ('m', 'US.SPXW261101C8100000', ?, 'CALL', 8100, 'option_delta', 0.6, 'above', 'abs', 1, 0,
         '2026-10-01 00:00:00.000000')`,
    ).run(FUTURE);
    for (const [command, label] of [["/quotes", "Quotes"], ["/greeks", "Greeks"], ["/vol", "Vol"]]) {
      await b.handleUpdate(update(command!));
      expect(last(), command).toBe(`${label} failed: Client connection failed!`);
      expect(lastParams().parse_mode, command).toBeUndefined(); // a plain reply, not HTML
    }
  });
});

describe("/threshold", () => {
  it("finds a monitor by combo name or by short contract", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo sep-condor ${FUTURE} +C8100 -C8150 10 below`));
    await b.handleUpdate(update("/threshold sep-condor 25"));
    // said back as the combo's rule: a spread's value, not a contract's mid (#388)
    expect(last()).toBe("sep-condor: alarm when |value| ≤ 25.00");
    expect(monitors().find((m) => m.code === "sep-condor")!.threshold).toBe(25);

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update(`/threshold ${YYMMDD} C6500 0.5`));
    expect(last()).toContain("0.5");
    expect(monitors().find((m) => m.code !== "sep-condor")!.threshold).toBe(0.5);
  });

  it("says so when nothing matches, and refuses a value it cannot read", async () => {
    const b = bot();
    await b.handleUpdate(update("/threshold ghost 1"));
    expect(last().toLowerCase()).toContain("no monitor");
    await b.handleUpdate(update("/threshold ghost lots"));
    expect(last().toLowerCase()).toContain("usage");
    await b.handleUpdate(update("/threshold"));
    expect(last().toLowerCase()).toContain("usage");
  });

  it("refuses zero for a signed monitor, and leaves it unchanged", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo bear-cs ${FUTURE} -C8100 +C8150 -4.05 signed below`));
    await b.handleUpdate(update("/threshold bear-cs -5"));
    expect(monitors()[0]!.threshold).toBe(-5);
    await b.handleUpdate(update("/threshold bear-cs 0"));
    expect(last().toLowerCase()).toContain("signed");
    expect(monitors()[0]!.threshold).toBe(-5);
  });

  it("refuses a non-positive value for an abs monitor, and leaves it unchanged", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update(`/threshold ${YYMMDD} C6500 0`));
    expect(last().toLowerCase()).toContain("positive");
    expect(monitors()[0]!.threshold).toBe(0.6);
  });

  it("refuses to guess between two matches, listing each by id prefix and short form (#501)", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.7`));
    await b.handleUpdate(update(`/threshold ${YYMMDD} C6500 0.5`));
    // made at one instant, so listed by id
    const [a, z] = monitors().sort((x, y) => (x.id < y.id ? -1 : 1));
    const words = (m: { threshold: number }) => `|Δ| ≥ ${m.threshold.toFixed(2)}`;
    expect(last()).toBe(`Ambiguous — matches: ${a!.id.slice(0, 8)} ${words(a!)}, ${z!.id.slice(0, 8)} ${words(z!)}`);
    expect(monitors().map((m) => m.threshold).sort()).toEqual([0.6, 0.7]);
    // ...and the id prefix names one
    const seventy = monitors().find((m) => m.threshold === 0.7)!;
    await b.handleUpdate(update(`/threshold ${seventy.id.slice(0, 8)} 0.5`));
    expect(monitors().map((m) => m.threshold).sort()).toEqual([0.5, 0.6]);
    // onto an exact copy of the other, refused
    await b.handleUpdate(update(`/threshold ${seventy.id.slice(0, 8)} 0.6`));
    expect(last()).toBe(`Already watching ${seventy.code} (option_delta): |Δ| ≥ 0.60.`);
    expect(monitors().map((m) => m.threshold).sort()).toEqual([0.5, 0.6]);
  });
});

describe("/rename", () => {
  it("renames a combo and keeps its state", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo old-name ${FUTURE} +C8100 -C8150 10 below`));
    const id = monitors()[0]!.id;
    db.prepare("update monitors set triggered = 1, last_value = 7.15 where id = ?").run(id);

    await b.handleUpdate(update("/rename old-name new-name"));
    expect(last()).toContain("new-name");
    const m = db.prepare("select * from monitors where id = ?").get(id) as
      { code: string; triggered: number; last_value: number };
    expect(m.code).toBe("new-name");
    expect(m.triggered).toBe(1); // recreating it would have lost this
    expect(m.last_value).toBe(7.15);
  });

  it("moves every rule of the combo together (#501)", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo old-name ${FUTURE} +C8100 -C8150 10 below`));
    await b.handleUpdate(update(`/watchcombo old-name ${FUTURE} +C8100 -C8150 4`));
    await b.handleUpdate(update("/rename old-name new-name"));
    expect(last()).toBe("Renamed old-name → new-name (alarm state and history kept).");
    expect(monitors().map((m) => m.code)).toEqual(["new-name", "new-name"]);
  });

  it("refuses a name of other legs, an exact copy, a combo that is not there, and bad arguments", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watchcombo a ${FUTURE} +C8100 -C8150 10 below`));
    await b.handleUpdate(update(`/watchcombo c ${FUTURE} +C8200 -C8250 10 below`));
    await b.handleUpdate(update("/rename c a"));
    expect(last()).toBe("'a' already names a combo with other legs.");
    // the same legs under the name are a second rule on one spread; the same rule is a copy
    await b.handleUpdate(update(`/watchcombo d ${FUTURE} +C8100 -C8150 10 below`));
    await b.handleUpdate(update("/rename d a"));
    expect(last()).toBe("Already watching a (mid_price): |value| ≤ 10.00.");
    expect(monitors().map((m) => m.code).sort()).toEqual(["a", "c", "d"]);
    await b.handleUpdate(update("/rename ghost whatever"));
    expect(last().toLowerCase()).toContain("no combo");
    await b.handleUpdate(update("/rename only-one"));
    expect(last().toLowerCase()).toContain("usage");
  });

  it("refuses a single-leg monitor, whose code is its contract", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    const code = monitors()[0]!.code;
    await b.handleUpdate(update(`/rename ${code} something`));
    expect(last().toLowerCase()).toContain("no combo");
  });
});

describe("/unwatch", () => {
  it("finds a monitor by short label, full code, or id prefix", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update(`/unwatch ${YYMMDD} C6500`));
    expect(last().toLowerCase()).toContain("removed");
    expect(monitors()).toEqual([]);

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    const code = monitors()[0]!.code;
    await b.handleUpdate(update(`/unwatch ${code}`));
    expect(monitors()).toEqual([]);

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update(`/unwatch ${monitors()[0]!.id.slice(0, 8)}`));
    expect(monitors()).toEqual([]);
  });

  it("says so when nothing matches, and refuses to guess between two", async () => {
    const b = bot();
    await b.handleUpdate(update("/unwatch nothere"));
    expect(last().toLowerCase()).toContain("no monitor");
    await b.handleUpdate(update("/unwatch"));
    expect(last().toLowerCase()).toContain("usage");

    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.7 mid_price`));
    await b.handleUpdate(update(`/unwatch ${YYMMDD} C6500`));
    const [a, z] = monitors().sort((x, y) => (x.id < y.id ? -1 : 1));
    const words = (m: { field: string; threshold: number }) =>
      m.field === "mid_price" ? `|value| ≥ ${m.threshold.toFixed(2)}` : `|Δ| ≥ ${m.threshold.toFixed(2)}`;
    expect(last()).toBe(`Ambiguous — matches: ${a!.id.slice(0, 8)} ${words(a!)}, ${z!.id.slice(0, 8)} ${words(z!)}`);
    expect(monitors()).toHaveLength(2);
  });

  it("refuses a holding's rule, names the holding and points to the page (#553)", async () => {
    const b = bot();
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values (?, 'held', 'credit_spread', ?, 1, 2.0, ?, '2026-10-01 00:00:00.000000')`,
    ).run("p".repeat(32), FUTURE, toSqliteJson([{ side: "short", option_type: "CALL", strike: 6500 }]));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    const id = monitors()[0]!.id;
    expect(db.prepare("select count(*) n from monitor_positions").get()).toMatchObject({ n: 1 });

    await b.handleUpdate(update(`/unwatch ${id.slice(0, 8)}`));
    expect(last()).toBe("This rule watches the holding 'held': it was not deleted. "
      + "A holding's rule is deleted on the page.");
    expect(monitors().map((m) => m.id)).toEqual([id]);
    expect(db.prepare("select count(*) n from monitor_positions").get()).toMatchObject({ n: 1 });
  });

  it("takes the links with it where only a closed holding is left on the rule, and leaves the holding", async () => {
    // the links go first or the foreign key refuses the delete (#70). A close leaves no link, so this
    // is a row from some other hand; a Position is a holding, and stays whatever watches it.
    const b = bot();
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values (?, 'held', 'credit_spread', ?, 1, 2.0, ?, '2026-10-01 00:00:00.000000')`,
    ).run("p".repeat(32), FUTURE, toSqliteJson([{ side: "short", option_type: "CALL", strike: 6500 }]));
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    db.prepare("update positions set closed_on = '2026-10-01'").run();

    await b.handleUpdate(update(`/unwatch ${monitors()[0]!.id.slice(0, 8)}`));
    expect(last().toLowerCase()).toContain("removed");
    expect(db.prepare("select count(*) n from monitor_positions").get()).toMatchObject({ n: 0 });
    expect(db.prepare("select name from positions").get()).toMatchObject({ name: "held" });
  });

  it("asks who is using the rule inside the delete's own transaction (#553)", async () => {
    // the rule becomes a holding's after the bot has found it and before its transaction begins
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    const id = monitors()[0]!.id;
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values (?, 'held', 'credit_spread', ?, 1, 2.0, ?, '2026-10-01 00:00:00.000000')`,
    ).run("p".repeat(32), FUTURE, toSqliteJson([{ side: "short", option_type: "CALL", strike: 6500 }]));
    const exec = db.exec.bind(db);
    let taken = 0;
    const spy = vi.spyOn(db, "exec").mockImplementation((sql) => {
      if (sql === "BEGIN" && taken++ === 0) {
        db.prepare("insert into monitor_positions (monitor_id, position_id) values (?, ?)").run(id, "p".repeat(32));
      }
      exec(sql);
    });
    await b.handleUpdate(update(`/unwatch ${id.slice(0, 8)}`));
    spy.mockRestore();

    expect(taken).toBe(1);
    expect(last()).toContain("watches the holding 'held': it was not deleted");
    expect(monitors()).toHaveLength(1);
    expect(db.prepare("select count(*) n from monitor_positions").get()).toMatchObject({ n: 1 });
  });
});

describe("linking, which the Python's bot does not do", () => {
  it("attaches a monitor created from the phone to the position holding its contract", async () => {
    // The Python's /watch writes the Monitor and nothing else, so a monitor created from the phone has
    // no entry and no P&L while the same monitor created from the dashboard has both. The linkage is a
    // lookup rather than a guess (see positionsHolding), so there is no reason the two doors should
    // differ. A deliberate correction, recorded in ADR 0009.
    const b = bot();
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values (?, 'spread', 'credit_spread', ?, 1, 2.5, ?, '2026-10-01 00:00:00.000000')`,
    ).run("p".repeat(32), FUTURE, toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8100 },
      { side: "long", option_type: "CALL", strike: 8150 },
    ]));

    await b.handleUpdate(update(`/watchcombo spread ${FUTURE} +C8100 -C8150 10 below`));
    const row = db.prepare("select scope from monitors").get() as { scope: string | null };
    expect(row.scope).toBe("all"); // the rule covers the holding exactly
    expect(db.prepare("select count(*) n from monitor_positions").get()).toMatchObject({ n: 1 });
  });

  it("links nothing when no position holds the contract", async () => {
    const b = bot();
    await b.handleUpdate(update(`/watch ${FUTURE} CALL 6500 0.6`));
    expect(db.prepare("select count(*) n from monitor_positions").get()).toMatchObject({ n: 0 });
    expect((db.prepare("select scope from monitors").get() as { scope: null }).scope).toBeNull();
  });
});

describe("/snapshot", () => {
  it("shows the fields that matter, at the places they deserve", async () => {
    const b = bot((codes) => Promise.resolve([{
      code: codes[0]!, name: "SPXW TEST", option_delta: 0.512345,
      option_implied_volatility: 21.45678, bid_price: 1.0, ask_price: 2.0,
    }]));
    await b.handleUpdate(update(`/snapshot ${FUTURE} CALL 6500`));
    const reply = last();
    // the contract as the owner reads it everywhere, never the provider's name for it (2026-11-17)
    expect(reply).toMatch(/^20\d{6} C6500\n/);
    expect(reply).not.toContain("SPXW TEST");
    expect(reply).toContain("option_delta: 0.512");
    expect(reply).not.toContain("0.512345");
    expect(reply).toContain("option_implied_volatility: 21.457");
    expect(reply).not.toContain("21.45678");
    expect(reply).toContain("bid_price: 1.0"); // Python's str(1.0)
    expect(lastParams().parse_mode).toBeUndefined();
  });

  it("says so when there is no data, and when the arguments are wrong", async () => {
    const b = bot(() => Promise.resolve([]));
    await b.handleUpdate(update(`/snapshot ${FUTURE} CALL 6500`));
    expect(last()).toMatch(/^No data for US\.SPXW/);
    for (const text of ["/snapshot", `/snapshot ${FUTURE} SIDEWAYS 6500`, "/snapshot 18-12-2026 CALL 6500"]) {
      await b.handleUpdate(update(text));
      expect(last().toLowerCase(), text).toContain("usage");
    }
  });

  it("says what failed when OpenD does", async () => {
    const b = bot(() => Promise.reject(new Error("Client connection failed!")));
    await b.handleUpdate(update(`/snapshot ${FUTURE} CALL 6500`));
    expect(last()).toBe("Snapshot failed: Client connection failed!");
  });
});

describe("/health", () => {
  it("reports the sweep, in the display zone", async () => {
    const b = bot(echo, { displayTz: "Asia/Singapore" }, {
      sweeper: {
        lastSweepAt: () => new Date("2026-08-10T03:35:00Z"),
        lastFetchAt: () => null,
        lastFetchOk: () => null,
        lastSweepOk: () => true,
        consecutiveFailures: () => 0,
        alarmState: () => ({ label: "active", bad: false }),
      },
    });
    await b.handleUpdate(update("/health"));
    expect(last()).toBe("Service is up.\nalarms: active — last sweep Mon 20260810 11:35 +08");
  });

  it("says only that it is up when nothing else is wired", async () => {
    await bot().handleUpdate(update("/health"));
    expect(last()).toBe("Service is up.");
  });

  it("leaves out the sweep time before the first sweep", async () => {
    const b = bot(echo, {}, {
      sweeper: {
        lastSweepAt: () => null, lastFetchAt: () => null, lastFetchOk: () => null,
        lastSweepOk: () => true,
        consecutiveFailures: () => 0, alarmState: () => ({ label: "starting", bad: false }),
      },
    });
    await b.handleUpdate(update("/health"));
    expect(last()).toBe("Service is up.\nalarms: starting");
  });
});

describe("/help", () => {
  it("is plain text, never parsed as HTML", async () => {
    // a plain reply containing "<0.6" would lose it to a tag
    await bot().handleUpdate(update("/help"));
    expect(lastParams().parse_mode).toBeUndefined();
    expect(last()).toContain("/watchcombo");
  });
});

describe("the command menu", () => {
  it("publishes every command, each with a description", async () => {
    await bot().start();
    const call = calls.find(([method]) => method === "setMyCommands")!;
    const published = JSON.parse(call[1].commands!) as { command: string; description: string }[];
    expect(published.map((c) => c.command)).toEqual([
      // holdings leads: it is the only one about the thing with money in it, and every other
      // command here is about a rule
      "holdings",
      "monitors", "quotes", "greeks", "vol", "watch", "watchcombo", "unwatch", "combo",
      "threshold", "rename", "snapshot", "health", "help",
    ]);
    expect(published.every((c) => c.description.length > 0)).toBe(true);
  });

  it("drains the backlog so a restart does not replay old commands", async () => {
    // an /unwatch sent while the service was down would otherwise be obeyed as if it were new
    const b = new TelegramBot({
      db,
      settings: settingsFor({ telegramBotToken: "t", telegramChatId: "42" }),
      api: async (method, params) => {
        calls.push([method, params]);
        if (method === "getUpdates" && params.offset === "-1") return [{ update_id: 77 }];
        return [];
      },
      fetchQuotes: fakeFetcher(echo),
      now: () => NOW,
    });
    await b.start();
    expect(b.nextOffset()).toBe(78); // one past the drained update
  });

  it("starts from nothing when there is no backlog", async () => {
    const b = bot();
    await b.start();
    expect(b.nextOffset()).toBe(0);
  });

  it("starts anyway when the menu or the drain fails", async () => {
    // neither is worth refusing to run for: the owner can still type a command they remember
    const b = new TelegramBot({
      db,
      settings: settingsFor({ telegramBotToken: "t", telegramChatId: "42" }),
      api: () => Promise.reject(new Error("telegram is down")),
      fetchQuotes: fakeFetcher(echo),
      now: () => NOW,
    });
    await expect(b.start()).resolves.toBeUndefined();
  });
});
