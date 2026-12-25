/** A figure past what one can be is refused where it is typed (#574), at every door of the API that takes
 *  one: 422 in words, and nothing written. One file across the routes because the promise is one bound:
 *  what any of these accepts is what `hydrate.ts` reads back, so each accepted figure is read back here.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type Harness, body, harness, json, pricedFetcher } from "../../../testing/harness.ts";

let h: Harness;
beforeEach(() => { h = harness({ fetchQuotes: pricedFetcher }); });
afterEach(() => h?.close());

const EXPIRY = "2026-12-18";
const MOST = 1_000_000;
const TOO_BIG = "✖ Too big: expected number to be <=1000000";
const TOO_SMALL = "✖ Too small: expected number to be >=-1000000";
/** Either side, just past: the words, and the figure. */
const PAST = [[MOST + 0.01, TOO_BIG], [-MOST - 0.01, TOO_SMALL], [1e308, TOO_BIG]] as const;

const legs = (type = "CALL", short = 8050, long = 8075) => [
  { side: "short", option_type: type, strike: short }, { side: "long", option_type: type, strike: long },
];
const holding = (over: object = {}) => ({ name: "calls", strike_date: EXPIRY, entry: 4, legs: legs(), ...over });
const single = (over: object = {}) =>
  ({ strike_date: EXPIRY, option_type: "CALL", strike: 8050, field: "mid_price", threshold: 9, ...over });
const combo = (over: object = {}) => ({
  name: "span", strike_date: EXPIRY, threshold: 9,
  legs: legs().map(({ side, ...leg }) => ({ ...leg, sign: side === "short" ? -1 : 1 })), ...over,
});
const spreads = (over: object = {}, rule: object = {}) => ({
  strike_date: EXPIRY,
  spreads: [{ name: "added", held: true, entry: 4, legs: legs(), monitors: [{ threshold: 9, ...rule }], ...over }],
});

const send = (method: string, path: string, payload: unknown) => h.call(path, { ...json(payload), method });
const made = async (path: string, payload: unknown): Promise<string> => {
  const resp = await send("POST", path, payload);
  const data = await body(resp);
  expect(resp.status, JSON.stringify(data)).toBe(201);
  return data.id as string;
};
const stored = () => ["positions", "monitors", "monitor_positions"]
  .map((table) => h.db.prepare(`select * from ${table} order by rowid`).all());
/** Every rule and holding reads back, so nothing accepted is a row that cannot be read. */
const readsBack = async () => {
  for (const path of ["/positions", "/positions/values", "/quotes", "/monitors"]) {
    const resp = await h.call(path);
    expect([path, resp.status]).toEqual([path, 200]);
  }
  const held = await body(await h.call("/positions")) as { unreadable: string | null }[];
  expect(held.map((p) => p.unreadable)).toEqual(held.map(() => null));
  const rules = await body(await h.call("/monitors")) as { enabled: boolean }[];
  expect(await body(await h.call("/quotes"))).toHaveLength(rules.filter((r) => r.enabled).length);
};

/** A figure's door: how it is sent, and where the refusal says it is. */
type Door = [what: string, at: string, method: string, path: () => string, payload: (figure: number) => unknown];

describe("a figure past the limit", () => {
  let open: string;
  let closed: string;
  let rule: string;
  beforeEach(async () => {
    open = await made("/positions", holding({ name: "held" }));
    closed = await made("/positions", holding({ name: "gone", legs: legs("PUT", 7100, 7075) }));
    rule = await made("/monitors", single({ strike: 8075 }));
    expect((await send("POST", `/positions/${closed}/close`, { exit: 1 })).status).toBe(200);
  });

  const doors: Door[] = [
    ["recording a holding's Entry", "entry", "POST", () => "/positions", (n) => holding({ entry: n })],
    ["a recorded leg's strike", "legs[1].strike", "POST", () => "/positions",
      (n) => holding({ legs: [legs()[0], { ...legs()[1], strike: n }] })],
    ["editing an Entry", "entry", "PATCH", () => `/positions/${open}`, (n) => ({ entry: n })],
    ["an edited leg's strike", "legs[0].strike", "PATCH", () => `/positions/${open}`,
      (n) => ({ legs: [{ ...legs()[0], strike: n }, legs()[1]] })],
    ["correcting an Exit", "exit", "PATCH", () => `/positions/${closed}`, (n) => ({ exit: n })],
    ["closing at an Exit", "exit", "POST", () => `/positions/${open}/close`, (n) => ({ exit: n })],
    ["a spread's Entry", "spreads[0].entry", "POST", () => "/spreads", (n) => spreads({ entry: n })],
    ["a spread's leg", "spreads[0].legs[0].strike", "POST", () => "/spreads",
      (n) => spreads({ legs: [{ ...legs()[0], strike: n }, legs()[1]] })],
    ["a spread's rule", "spreads[0].monitors[0].threshold", "POST", () => "/spreads",
      (n) => spreads({}, { threshold: n })],
    ["the leg a spread's rule watches", "spreads[0].monitors[0].strike", "POST", () => "/spreads",
      (n) => spreads({}, { option_type: "CALL", strike: n })],
    ["a new rule's threshold", "threshold", "POST", () => "/monitors", (n) => single({ threshold: n, compare: "signed" })],
    ["a new rule's strike", "strike", "POST", () => "/monitors", (n) => single({ strike: n })],
    ["a new combo rule's threshold", "threshold", "POST", () => "/monitors",
      (n) => combo({ threshold: n, compare: "signed" })],
    ["a new combo rule's leg", "legs[1].strike", "POST", () => "/monitors",
      (n) => combo({ legs: [combo().legs[0], { ...combo().legs[1], strike: n }] })],
    ["an edited rule's threshold", "threshold", "PATCH", () => `/monitors/${rule}`,
      (n) => ({ threshold: n, compare: "signed" })],
    ["a total Entry", "entry", "POST", () => `/monitors/${rule}/total-entry`, (n) => ({ entry: n })],
  ];

  it.each(doors)("%s: 422 in words, and nothing written", async (_, at, method, path, payload) => {
    const before = stored();
    for (const [figure, words] of PAST) {
      const resp = await send(method, path(), payload(figure));
      expect([resp.status, await body(resp)]).toEqual([422, { detail: `${words}\n  → at ${at}` }]);
    }
    expect(stored()).toEqual(before);
  });

  it.each([
    ["recording a holding", "contracts", "POST", () => "/positions", (n: number) => holding({ contracts: n })],
    ["editing one", "contracts", "PATCH", () => `/positions/${open}`, (n: number) => ({ contracts: n })],
    ["a spread", "spreads[0].contracts", "POST", () => "/spreads", (n: number) => spreads({ contracts: n })],
  ] as Door[])("a count of contracts, %s, too", async (_, at, method, path, payload) => {
    const before = stored();
    for (const figure of [MOST + 1, 1e15]) {
      const resp = await send(method, path(), payload(figure));
      expect([resp.status, await body(resp)]).toEqual([422, { detail: `${TOO_BIG}\n  → at ${at}` }]);
    }
    expect(stored()).toEqual(before);
  });
});

