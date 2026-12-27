/** `hydrate.ts`: a stored row into the shapes the domain works in, and REFUSED when it is not one.
 *
 *  Refused rather than cast (#266): a cast handed a leg with no sign to the maths, which swept it
 *  with a NaN where the sign should be, while the Python port's models refused the same row and
 *  quarantined it — two backends acting differently on one database file, with every gate green.
 *  What is refused is what the domain's TYPES say, and any stored value a reply, a figure or the sweep
 *  could not use (its dates and times, a figure past `limits.ts`, a quantity past counting: #422, #572,
 *  #574); each refusal names the row and the field, in words the Python's `hydrate.py` repeats exactly. The callers' guards turn a refusal
 *  into the quarantine of one rule, or the gap of one holding (`engine/sweeper.ts`).
 */
import { describe, expect, it } from "vitest";

import type { MonitorRow, PositionRow } from "./db/rows.ts";
import { toMonitor, toPosition } from "./hydrate.ts";

const COMBO_LEGS = [
  { sign: 1, option_type: "CALL", strike: 8100 },
  { sign: -1, option_type: "CALL", strike: 8150 },
];
const HELD_LEGS = [
  { side: "short", option_type: "CALL", strike: 8100 },
  { side: "long", option_type: "CALL", strike: 8150 },
];

function storedMonitor(over: Record<string, unknown> = {}): MonitorRow {
  return {
    id: "mon-1", code: "dec-wing", strike_date: "2026-12-18", option_type: "CMB", strike: 0,
    field: "mid_price", threshold: 9.5, direction: "below", compare: "signed",
    legs: JSON.stringify(COMBO_LEGS), scope: "all", enabled: 1, disabled_reason: null, triggered: 0,
    last_value: null, last_checked_at: null, last_alarm_at: null,
    created_at: "2026-11-08 00:00:00.000000",
    ...over,
  } as unknown as MonitorRow;
}

function storedPosition(over: Record<string, unknown> = {}): PositionRow {
  return {
    id: "pos-1", name: "dec-condor", strategy: "iron_condor", strike_date: "2026-12-18",
    contracts: 2, entry: 6.4, legs: JSON.stringify(HELD_LEGS),
    created_at: "2026-11-08 00:00:00.000000", opened_at: "2026-10-12", manage_notified_at: null,
    closed_on: null, exit: null, qty_corrected_at: null, target_notified_at: null,
    ...over,
  } as unknown as PositionRow;
}

const BLOB = new Uint8Array([1, 2]);

describe("a monitor", () => {
  it("reaches the domain with its legs parsed, and nothing the domain does not hold", () => {
    const legs = [{ ...COMBO_LEGS[0], note: "mine" }, COMBO_LEGS[1]];
    expect(toMonitor(storedMonitor({ legs: JSON.stringify(legs) }))).toStrictEqual({
      id: "mon-1", code: "dec-wing", strike_date: "2026-12-18", option_type: "CMB", strike: 0,
      field: "mid_price", threshold: 9.5, direction: "below", compare: "signed", legs: COMBO_LEGS,
    });
  });

  it("with no legs stored, or an empty list, is a single-leg rule", () => {
    expect(toMonitor(storedMonitor({ legs: null })).legs).toBeNull();
    expect(toMonitor(storedMonitor({ legs: "null" })).legs).toBeNull();
    expect(toMonitor(storedMonitor({ legs: "[]" })).legs).toEqual([]);
  });

  it("reads a sign written as 1.0 as the 1 it is", () => {
    const legs = '[{"sign":1.0,"option_type":"CALL","strike":8100},{"sign":-1.0,"option_type":"PUT","strike":6400.5}]';
    expect(toMonitor(storedMonitor({ legs })).legs).toEqual([
      { sign: 1, option_type: "CALL", strike: 8100 },
      { sign: -1, option_type: "PUT", strike: 6400.5 },
    ]);
  });

  it("whose legs are not JSON cannot be read, in words of its own and with the parser's as the cause", () => {
    // V8's words would be the TypeScript's alone, and /positions/values answers with them
    let thrown: unknown;
    try {
      toMonitor(storedMonitor({ legs: "{not json" }));
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toEqual(new Error("monitor dec-wing cannot be read: legs must be JSON"));
    expect((thrown as Error).cause).toBeInstanceOf(SyntaxError);
  });

  it.each([
    ["legs that are empty text", { legs: "" }, "legs must be JSON"],
    ["legs with a NaN in them", { legs: '[{"sign":1,"option_type":"CALL","strike":NaN}]' },
      "legs must be JSON"],
    // the column's affinity is NUMERIC, so a number is what SQLite hands back for legs of '5'
    ["legs stored as a number", { legs: 5 }, "legs must be a list"],
    ["legs stored as an infinite number", { legs: Infinity }, "legs must be JSON"],
    ["legs stored as bytes", { legs: BLOB }, "legs must be JSON"],
    ["legs stored as one byte, which String() would make JSON of", { legs: new Uint8Array([5]) },
      "legs must be JSON"],
    ["legs stored as bytes that are JSON", { legs: new TextEncoder().encode("[]") },
      "legs must be JSON"],
    ["a leg with no sign", { legs: '[{"option_type":"CALL","strike":8100}]' },
      "legs[0].sign must be 1 or -1"],
    ["a sign in quotes", { legs: '[{"sign":1,"option_type":"CALL","strike":8100},{"sign":"-1","option_type":"CALL","strike":8150}]' },
      "legs[1].sign must be 1 or -1"],
    ["a sign of true", { legs: '[{"sign":true,"option_type":"CALL","strike":8100}]' },
      "legs[0].sign must be 1 or -1"],
    ["a sign of 2", { legs: '[{"sign":2,"option_type":"CALL","strike":8100}]' },
      "legs[0].sign must be 1 or -1"],
    ["a lower-case type", { legs: '[{"sign":1,"option_type":"call","strike":8100}]' },
      'legs[0].option_type must be "CALL" or "PUT"'],
    ["a strike in quotes", { legs: '[{"sign":1,"option_type":"CALL","strike":"8100"}]' },
      "legs[0].strike must be a number"],
    ["a leg that is no object", { legs: "[null]" }, "legs[0] must be an object"],
    ["a leg that is a list", { legs: "[[1,\"CALL\",8100]]" }, "legs[0] must be an object"],
    ["legs that are no list", { legs: '{"sign":1}' }, "legs must be a list"],
    ["legs that are a number", { legs: "5" }, "legs must be a list"],
    ["a strike that is text", { strike: "abc" }, "strike must be a number"],
    ["a threshold that is missing", { threshold: null }, "threshold must be a number"],
    ["a direction that is bytes", { direction: BLOB }, "direction must be text"],
    // #574: each of these passed here, and failed every rule's price or the whole list afterwards
    ["a strike date that is no date", { strike_date: "garbage" }, "strike_date must be a date"],
    ["a strike date that never was", { strike_date: "2026-02-30" }, "strike_date must be a date"],
    ["a strike past the limit", { strike: 1000000.5 }, "strike must be between -1000000 and 1000000"],
    ["an infinite threshold", { threshold: Infinity }, "threshold must be between -1000000 and 1000000"],
    ["a threshold past the limit", { threshold: 1000000.5 }, "threshold must be between -1000000 and 1000000"],
    ["a threshold past it below zero", { threshold: -1000000.5 }, "threshold must be between -1000000 and 1000000"],
    ["a leg's infinite strike", { legs: '[{"sign":1,"option_type":"CALL","strike":1e999}]' },
      "legs[0].strike must be between -1000000 and 1000000"],
    ["a leg's strike past the limit", { legs: '[{"sign":1,"option_type":"CALL","strike":1000000.5}]' },
      "legs[0].strike must be between -1000000 and 1000000"],
    ["a scope that is bytes", { scope: BLOB }, "scope must be text or null"],
    ["a created time that is no time", { created_at: "garbage" }, "created_at must be a time"],
    ["a created time that is missing", { created_at: null }, "created_at must be a time"],
    ["a created time that is a number", { created_at: 20261108 }, "created_at must be a time"],
    ["a last alarm that is no time", { last_alarm_at: "garbage" }, "last_alarm_at must be a time or null"],
  ])("refuses %s, naming the rule and the field", (_, over, why) => {
    expect(() => toMonitor(storedMonitor(over))).toThrow(
      new Error(`monitor dec-wing cannot be read: ${why}`),
    );
  });

  it.each(['[{"option_type":"CALL","strike":8100}]', "{not json"])(
    "refuses the first fault in field order, so both backends name the same one (legs %s)",
    (legs) => {
      expect(() => toMonitor(storedMonitor({ strike: "abc", legs }))).toThrow(
        new Error("monitor dec-wing cannot be read: strike must be a number"),
      );
    },
  );

  it.each([1000000, -1000000])("reads a strike and a threshold of exactly %d, the most there may be (#574)", (most) => {
    const legs = [{ sign: 1, option_type: "CALL", strike: most }];
    const read = toMonitor(storedMonitor({ strike: most, threshold: most, legs: JSON.stringify(legs) }));
    expect([read.strike, read.threshold, read.legs]).toEqual([most, most, legs]);
  });

  it("reads one whose last figure and last check could not be sent: every sweep writes both again (#574)", () => {
    const read = toMonitor(storedMonitor({ last_value: Infinity, last_checked_at: "garbage" }));
    expect(read.code).toBe("dec-wing");
  });

  it("refuses a code that is not text without naming the rule by it", () => {
    expect(() => toMonitor(storedMonitor({ code: BLOB }))).toThrow(
      new Error("a monitor cannot be read: code must be text"),
    );
  });
});

describe("a position", () => {
  it("reaches the domain with its legs parsed and its Opened", () => {
    const legs = [{ ...HELD_LEGS[0], filled_at: 6.45 }, HELD_LEGS[1]];
    expect(toPosition(storedPosition({ legs: JSON.stringify(legs) }))).toStrictEqual({
      id: "pos-1", name: "dec-condor", strategy: "iron_condor", opened_at: "2026-10-12",
      strike_date: "2026-12-18", contracts: 2, entry: 6.4, legs: HELD_LEGS,
    });
  });

  it("keeps an unknown entry, strategy and Opened unknown", () => {
    const p = toPosition(storedPosition({ entry: null, strategy: null, opened_at: null }));
    expect([p.entry, p.strategy, p.opened_at]).toEqual([null, null, null]);
  });

  it("with an empty list of legs holds nothing rather than failing", () => {
    expect(toPosition(storedPosition({ legs: "[]" })).legs).toEqual([]);
  });

  it("reads no contracts, and a Closed or a corrected time that is no date (#574)", () => {
    const p = toPosition(storedPosition({ contracts: 0, closed_on: "garbage", qty_corrected_at: "garbage" }));
    expect(p.contracts).toBe(0);
  });

  it("reads a leg's quantity where one is stored, and none where none is (#351)", () => {
    const legs = [{ ...HELD_LEGS[0], qty: 2 }, HELD_LEGS[1]];
    expect(toPosition(storedPosition({ legs: JSON.stringify(legs) })).legs).toEqual(legs);
    const signs = [COMBO_LEGS[0], { ...COMBO_LEGS[1], qty: 2 }];
    expect(toMonitor(storedMonitor({ legs: JSON.stringify(signs) })).legs).toEqual(signs);
    expect(() => toMonitor(storedMonitor({ legs: JSON.stringify([{ ...COMBO_LEGS[0], qty: -1 }]) }))).toThrow(
      new Error("monitor dec-wing cannot be read: legs[0].qty must be a whole number, 1 or more"),
    );
  });

  it("whose legs are not JSON cannot be read", () => {
    expect(() => toPosition(storedPosition({ legs: "{not json" }))).toThrow(
      new Error("position dec-condor cannot be read: legs must be JSON"),
    );
  });

  it.each([
    ["a side of sold", { legs: '[{"side":"sold","option_type":"CALL","strike":8100}]' },
      'legs[0].side must be "short" or "long"'],
    ["a leg with no strike", { legs: '[{"side":"short","option_type":"CALL","strike":8100},{"side":"long","option_type":"PUT"}]' },
      "legs[1].strike must be a number"],
    ["a leg with no type", { legs: '[{"side":"long","strike":8100}]' },
      'legs[0].option_type must be "CALL" or "PUT"'],
    ["legs that are no list", { legs: '"short"' }, "legs must be a list"],
    ["a quantity of none", { legs: '[{"side":"short","option_type":"CALL","strike":8100,"qty":0}]' },
      "legs[0].qty must be a whole number, 1 or more"],
    ["half a quantity", { legs: '[{"side":"short","option_type":"CALL","strike":8100,"qty":1.5}]' },
      "legs[0].qty must be a whole number, 1 or more"],
    ["a quantity as text", { legs: '[{"side":"short","option_type":"CALL","strike":8100,"qty":"2"}]' },
      "legs[0].qty must be a whole number, 1 or more"],
    ["half a contract", { contracts: 2.5 }, "contracts must be a whole number"],
    ["contracts as text", { contracts: "2" }, "contracts must be a whole number"],
    ["an entry as text", { entry: "6.4" }, "entry must be a number or null"],
    ["a strategy that is bytes", { strategy: BLOB }, "strategy must be text or null"],
    ["an Opened that is a number", { opened_at: 20261012 }, "opened_at must be text or null"],
    ["a strike date that is missing", { strike_date: null }, "strike_date must be a date"],
    // #422's review: an expiry that is no date cannot be valued, and failed the whole book later
    ["a strike date that is no date", { strike_date: "garbage" }, "strike_date must be a date"],
    ["a strike date that never was", { strike_date: "2026-02-30" }, "strike_date must be a date"],
    // #572: each of these passed here and failed the whole book afterwards, as another's fault
    ["an Opened that is no date", { opened_at: "garbage" }, "opened_at must be a date or null"],
    ["an Opened that is empty text", { opened_at: "" }, "opened_at must be a date or null"],
    ["an Opened that never was", { opened_at: "2026-02-30" }, "opened_at must be a date or null"],
    ["an infinite entry", { entry: Infinity }, "entry must be a finite number or null"],
    ["an infinite debit", { entry: -Infinity }, "entry must be a finite number or null"],
    ["a quantity past counting", { legs: '[{"side":"short","option_type":"CALL","strike":8100,"qty":1e300}]' },
      "legs[0].qty must be at most 9007199254740991"],
    ["a quantity one past the last safe integer",
      { legs: '[{"side":"short","option_type":"CALL","strike":8100,"qty":9007199254740992}]' },
      "legs[0].qty must be at most 9007199254740991"],
    // #574: null legs held nothing here, and failed the reply that lists them; the column is NOT NULL,
    // so the SQL null is a hand edit's alone
    ["legs that are null", { legs: null }, "legs must be a list"],
    ["legs that are JSON's null", { legs: "null" }, "legs must be a list"],
    ["contracts past the limit", { contracts: 1000001 }, "contracts must be between -1000000 and 1000000"],
    ["contracts past it below zero", { contracts: -1000001 }, "contracts must be between -1000000 and 1000000"],
    ["contracts no double counts", { contracts: 1e18 }, "contracts must be between -1000000 and 1000000"],
    ["an entry past the limit", { entry: 1000000.5 }, "entry must be between -1000000 and 1000000"],
    ["a debit past the limit", { entry: -1000000.5 }, "entry must be between -1000000 and 1000000"],
    ["a leg's infinite strike", { legs: '[{"side":"short","option_type":"CALL","strike":1e999}]' },
      "legs[0].strike must be between -1000000 and 1000000"],
    ["a leg's strike past the limit", { legs: '[{"side":"short","option_type":"CALL","strike":-1000000.5}]' },
      "legs[0].strike must be between -1000000 and 1000000"],
    ["a created time that is no time", { created_at: "garbage" }, "created_at must be a time"],
    ["a created time that is a date alone", { created_at: "2026-11-08" }, "created_at must be a time"],
    ["a created time that never was", { created_at: "2026-02-30 00:00:00.000000" }, "created_at must be a time"],
    ["a created time with no such hour", { created_at: "2026-11-08 24:00:00.000000" }, "created_at must be a time"],
    ["a created time with no such minute", { created_at: "2026-11-08 10:60:00.000000" }, "created_at must be a time"],
    ["a created time at the calendar's end", { created_at: "9999-12-31 23:00:00.000000" }, "created_at must be a time"],
    ["a created time at the calendar's start", { created_at: "0001-01-01 00:00:00.000000" }, "created_at must be a time"],
    ["a created time in no year", { created_at: "0000-06-01 00:00:00.000000" }, "created_at must be a time"],
    ["an exit as text", { exit: "abc" }, "exit must be a number or null"],
    ["an infinite exit", { exit: Infinity }, "exit must be a finite number or null"],
    ["an exit past the limit", { exit: 1000000.5 }, "exit must be between -1000000 and 1000000"],
    ["a Closed that is a number", { closed_on: 20261108 }, "closed_on must be text or null"],
  ])("refuses %s, naming the holding and the field", (_, over, why) => {
    expect(() => toPosition(storedPosition(over))).toThrow(
      new Error(`position dec-condor cannot be read: ${why}`),
    );
  });

  it("reads an Opened written either way the domain reads a date, as it is stored", () => {
    expect(toPosition(storedPosition({ opened_at: "20261012" })).opened_at).toBe("20261012");
  });

  it.each([1000000, -1000000])("reads an entry, an exit, contracts and a strike of exactly %d (#574)", (most) => {
    const legs = [{ side: "short", option_type: "CALL", strike: most }];
    const p = toPosition(storedPosition({
      contracts: most, entry: most, exit: most, closed_on: "2026-11-08", legs: JSON.stringify(legs),
    }));
    expect([p.contracts, p.entry, p.legs]).toEqual([most, most, legs]);
  });

  it.each(["2026-11-08T10:00:00", "2026-11-08 10:00:00.5", "0001-01-02 00:00:00", "9999-12-30 23:59:59.999999"])(
    "reads a created time of %s, which the stored format allows", (created_at) => {
      expect(toPosition(storedPosition({ created_at })).name).toBe("dec-condor");
    },
  );

  it("reads the largest quantity there is, and refuses a rule's leg past it in the same words", () => {
    const most = '[{"side":"short","option_type":"CALL","strike":8100,"qty":9007199254740991}]';
    expect(toPosition(storedPosition({ legs: most })).legs[0]!.qty).toBe(9007199254740991);
    expect(() => toMonitor(storedMonitor({ legs: '[{"sign":1,"option_type":"CALL","strike":8100,"qty":1e300}]' }))).toThrow(
      new Error("monitor dec-wing cannot be read: legs[0].qty must be at most 9007199254740991"),
    );
  });

  it("refuses a name that is not text without naming the holding by it", () => {
    expect(() => toPosition(storedPosition({ name: BLOB }))).toThrow(
      new Error("a position cannot be read: name must be text"),
    );
  });
});