describe("a figure at the limit", () => {
  it("is taken at every door, either side, and reads back", async () => {
    for (const [i, most] of [MOST, -MOST].entries()) {
      // a strike either side, so no two of these are one structure
      const ends = [{ ...legs()[0], strike: most }, { ...legs()[1], strike: 8075 + i }];
      const id = await made("/positions", holding({ name: `held ${i}`, entry: most, contracts: MOST, legs: ends }));
      expect((await send("PATCH", `/positions/${id}`, { entry: most, contracts: MOST })).status).toBe(200);
      await made("/monitors", single({ strike: 8000 + i, threshold: most, compare: "signed" }));
      const rule = await made("/monitors", single({ strike: 8010 + i, compare: "signed" }));
      expect((await send("PATCH", `/monitors/${rule}`, { threshold: most })).status).toBe(200);
      await made("/monitors", combo({
        name: `span ${i}`, threshold: most, compare: "signed",
        legs: [{ ...combo().legs[0], strike: most }, { ...combo().legs[1], strike: 8020 + i }],
      }));
      const added = await send("POST", "/spreads", spreads({
        name: `added ${i}`, entry: most, contracts: MOST, legs: [{ ...legs()[0], strike: 8030 + i }, legs()[1]],
      }, { threshold: most, compare: "signed" }));
      expect(added.status).toBe(201);
      await readsBack();
      expect((await send("POST", `/positions/${id}/close`, { exit: most })).status).toBe(200);
      expect((await send("PATCH", `/positions/${id}`, { exit: most })).status).toBe(200);
      await readsBack();
    }
  });
});

describe("a total Entry", () => {
  /** Two wings under one rule, of which only the calls have a rule of their own. */
  const wings = async (credit: number) => {
    await made("/positions", holding({ name: "calls", entry: credit }));
    await made("/positions", holding({ name: "puts", entry: 1.5, legs: legs("PUT", 7100, 7075) }));
    await made("/monitors", combo({ name: "the calls" }));
    return made("/monitors", combo({ legs: [
      ...combo().legs, { sign: -1, option_type: "PUT", strike: 7100 }, { sign: 1, option_type: "PUT", strike: 7075 },
    ] }));
  };
  const entries = () => h.db.prepare("select name, entry from positions order by name").all()
    .map((p) => [p.name, p.entry]);

  it.each([[-MOST, 1], [MOST, -1]])("whose worked-out Entry is past the limit is refused, writing nothing", async (credit, total) => {
    const span = await wings(credit);
    const resp = await send("POST", `/monitors/${span}/total-entry`, { entry: total });
    expect([resp.status, await body(resp)]).toEqual([422, {
      detail: "cannot split a total: 'puts' would be left with an Entry past 1000000 either way",
    }]);
    expect(entries()).toEqual([["calls", credit], ["puts", 1.5]]);
  });

  it("whose worked-out Entry is exactly the limit is written, and reads back", async () => {
    const span = await wings(-MOST + 1);
    expect((await send("POST", `/monitors/${span}/total-entry`, { entry: 1 })).status).toBe(200);
    expect(entries()).toEqual([["calls", -MOST + 1], ["puts", MOST]]);
    await readsBack();
  });

  it("over a wing whose stored credit is past the limit names that wing, as it does any it cannot read", async () => {
    const span = await wings(4);
    h.db.exec("update positions set entry = 1e305 where name = 'calls'");
    const resp = await send("POST", `/monitors/${span}/total-entry`, { entry: 5 });
    expect([resp.status, await body(resp)]).toEqual([422, {
      detail: "cannot split a total: 'calls' is under this rule too, and its record cannot be read",
    }]);
    expect(entries()).toEqual([["calls", 1e305], ["puts", 1.5]]);
  });
});
