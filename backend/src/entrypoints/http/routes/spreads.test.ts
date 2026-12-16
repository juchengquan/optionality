/** `POST /spreads` — a spread and its Monitors in one step, all of it or none (#293, ADR 0023).
 *
 *  The door scenarios hold what both backends answer; this holds the parts a scenario reads only
 *  in passing — that a refusal is decided before the Provider is asked, that the probe is ONE
 *  call, and that the links and scopes come out as the two older routes would have left them.
 */
import { afterEach, describe, expect, it } from "vitest";

import { buildSpxCode } from "optionality/domain/contract";
import {
  type Harness, body, daysFromNow, harness, json, poisonable,
} from "../../../../testing/harness.ts";
import type { QuoteFetcher } from "optionality/quotes";

let h: Harness;
afterEach(() => h?.close());

const EXPIRY = daysFromNow(40);
const PUTS = [
  { side: "short", option_type: "PUT", strike: 7150 },
  { side: "long", option_type: "PUT", strike: 7100 },
];
const CALLS = [
  { side: "short", option_type: "CALL", strike: 7700 },
  { side: "long", option_type: "CALL", strike: 7750 },
];

/** Six legs on one expiry: the most one spread may have (#334). */
const SIX = [
  ...PUTS, ...CALLS,
  { side: "long", option_type: "PUT", strike: 7050 }, { side: "long", option_type: "CALL", strike: 7800 },
];

const heldSpread = (name: string, legs: unknown[], entry: number, short: { option_type: string; strike: number }) => ({
  name, legs, held: true, entry, opened_at: "2026-10-01",
  monitors: [
    { threshold: entry * 2 },
    { ...short, threshold: 0.3 },
  ],
});
const condor = () => ({
  strike_date: EXPIRY,
  spreads: [
    heldSpread("p", PUTS, 1.5, { option_type: "PUT", strike: 7150 }),
    heldSpread("c", CALLS, 1.25, { option_type: "CALL", strike: 7700 }),
  ],
});

/** Every code each probe asked for, in order. */
function counting(inner: QuoteFetcher = (codes) => Promise.resolve({ records: codes.map((code) => ({ code })), unknown: [] })) {
  const asked: string[][] = [];
  const fetch: QuoteFetcher = (codes) => { asked.push([...codes]); return inner(codes); };
  return { asked, fetch };
}

const start = (fetch?: QuoteFetcher) => (h = harness(fetch ? { fetchQuotes: (codes) => fetch(codes) } : {}));
const post = (payload: unknown) => h.call("/spreads", json(payload));
const count = (table: string) =>
  (h.db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
const nothingWritten = () => {
  expect([count("positions"), count("monitors"), count("monitor_positions")]).toEqual([0, 0, 0]);
};

describe("adding spreads with their Monitors", () => {
  it("records a condor as two holdings and four Monitors, probing every leg in ONE call", async () => {
    const { asked, fetch } = counting();
    start(fetch);
    const resp = await post(condor());
    const added = await body(resp);
    expect(resp.status, JSON.stringify(added)).toBe(201);
    expect(added.positions.map((p: { name: string }) => p.name)).toEqual(["p", "c"]);
    expect(added.monitors.map((m: { code: string; field: string }) => [m.code, m.field])).toEqual([
      ["p", "mid_price"],
      [buildSpxCode(EXPIRY, "PUT", 7150), "option_delta"],
      ["c", "mid_price"],
      [buildSpxCode(EXPIRY, "CALL", 7700), "option_delta"],
    ]);
    expect(asked).toEqual([[...PUTS, ...CALLS].map((l) => buildSpxCode(EXPIRY, l.option_type as "CALL" | "PUT", l.strike)).sort()]);

    const positions = h.db.prepare("select name, entry, opened_at, contracts, legs from positions order by name")
      .all() as { name: string; entry: number; opened_at: string; contracts: number; legs: string }[];
    expect(positions.map((p) => [p.name, p.entry, p.opened_at, p.contracts])).toEqual([
      ["c", 1.25, "2026-10-01", 1], ["p", 1.5, "2026-10-01", 1],
    ]);
    // the value rule is a combo over the spread's legs, minus for short (ADR 0013), at 2x entry,
    // and both rules belong to the holding: the combo all of it, the delta rule one leg
    const value = h.db.prepare("select * from monitors where code = 'p'").get() as Record<string, unknown>;
    expect([value.option_type, value.threshold, value.direction, value.compare, value.scope])
      .toEqual(["CMB", 3, "above", "abs", "all"]);
    expect(JSON.parse(value.legs as string)).toEqual([
      { sign: -1, option_type: "PUT", strike: 7150 }, { sign: 1, option_type: "PUT", strike: 7100 },
    ]);
    const delta = h.db.prepare("select * from monitors where field = 'option_delta' and option_type = 'PUT'")
      .get() as Record<string, unknown>;
    expect([delta.threshold, delta.scope, delta.strike]).toEqual([0.3, "leg", 7150]);
    expect(count("monitor_positions")).toBe(4);
  });

  it("records a watched spread's Monitors and no holding", async () => {
    start();
    const resp = await post({
      strike_date: EXPIRY,
      spreads: [{ name: "w", legs: PUTS, held: false, monitors: [
        { threshold: 1.8 }, { option_type: "PUT", strike: 7150, threshold: 0.15 },
      ] }],
    });
    expect(resp.status).toBe(201);
    expect(await body(resp)).toMatchObject({ positions: [] });
    expect([count("positions"), count("monitors"), count("monitor_positions")]).toEqual([0, 2, 0]);
  });

  it("creates only the Monitors it was sent: a default switched off is simply not there", async () => {
    start();
    const resp = await post({
      strike_date: EXPIRY,
      spreads: [{ name: "p", legs: PUTS, held: true, entry: 1.5, monitors: [{ threshold: 3 }] }],
    });
    expect(resp.status).toBe(201);
    expect([count("positions"), count("monitors")]).toEqual([1, 1]);
  });

  it("writes nothing when one leg is refused by the Provider", async () => {
    const { asked, fetch } = counting(poisonable("C7750"));
    start(fetch);
    const resp = await post(condor());
    expect(resp.status).toBe(422);
    expect((await body(resp)).detail).toMatch(/C7750000.*does not exist|does not exist.*C7750000/);
    expect(asked).toHaveLength(1);
    nothingWritten();
  });

  it("writes nothing, and asks the Provider nothing, when one Monitor is invalid", async () => {
    const { asked, fetch } = counting();
    start(fetch);
    const bad = condor();
    bad.spreads[1]!.monitors[1] = { option_type: "CALL", strike: 7700, threshold: 0 };
    const resp = await post(bad);
    expect(resp.status).toBe(422);
    expect((await body(resp)).detail).toBe(
      "threshold must be positive when compare='abs' (values are compared as absolutes)",
    );
    expect(asked).toEqual([]);
    nothingWritten();
  });

  it("refuses a leg rule on a contract that is not one of the spread's legs", async () => {
    start();
    const resp = await post({
      strike_date: EXPIRY,
      spreads: [{ name: "p", legs: PUTS, held: false, monitors: [
        { option_type: "PUT", strike: 7000, threshold: 0.2 },
      ] }],
    });
    expect(resp.status).toBe(422);
    expect((await body(resp)).detail).toBe("monitor 1 of 'p' watches PUT 7000, which is not one of its legs");
    nothingWritten();
  });

  it("refuses a rule that names a leg by half", async () => {
    start();
    const resp = await post({
      strike_date: EXPIRY,
      spreads: [{ name: "p", legs: PUTS, held: false, monitors: [{ strike: 7150, threshold: 0.2 }] }],
    });
    expect(resp.status).toBe(422);
    expect((await body(resp)).detail).toBe("monitor 1 of 'p' names a leg: give both its option_type and its strike");
  });

  it("refuses an entry, a count or an Opened on a spread that is only watched", async () => {
    start();
    const resp = await post({
      strike_date: EXPIRY,
      spreads: [{ name: "w", legs: PUTS, held: false, entry: 1.5, monitors: [{ threshold: 2 }] }],
    });
    expect(resp.status).toBe(422);
    expect((await body(resp)).detail).toBe(
      "'w' is watched, not held: an entry, a count and an Opened belong to a holding",
    );
  });

  it("refuses a spread that would record nothing at all", async () => {
    start();
    const resp = await post({ strike_date: EXPIRY, spreads: [{ name: "w", legs: PUTS, held: false, monitors: [] }] });
    expect(resp.status).toBe(422);
    expect((await body(resp)).detail).toBe("'w' is neither held nor watched: nothing would be recorded");
  });

  it("refuses the value of a single leg, which is that contract's own", async () => {
    start();
    const resp = await post({
      strike_date: EXPIRY,
      spreads: [{ name: "s", legs: [PUTS[0]], held: false, monitors: [{ threshold: 2 }] }],
    });
    expect(resp.status).toBe(422);
    expect((await body(resp)).detail).toBe(
      "'s' has one leg, so its value is that contract's: watch the leg instead",
    );
  });

  it("refuses two spreads of one name, and one rule given twice", async () => {
    start();
    const twice = await post({ strike_date: EXPIRY, spreads: [
      { name: "x", legs: PUTS, held: false, monitors: [{ threshold: 2 }] },
      { name: "x", legs: CALLS, held: false, monitors: [{ threshold: 2 }] },
    ] });
    expect(twice.status).toBe(422);
    expect((await body(twice)).detail).toBe("'x' is named twice");
    const rule = await post({ strike_date: EXPIRY, spreads: [
      { name: "x", legs: PUTS, held: false, monitors: [
        { option_type: "PUT", strike: 7150, threshold: 0.2 }, { option_type: "PUT", strike: 7150, threshold: 0.2 },
      ] },
    ] });
    expect(rule.status).toBe(422);
    expect((await body(rule)).detail).toBe(
      `the monitor for (${buildSpxCode(EXPIRY, "PUT", 7150)}, option_delta) is given twice`,
    );
    nothingWritten();
  });

  it("makes two rules on one field that differ, an entry signal and a stop (#501)", async () => {
    start();
    const resp = await post({ strike_date: EXPIRY, spreads: [
      { name: "x", legs: PUTS, held: false, monitors: [
        { threshold: 1.8 }, { threshold: -3.81, direction: "below", compare: "signed" },
        { option_type: "PUT", strike: 7150, threshold: 0.2 }, { option_type: "PUT", strike: 7150, threshold: 0.3 },
      ] },
    ] });
    expect(resp.status).toBe(201);
    expect(count("monitors")).toBe(4);
  });

  it("refuses a name already held, and a Monitor already there, without asking the Provider", async () => {
    const { asked, fetch } = counting();
    start(fetch);
    expect((await post(condor())).status).toBe(201);
    asked.length = 0;

    const held = await post({ strike_date: EXPIRY, spreads: [heldSpread("p", PUTS, 1, { option_type: "PUT", strike: 7150 })] });
    expect(held.status).toBe(409);
    expect((await body(held)).detail).toBe("position 'p' already exists");

    // an exact copy of a holding's rule, which only another threshold would make apart (#501)
    const watched = await post({ strike_date: EXPIRY, spreads: [
      { name: "other", legs: PUTS, held: false, monitors: [{ option_type: "PUT", strike: 7150, threshold: 0.3 }] },
    ] });
    expect(watched.status).toBe(409);
    expect((await body(watched)).detail).toBe(
      `holding 'p' already has the rule |Δ| ≥ 0.30 on (${buildSpxCode(EXPIRY, "PUT", 7150)}, option_delta): `
        + "give this one a different threshold",
    );
    // ...and of a watch rule, on legs nothing holds
    expect((await post({ strike_date: EXPIRY, spreads: [
      { name: "w", legs: SIX.slice(4), held: false, monitors: [{ threshold: 1.1 }] },
    ] })).status).toBe(201);
    asked.length = 0;
    const again = await post({ strike_date: EXPIRY, spreads: [
      { name: "w", legs: SIX.slice(4), held: false, monitors: [{ threshold: 1.1 }] },
    ] });
    expect(again.status).toBe(409);
    expect((await body(again)).detail).toBe("monitor for (w, mid_price) already exists: |value| ≥ 1.10");
    expect(asked).toEqual([]);
    expect([count("positions"), count("monitors")]).toEqual([2, 5]);
  });

  it("refuses a combo name already meaning other legs, the same legs being a second rule on it (#501)", async () => {
    const { asked, fetch } = counting();
    start(fetch);
    expect((await post({ strike_date: EXPIRY, spreads: [
      { name: "w", legs: PUTS, held: false, monitors: [{ threshold: 1.1 }] },
    ] })).status).toBe(201);
    asked.length = 0;
    const other = await post({ strike_date: EXPIRY, spreads: [
      { name: "w", legs: CALLS, held: false, monitors: [{ threshold: 2 }] },
    ] });
    expect(other.status).toBe(409);
    expect((await body(other)).detail).toBe("'w' already names a combo with other legs");
    // a quantity is part of the structure
    const ratio = await post({ strike_date: EXPIRY, spreads: [
      { name: "w", legs: [PUTS[0], { ...PUTS[1], qty: 2 }], held: false, monitors: [{ threshold: 2 }] },
    ] });
    expect(ratio.status).toBe(409);
    expect(asked).toEqual([]);
    // the legs typed in another order are the same spread
    expect((await post({ strike_date: EXPIRY, spreads: [
      { name: "w", legs: [PUTS[1], PUTS[0]], held: false, monitors: [{ threshold: 2 }] },
    ] })).status).toBe(201);
  });

  it("adopts a rule that was already watching what the new holding holds", async () => {
    start();
    const before = await h.call("/monitors", json({
      strike_date: EXPIRY, option_type: "PUT", strike: 7100, threshold: 0.1,
    }));
    const id = (await body(before)).id as string;
    expect((await post({
      strike_date: EXPIRY, spreads: [{ name: "p", legs: PUTS, held: true, entry: 1.5, monitors: [] }],
    })).status).toBe(201);
    expect(h.db.prepare("select scope from monitors where id = ?").get(id)).toEqual({ scope: "leg" });
  });

  it("refuses an empty request and an unreadable expiry in zod's words", async () => {
    start();
    const empty = await post({ strike_date: EXPIRY, spreads: [] });
    expect(empty.status).toBe(422);
    expect((await body(empty)).detail).toBe("✖ Too small: expected array to have >=1 items\n  → at spreads");
    const date = await post({ ...condor(), strike_date: "next friday" });
    expect(date.status).toBe(422);
    expect((await body(date)).detail).toMatch(/invalid strike_date 'next friday'/);
  });
});

/** The rows a monitor links to, and its scope. */
const linksOf = (monitorId: string): [string[], string | null] => [
  (h.db.prepare("select position_id from monitor_positions where monitor_id = ? order by position_id")
    .all(monitorId) as { position_id: string }[]).map((r) => r.position_id),
  (h.db.prepare("select scope from monitors where id = ?").get(monitorId) as { scope: string | null }).scope,
];
const created = async (resp: Response) => {
  const data = await body(resp);
  expect(resp.status, JSON.stringify(data)).toBe(201);
  return data;
};
const holding = (name: string, legs: unknown[]) =>
  h.call("/positions", json({ name, strike_date: EXPIRY, legs, entry: 1 })).then(created);

describe("linking a new holding's own Monitors", () => {
  /** A holding that shares a contract with another one was the case positionsHolding calls
   *  ambiguous against the whole book: its own stop and delta rule came out linked to nothing. */
  it("links them to the holding they were made for when another holding shares a leg", async () => {
    start();
    await holding("first", [
      { side: "short", option_type: "PUT", strike: 7100 }, { side: "long", option_type: "PUT", strike: 7050 },
    ]);
    const added = await created(await post({ strike_date: EXPIRY, spreads: [heldSpread("second", PUTS, 1.5, { option_type: "PUT", strike: 7150 })] }));
    const second = added.positions[0].id as string;
    expect(added.monitors.map((m: { id: string }) => linksOf(m.id))).toEqual([[[second], "all"], [[second], "leg"]]);
  });

  it("links them to the new holding when it scales in on the same strikes", async () => {
    start();
    await holding("first", PUTS);
    const added = await created(await post({ strike_date: EXPIRY, spreads: [heldSpread("second", PUTS, 1.5, { option_type: "PUT", strike: 7150 })] }));
    const second = added.positions[0].id as string;
    expect(added.monitors.map((m: { id: string }) => linksOf(m.id))).toEqual([[[second], "all"], [[second], "leg"]]);
  });
});

describe("all of it or none of it, when the write itself fails", () => {
  /** A probe that writes behind the checks' backs: what a second save landing between this one's
   *  checks and its transaction looks like. */
  const racing = (sql: string) => (codes: string[]) => {
    h.db.exec(sql);
    return Promise.resolve({ records: codes.map((code) => ({ code })), unknown: [] });
  };

  it("leaves nothing behind when a Monitor clashes after the holdings were written, and says so as a 409", async () => {
    // an exact copy of the call spread's value rule, the one clash the database refuses (#501)
    start(racing(`insert into monitors (id, code, strike_date, option_type, strike, field, threshold, direction,
      compare, legs, enabled, triggered, created_at) values ('race', 'c', '${EXPIRY}', 'CMB', 0, 'mid_price', 2.5,
      'above', 'abs', '${JSON.stringify(CALLS.map((l) => ({ sign: l.side === "short" ? -1 : 1, option_type: l.option_type, strike: l.strike })))}',
      1, 0, '2026-10-02 00:00:00.000000')`));
    const resp = await post(condor());
    expect(resp.status).toBe(409);
    expect((await body(resp)).detail).toBe("monitor for (c, mid_price) already exists: |value| ≥ 2.50");
    expect([count("positions"), count("monitors"), count("monitor_positions")]).toEqual([0, 1, 0]);
  });

  it("never links one watch rule to two holdings when another save attaches it after the checks (#501)", async () => {
    // the watch rule is the held spread's value rule exactly; between the checks and the write a
    // second save records holding 'other' and attaches the same rule to it
    start(racing(`insert into positions (id, name, strike_date, contracts, legs, created_at)
        values ('race', 'other', '${EXPIRY}', 1, '[]', '2026-10-02 00:00:00.000000');
      insert into monitor_positions (monitor_id, position_id) values ('w', 'race')`));
    h.db.prepare(`insert into monitors (id, code, strike_date, option_type, strike, field, threshold, direction,
      compare, legs, enabled, triggered, created_at) values ('w', 'p', '${EXPIRY}', 'CMB', 0, 'mid_price', 3,
      'above', 'abs', '${JSON.stringify(PUTS.map((l) => ({ sign: l.side === "short" ? -1 : 1, option_type: l.option_type, strike: l.strike })))}',
      1, 0, '2026-10-01 00:00:00.000000')`).run();
    const resp = await post({ strike_date: EXPIRY, spreads: [{ ...heldSpread("p", PUTS, 1.5, { option_type: "PUT", strike: 7150 }), monitors: [{ threshold: 3 }] }] });
    expect(resp.status).toBe(409);
    expect((await body(resp)).detail).toBe(
      "holding 'other' already has the rule |value| ≥ 3.00 on (p, mid_price): give this one a different threshold",
    );
    expect([count("positions"), count("monitors"), count("monitor_positions")]).toEqual([1, 1, 1]);
  });

  it("gives two identical saves landing together one set of rules and a 409, held or watched (#501)", async () => {
    start();
    const both = await Promise.all([post(condor()), post(condor())]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect([count("positions"), count("monitors"), count("monitor_positions")]).toEqual([2, 4, 4]);
    const watched = { strike_date: EXPIRY, spreads: [{ name: "w", legs: SIX.slice(4), held: false, monitors: [{ threshold: 1 }] }] };
    const twice = await Promise.all([post(watched), post(watched)]);
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(count("monitors")).toBe(5);
  });

  it("leaves nothing behind when a holding's name is taken after the checks, and says so as a 409", async () => {
    start(racing(`insert into positions (id, name, strike_date, contracts, legs, created_at)
      values ('race', 'c', '${EXPIRY}', 1, '[]', '2026-10-02 00:00:00.000000')`));
    const resp = await post(condor());
    expect(resp.status).toBe(409);
    expect((await body(resp)).detail).toBe("position 'c' already exists");
    expect([count("positions"), count("monitors"), count("monitor_positions")]).toEqual([1, 0, 0]);
  });
});

describe("a spread of six legs (#334)", () => {
  it("is recorded with its value and every short leg's delta, probing all six in ONE call", async () => {
    const { asked, fetch } = counting();
    start(fetch);
    const spread = {
      name: "six", legs: SIX, held: true, entry: 3, opened_at: "2026-10-01",
      monitors: [
        { threshold: 6 },
        { option_type: "PUT", strike: 7150, threshold: 0.3 }, { option_type: "CALL", strike: 7700, threshold: 0.3 },
      ],
    };
    const resp = await post({ strike_date: EXPIRY, spreads: [spread] });
    expect(resp.status, JSON.stringify(await body(resp))).toBe(201);
    expect(asked).toEqual([SIX.map((l) => buildSpxCode(EXPIRY, l.option_type as "CALL" | "PUT", l.strike)).sort()]);
    const stored = h.db.prepare("select legs from positions").get() as { legs: string };
    expect(JSON.parse(stored.legs)).toHaveLength(6);
    const value = h.db.prepare("select legs from monitors where field = 'mid_price'").get() as { legs: string };
    expect(JSON.parse(value.legs).map((l: { sign: number }) => l.sign)).toEqual([-1, 1, -1, 1, 1, 1]);
  });
});

describe("what a spread may not say", () => {
  const refused = async (payload: unknown) => {
    const resp = await post(payload);
    expect(resp.status).toBe(422);
    return (await body(resp)).detail as string;
  };
  const one = (over: object) => ({ strike_date: EXPIRY, spreads: [{ name: "w", legs: PUTS, held: false, monitors: [{ threshold: 2 }], ...over }] });

  it("a blank name", async () => {
    start();
    expect(await refused(one({ name: "" }))).toBe("✖ Too small: expected string to have >=1 characters\n  → at spreads[0].name");
  });

  it("one contract twice, on one side or on both", async () => {
    start();
    expect(await refused(one({ legs: [PUTS[0], PUTS[0]] })))
      .toBe("'w' names PUT 7150 twice: give the one leg a quantity");
    expect(await refused(one({ legs: [PUTS[0], { ...PUTS[0], side: "long" }] }))).toBe("'w' is both short and long PUT 7150");
    nothingWritten();
  });

  it("more than eight spreads, or more than six legs to one, so the one probe stays small", async () => {
    start();
    const nine = Array.from({ length: 9 }, (_, i) => ({ name: `w${i}`, legs: PUTS, held: false, monitors: [{ threshold: 2 }] }));
    expect(await refused({ strike_date: EXPIRY, spreads: nine })).toBe("✖ Too big: expected array to have <=8 items\n  → at spreads");
    const seven = [...SIX, { side: "long", option_type: "CALL", strike: 7850 }];
    expect(await refused(one({ legs: seven }))).toBe("✖ Too big: expected array to have <=6 items\n  → at spreads[0].legs");
  });

  it("more than 32 legs in all, before the Provider is asked: the probe's bound #322 set", async () => {
    const { asked, fetch } = counting();
    start(fetch);
    const six = Array.from({ length: 6 }, (_, i) => ({ name: `w${i}`, legs: SIX, held: false, monitors: [{ threshold: 2 }] }));
    expect(await refused({ strike_date: EXPIRY, spreads: six }))
      .toBe("this request has 36 legs: at most 32 in one request");
    expect(asked).toEqual([]);
    nothingWritten();
    // decided FIRST in the request's own checks: a name given twice, which is refused in step 1
    // too, is not what a request this size is told
    const twice = six.map((sp, i) => ({ ...sp, name: `w${i % 2}` }));
    expect(await refused({ strike_date: EXPIRY, spreads: twice }))
      .toBe("this request has 36 legs: at most 32 in one request");
    // 32 exactly is within it
    const legs32 = [...six.slice(0, 5), { ...six[5]!, legs: SIX.slice(0, 2) }];
    expect((await post({ strike_date: EXPIRY, spreads: legs32 })).status).toBe(201);
  });
});

describe("a quantity per leg (#351)", () => {
  /** a put butterfly, 1×2×1, the middle sold twice over */
  const FLY = [
    { side: "long", option_type: "PUT", strike: 7100 },
    { side: "short", option_type: "PUT", strike: 7150, qty: 2 },
    { side: "long", option_type: "PUT", strike: 7200 },
  ];
  const fly = (over: object = {}) => ({ strike_date: EXPIRY, spreads: [{
    name: "fly", legs: FLY, held: true, entry: -1.2, opened_at: "2026-10-01",
    monitors: [{ threshold: 2.4 }, { option_type: "PUT", strike: 7150, threshold: 0.3 }], ...over,
  }] });
  const refused = async (payload: unknown) => {
    const resp = await post(payload);
    expect(resp.status).toBe(422);
    return (await body(resp)).detail as string;
  };

  it("records a butterfly as ONE leg per contract, the middle's quantity on the holding and its rule", async () => {
    const { asked, fetch } = counting();
    start(fetch);
    const resp = await post(fly());
    expect(resp.status, JSON.stringify(await body(resp))).toBe(201);
    // three contracts asked, once each: a quantity adds nothing to the probe
    expect(asked).toEqual([FLY.map((l) => buildSpxCode(EXPIRY, l.option_type as "PUT", l.strike)).sort()]);
    const held = h.db.prepare("select legs from positions").get() as { legs: string };
    expect(JSON.parse(held.legs)).toEqual([
      { side: "long", option_type: "PUT", strike: 7100 },
      { side: "short", option_type: "PUT", strike: 7150, qty: 2 },
      { side: "long", option_type: "PUT", strike: 7200 },
    ]);
    const value = h.db.prepare("select legs, scope from monitors where code = 'fly'").get() as { legs: string; scope: string };
    expect(JSON.parse(value.legs)).toEqual([
      { sign: 1, option_type: "PUT", strike: 7100 },
      { sign: -1, option_type: "PUT", strike: 7150, qty: 2 },
      { sign: 1, option_type: "PUT", strike: 7200 },
    ]);
    expect(value.scope).toBe("all");
    // the short leg's |Δ| is one contract's, so one rule on it whatever its quantity
    expect(count("monitors")).toBe(2);
  });

  it("stores a quantity of one as no quantity, as every leg before it was stored", async () => {
    start();
    const ones = FLY.map((l) => ({ ...l, qty: 1 }));
    expect((await post(fly({ legs: ones }))).status).toBe(201);
    const held = h.db.prepare("select legs from positions").get() as { legs: string };
    expect(JSON.parse(held.legs).some((l: object) => "qty" in l)).toBe(false);
    const value = h.db.prepare("select legs from monitors where code = 'fly'").get() as { legs: string };
    expect(JSON.parse(value.legs).some((l: object) => "qty" in l)).toBe(false);
  });

  it("serves the quantity back on the holding and on the rule", async () => {
    start();
    expect((await post(fly())).status).toBe(201);
    const [position] = await body(await h.call("/positions"));
    expect(position.legs[1]).toEqual({ side: "short", option_type: "PUT", strike: 7150, qty: 2 });
    expect(position.legs[0]).not.toHaveProperty("qty");
    const monitors = await body(await h.call("/monitors"));
    const value = monitors.find((m: { code: string }) => m.code === "fly");
    expect(value.legs[1]).toEqual({ sign: -1, option_type: "PUT", strike: 7150, qty: 2 });
    expect(value.legs[0]).not.toHaveProperty("qty");
  });

  it("refuses a quantity of none, of more than ten, or of a part, before the Provider is asked", async () => {
    const { asked, fetch } = counting();
    start(fetch);
    const at = (qty: unknown) => fly({ legs: [FLY[0], { ...FLY[1], qty }, FLY[2]] });
    expect(await refused(at(0))).toBe("✖ Too small: expected number to be >=1\n  → at spreads[0].legs[1].qty");
    expect(await refused(at(11))).toBe("✖ Too big: expected number to be <=10\n  → at spreads[0].legs[1].qty");
    expect(await refused(at(1.5))).toBe("✖ Invalid input: expected int, received number\n  → at spreads[0].legs[1].qty");
    expect(asked).toEqual([]);
    nothingWritten();
  });

  describe("a rule on the same strikes in another quantity is part of the holding, never all of it", () => {
    const ONE = FLY.map(({ qty: _, ...l }) => l);
    const scopeOf = (code: string) => (h.db.prepare(
      "select m.scope, group_concat(p.name) as held from monitors m left join monitor_positions mp on mp.monitor_id = m.id "
        + "left join positions p on p.id = mp.position_id where m.code = ? group by m.id",
    ).get(code) as { scope: string | null; held: string | null });

    it("adopts a watched 1×1×1 into a held butterfly as a leg rule", async () => {
      start();
      expect((await post({ strike_date: EXPIRY, spreads: [{ name: "w", legs: ONE, held: false, monitors: [{ threshold: 2 }] }] })).status).toBe(201);
      expect((await post(fly())).status).toBe(201);
      expect(scopeOf("w")).toEqual({ scope: "leg", held: "fly" });
      expect(scopeOf("fly")).toEqual({ scope: "all", held: "fly" });
    });

    it("adopts a watched butterfly into a held 1×1×1 as a leg rule", async () => {
      start();
      expect((await post({ strike_date: EXPIRY, spreads: [{ name: "w", legs: FLY, held: false, monitors: [{ threshold: 2 }] }] })).status).toBe(201);
      expect((await post(fly({ name: "one", legs: ONE, entry: 0.5 }))).status).toBe(201);
      expect(scopeOf("w")).toEqual({ scope: "leg", held: "one" });
      expect(scopeOf("one")).toEqual({ scope: "all", held: "one" });
    });
  });

  it("counts legs, not contracts times quantity, against the probe's bound", async () => {
    start();
    const tens = SIX.map((l) => ({ ...l, qty: 10 }));
    const many = Array.from({ length: 5 }, (_, i) => ({ name: `w${i}`, legs: tens, held: false, monitors: [{ threshold: 2 }] }));
    // 30 legs, 300 contracts: 30 codes at most are asked
    expect((await post({ strike_date: EXPIRY, spreads: many })).status).toBe(201);
  });
});

describe("a held spread beside the rules already there: it deletes nothing (#501)", () => {
  const watch = (monitors: unknown[], name = "p") =>
    post({ strike_date: EXPIRY, spreads: [{ name, legs: PUTS, held: false, monitors }] }).then(created);
  const rule = (id: string) => h.db.prepare(
    "select threshold, enabled, disabled_reason, triggered, last_alarm_at, last_value from monitors where id = ?",
  ).get(id);
  /** As the sweep leaves a rule that has rung. */
  const ring = (id: string) => h.db.prepare("update monitors set triggered = 1, "
    + "last_alarm_at = '2026-11-09 15:00:00.000000', last_value = -0.21 where id = ?").run(id);
  const RUNG = { triggered: 1, last_alarm_at: "2026-11-09 15:00:00.000000", last_value: -0.21 };
  const P7150 = buildSpxCode(EXPIRY, "PUT", 7150);

  it("keeps the watch rules, unlinked and ringing, beside the holding's own", async () => {
    start();
    const watched = await watch([{ threshold: 1.8 }, { option_type: "PUT", strike: 7150, threshold: 0.15 }]);
    for (const m of watched.monitors) ring(m.id);
    const added = await created(await post({ strike_date: EXPIRY, spreads: [heldSpread("p", PUTS, 1.5, { option_type: "PUT", strike: 7150 })] }));
    expect(added).not.toHaveProperty("replaced");
    expect(count("monitors")).toBe(4);
    for (const m of watched.monitors) {
      expect(linksOf(m.id)).toEqual([[], null]);
      expect(rule(m.id)).toMatchObject({ enabled: 1, ...RUNG });
    }
    const id = added.positions[0].id as string;
    expect(added.monitors.map((m: { id: string }) => linksOf(m.id))).toEqual([[[id], "all"], [[id], "leg"]]);
    // each new rule starts with its own bell: nothing is carried over (#336 retired)
    for (const m of added.monitors) expect(rule(m.id)).toMatchObject({ triggered: 0, last_alarm_at: null });
  });

  it("attaches a watch rule set exactly as the holding's, its bell kept, and makes no second", async () => {
    start();
    // the holding's value rule is at twice its Entry, 3.00, above and abs: the watch rule exactly
    const watched = await watch([{ threshold: 3 }, { option_type: "PUT", strike: 7150, threshold: 0.15 }]);
    const [same, other] = watched.monitors.map((m: { id: string }) => m.id) as [string, string];
    ring(same);
    const added = await created(await post({ strike_date: EXPIRY, spreads: [heldSpread("p", PUTS, 1.5, { option_type: "PUT", strike: 7150 })] }));
    const id = added.positions[0].id as string;
    expect(added.monitors.map((m: { code: string; field: string }) => [m.code, m.field])).toEqual([[P7150, "option_delta"]]);
    expect(count("monitors")).toBe(3);
    expect(linksOf(same)).toEqual([[id], "all"]);
    expect(rule(same)).toMatchObject({ threshold: 3, enabled: 1, ...RUNG });
    // the delta watch rule differs from the holding's 0.30, so it stays beside it
    expect(linksOf(other)).toEqual([[], null]);
  });

  it("switches an attached watch rule back on where it was muted by hand, and leaves one the service switched off (#501)", async () => {
    start();
    const watched = await watch([{ threshold: 3 }, { option_type: "PUT", strike: 7150, threshold: 0.3 }]);
    const [value, delta] = watched.monitors.map((m: { id: string }) => m.id) as [string, string];
    h.db.prepare("update monitors set enabled = 0, disabled_reason = 'manual' where id = ?").run(value);
    h.db.prepare("update monitors set enabled = 0, disabled_reason = 'no-figure' where id = ?").run(delta);
    const added = await created(await post({ strike_date: EXPIRY, spreads: [heldSpread("p", PUTS, 1.5, { option_type: "PUT", strike: 7150 })] }));
    const id = added.positions[0].id as string;
    expect(added.monitors).toEqual([]);
    expect(linksOf(value)[0]).toEqual([id]);
    expect(linksOf(delta)[0]).toEqual([id]);
    expect(rule(value)).toMatchObject({ enabled: 1, disabled_reason: null });
    expect(rule(delta)).toMatchObject({ enabled: 0, disabled_reason: "no-figure" });
  });

  it("adopts a watch rule on a field the holding makes no rule on, as before", async () => {
    start();
    const watched = await watch([{ threshold: 1.8 }, { option_type: "PUT", strike: 7150, threshold: 0.15 }]);
    const added = await created(await post({ strike_date: EXPIRY, spreads: [{ ...heldSpread("p", PUTS, 1.5, { option_type: "PUT", strike: 7150 }), monitors: [{ threshold: 3 }] }] }));
    const [value, delta] = watched.monitors.map((m: { id: string }) => m.id) as [string, string];
    expect(linksOf(value)).toEqual([[], null]);
    expect(linksOf(delta)).toEqual([[added.positions[0].id], "leg"]);
  });

  it("adds its own beside another holding's rule, and refuses an exact copy of it", async () => {
    start();
    await holding("first", PUTS);
    const owned = await created(await h.call("/monitors", json({ strike_date: EXPIRY, option_type: "PUT", strike: 7150, threshold: 0.2 })));
    expect(linksOf(owned.id)[0]).toHaveLength(1);
    const copy = await post({ strike_date: EXPIRY, spreads: [heldSpread("second", PUTS, 1.5, { option_type: "PUT", strike: 7150 })].map((sp) => ({
      ...sp, monitors: [{ option_type: "PUT", strike: 7150, threshold: 0.2 }],
    })) });
    expect(copy.status).toBe(409);
    expect((await body(copy)).detail).toBe(
      `holding 'first' already has the rule |Δ| ≥ 0.20 on (${P7150}, option_delta): give this one a different threshold`,
    );
    expect([count("positions"), count("monitors")]).toEqual([1, 1]);
    const beside = await created(await post({ strike_date: EXPIRY, spreads: [heldSpread("second", PUTS, 1.5, { option_type: "PUT", strike: 7150 })] }));
    expect([count("positions"), count("monitors")]).toEqual([2, 3]);
    expect(linksOf(owned.id)[0]).toHaveLength(1);
    expect(linksOf(beside.monitors[1].id)).toEqual([[beside.positions[0].id], "leg"]);
  });

  it("leaves a kept watch rule unadopted while the holding is open, and adoptable once it closes", async () => {
    start();
    const watched = await watch([{ option_type: "PUT", strike: 7150, threshold: 0.15 }]);
    const kept = watched.monitors[0].id as string;
    const added = await created(await post({ strike_date: EXPIRY, spreads: [heldSpread("p", PUTS, 1.5, { option_type: "PUT", strike: 7150 })] }));
    // a later POST /positions adopts, and passes this one by: it sits beside the holding's own
    await holding("calls", CALLS);
    expect(linksOf(kept)).toEqual([[], null]);
    // closed, the holding's rules are unlinked and switched off; the watch rule is still a watch rule
    const closed = await h.call(`/positions/${added.positions[0].id}/close`, json({ exit: -0.5 }));
    expect(closed.status).toBe(200);
    expect(linksOf(kept)).toEqual([[], null]);
    expect(rule(kept)).toMatchObject({ enabled: 1, disabled_reason: null });
    for (const m of added.monitors) expect(rule(m.id)).toMatchObject({ enabled: 0, disabled_reason: "holding-closed" });
    // ...and adoptable like any other
    const next = await holding("again", PUTS);
    expect(linksOf(kept)).toEqual([[next.id], "leg"]);
  });

  it("adds a watched spread's rule beside a watch rule, and refuses an exact copy of one", async () => {
    start();
    await watch([{ threshold: 1.8 }]);
    const copy = await post({ strike_date: EXPIRY, spreads: [{ name: "p", legs: PUTS, held: false, monitors: [{ threshold: 1.8 }] }] });
    expect(copy.status).toBe(409);
    expect((await body(copy)).detail).toBe("monitor for (p, mid_price) already exists: |value| ≥ 1.80");
    await watch([{ threshold: 2 }]);
    expect(count("monitors")).toBe(2);
  });
});


/** `GET /spreads/quote` — any SPX structure priced live, in one bounded call (#452, ADR 0027). */
describe("GET /spreads/quote", () => {
  const D = EXPIRY.replaceAll("-", "");
  const code = (type: "CALL" | "PUT", strike: number) => buildSpxCode(EXPIRY, type, strike);
  const P6800 = code("PUT", 6800);
  const P6750 = code("PUT", 6750);
  const C7300 = code("CALL", 7300);
  const C7350 = code("CALL", 7350);
  /** Thursday 1 October 2026, 11:00 New York: in the regular session. */
  const SESSION = new Date("2026-10-01T15:00:00.000Z");
  const leg = (bid: number, ask: number, delta: number, over: Record<string, unknown> = {}) => ({
    bid_price: bid, ask_price: ask, mid_price: (bid + ask) / 2, option_delta: delta, option_gamma: 0.001,
    option_theta: -0.5, option_vega: 4, option_implied_volatility: 18, option_contract_size: 100, ...over,
  });
  const BOOK: Record<string, Record<string, unknown>> = {
    [P6800]: leg(10.5, 11, -0.2),
    [P6750]: leg(8.25, 8.75, -0.15),
    [C7300]: leg(2.5, 3, 0.2),
    [C7350]: leg(1.5, 2, 0.15),
  };
  const quotingBook = (book = BOOK, unknown: string[] = []) => counting((codes) => Promise.resolve({
    records: codes.filter((c) => c in book).map((c) => ({ code: c, ...book[c] })),
    unknown: codes.filter((c) => unknown.includes(c)),
  }));
  const at = (when: Date) => { h.now = when; };
  const ask = (...spreads: string[]) =>
    h.call(`/spreads/quote?${spreads.map((s) => `spread=${encodeURIComponent(s)}`).join("&")}`);
  const PUT_SPREAD = `${D}:-P6800,+P6750`;
  const CALL_SPREAD = `${D}:-C7300,+C7350x2`;

  it("prices two structures in ONE Provider call carrying every distinct leg once", async () => {
    const { asked, fetch } = quotingBook();
    start(fetch);
    at(SESSION);
    const resp = await ask(PUT_SPREAD, CALL_SPREAD, `${D}:-P6800`);
    const answer = await body(resp);
    expect(resp.status, JSON.stringify(answer)).toBe(200);
    expect(asked).toEqual([[C7300, C7350, P6750, P6800].sort()]);
    expect(answer.phase).toBe("regular");
    expect(answer.spreads.map((s: { legs: { code: string }[] }) => s.legs.map((l) => l.code)))
      .toEqual([[P6800, P6750], [C7300, C7350], [P6800]]);
  });

  it("answers each structure's value, natural fill, signed greeks and its legs", async () => {
    start(quotingBook().fetch);
    at(SESSION);
    const [puts, calls] = (await body(await ask(PUT_SPREAD, CALL_SPREAD))).spreads;
    expect(puts.expiry).toBe(EXPIRY);
    expect(puts.value).toBe(8.5 - 10.75);
    expect(puts.natural).toEqual({ bid: 8.25 - 11, ask: 8.75 - 10.5 });
    expect(puts.greeks.option_delta).toBeCloseTo(-0.15 + 0.2, 10);
    expect(puts.legs[0]).toMatchObject({
      side: "short", option_type: "PUT", strike: 6800, qty: 1, code: P6800,
      bid_price: 10.5, ask_price: 11, mid_price: 10.75, error: null, last_known: null,
    });
    // a quantity multiplies its leg's figures
    expect(calls.legs[1].qty).toBe(2);
    expect(calls.value).toBe(2 * 1.75 - 2.75);
    expect(calls.natural).toEqual({ bid: 2 * 1.5 - 3, ask: 2 * 2 - 2.5 });
    // the short strikes, as a combo on /quotes places them
    expect(calls.short_strikes.map((s: { code: string }) => s.code)).toEqual([C7300]);
  });

  it("draws the payoff from the entry given, else from the mid, else the shape alone", async () => {
    start(quotingBook({ ...BOOK, [P6750]: leg(0, 0, -0.15) }).fetch);
    at(SESSION);
    const [given, mid, shape] = (await body(await ask(`${PUT_SPREAD}@1.25`, CALL_SPREAD, PUT_SPREAD))).spreads;
    expect(given.payoff_basis).toBe("entry");
    expect(given.entry).toBe(1.25);
    expect(given.payoff.max_profit).toBe(1.25);
    expect(mid.payoff_basis).toBe("mid");
    // opened at the mid, a debit of 0.75: what it loses where neither call is in the money
    expect(mid.payoff.at_strikes[0]).toEqual({ spx: 7300, pnl: -0.75 });
    expect(shape.payoff_basis).toBe("shape");
    expect(shape.payoff).toMatchObject({ breakevens: null, max_profit: null, max_loss: null });
    expect(shape.payoff.at_strikes).toEqual([{ spx: 6750, pnl: -50 }, { spx: 6800, pnl: 0 }]);
  });

  it("dashes a leg quoted 0/0 and its structure's value and natural, and still sums its greeks", async () => {
    start(quotingBook({ ...BOOK, [P6750]: leg(0, 0, -0.15) }).fetch);
    const [puts] = (await body(await ask(PUT_SPREAD))).spreads;
    expect(puts.legs[1]).toMatchObject({ mid_price: null, error: "no two-sided quote" });
    expect(puts.value).toBeNull();
    expect(puts.natural).toBeNull();
    expect(puts.greeks.option_delta).toBeCloseTo(0.05, 10);
  });

  it("serves each leg's last regular-session close beside it, never summed", async () => {
    start(quotingBook({ ...BOOK, [P6750]: leg(0, 0, -0.15) }).fetch);
    // the short put watched alone: Wednesday's close at 16:14 New York, and a priced row at 16:30
    h.db.prepare(`insert into watch_samples (contracts, observed_on, dte, legs_mid, observed_at)
      values (?, '2026-09-30', 42, ?, '2026-09-30 20:14:00.000000')`).run(P6800, JSON.stringify({ [P6800]: 10.25 }));
    h.db.prepare(`insert into watch_samples (contracts, observed_on, dte, legs_mid, observed_at)
      values (?, '2026-09-29', 43, ?, '2026-09-29 20:14:00.000000')`).run(
      [P6750, P6800].sort().join(","), JSON.stringify({ [P6750]: 8, [P6800]: 10 }));
    const [puts] = (await body(await ask(PUT_SPREAD))).spreads;
    expect(puts.legs[0].last_known).toMatchObject({ price: 10.25, observed_on: "2026-09-30", timing: "close" });
    expect(puts.legs[1].last_known).toMatchObject({ price: 8, observed_on: "2026-09-29", timing: "close" });
    expect(puts.value).toBeNull();
    expect(puts.payoff_basis).toBe("shape");
  });

  it("fails only the structure holding a contract the Provider does not know", async () => {
    start(quotingBook(BOOK, [C7350]).fetch);
    at(SESSION);
    const [puts, calls] = (await body(await ask(PUT_SPREAD, `${CALL_SPREAD}@-1`))).spreads;
    expect(puts.error).toBeNull();
    expect(puts.value).not.toBeNull();
    expect(calls.error).toBe(`unknown contract: ${C7350}`);
    expect(calls).toMatchObject({ value: null, natural: null, payoff: null, payoff_basis: null });
    expect(calls.legs[1].error).toBe("unknown contract");
  });

  it("answers 502 in the error shape when the Provider is down", async () => {
    start(() => Promise.reject(new Error("connect ECONNREFUSED")));
    const resp = await ask(PUT_SPREAD);
    expect(resp.status).toBe(502);
    expect(await body(resp)).toEqual({ detail: "moomoo call failed: connect ECONNREFUSED" });
  });

  it.each([
    ["no spread", [], "give at least one spread"],
    ["a structure that is not the grammar", [`${D}-P6800`], "is not <expiry>:<legs>"],
    ["a leg that is not the grammar", [`${D}:-Q6800`], "leg 1 \"-Q6800\" is not"],
    // a strike of any length built `…PInfinity000` or `…P1e+21000` and went to the Provider (#453 review)
    ["a strike of seven digits", [`${D}:-P1000000`], "leg 1 \"-P1000000\" is not"],
    ["a strike of 400 digits", [`${D}:-P${"9".repeat(400)}`], "leg 1 \"-P999"],
    // POST /spreads' own refusals, in its words (owner's decision on #452)
    ["a contract named twice", [`${D}:-P6800,+P6750,-P6800`], "spread 1 names PUT 6800 twice: give the one leg a quantity"],
    ["a contract both short and long", [PUT_SPREAD, `${D}:-C7300,+C7300`], "spread 2 is both short and long CALL 7300"],
    ["an expiry that is no date", ["20261332:-P6800"], "invalid expiry"],
    ["quantity 0", [`${D}:-P6800x0`], "a quantity is 1 to 10, not 0"],
    ["quantity 11", [`${D}:-P6800x11`], "a quantity is 1 to 10, not 11"],
    ["an expired expiry", ["20260930:-P6800"], "20260930 has expired"],
    ["seven legs in one structure", [`${D}:-P6800,+P6750,-P6700,+P6650,-P6600,+P6550,-P6500`], "has 7 legs: at most 6"],
    ["33 legs in all", [...Array(5).fill(`${D}:-P6800,+P6750,-P6700,+P6650,-P6600,+P6550`), `${D}:-P6800,+P6750,-P6700`],
      "this request has 33 legs: at most 32 in one request"],
  ])("refuses %s with 422 and the reason, asking the Provider nothing", async (_, spreads, words) => {
    const { asked, fetch } = quotingBook();
    start(fetch);
    const resp = await ask(...spreads);
    const answer = await body(resp);
    expect(resp.status).toBe(422);
    expect(answer.detail).toContain(words);
    expect(asked).toEqual([]);
  });

  it("reads a raw + in the query, which arrives as a space, as long", async () => {
    start(quotingBook().fetch);
    const resp = await h.call(`/spreads/quote?spread=${D}:-P6800,+P6750`);
    expect(resp.status).toBe(200);
    expect((await body(resp)).spreads[0].legs[1].side).toBe("long");
  });

  it("answers the same request again within 5s from the same call, spending nothing", async () => {
    const { asked, fetch } = quotingBook();
    start(fetch);
    at(SESSION);
    const first = await body(await ask(PUT_SPREAD, CALL_SPREAD));
    at(new Date(SESSION.getTime() + 4999));
    // the same structures, the other way round and their legs reordered: the same request
    const again = await body(await ask(`${D}:+C7350x2,-C7300`, PUT_SPREAD));
    expect(asked).toHaveLength(1);
    expect(again.fetched_at).toBe(first.fetched_at);
    expect(again.spreads[1]).toEqual(first.spreads[0]);
    at(new Date(SESSION.getTime() + 5000));
    await ask(PUT_SPREAD, CALL_SPREAD);
    expect(asked).toHaveLength(2);
  });

  it("shares one call between the same contracts at another entry, each answer drawn at its own", async () => {
    // keyed on the contracts asked for, never the entry (owner's decision on #452): an agent trying
    // entries for one candidate spends one call, and each answer's payoff is its own entry's
    const { asked, fetch } = quotingBook();
    h = harness({ fetchQuotes: (codes) => fetch(codes), settings: { spreadQuoteCallsPer30s: 1 } });
    at(SESSION);
    const [first] = (await body(await ask(`${PUT_SPREAD}@1.25`))).spreads;
    at(new Date(SESSION.getTime() + 2000));
    const second = await ask(`${PUT_SPREAD}@2.5`);
    expect(second.status).toBe(200);
    const [other] = (await body(second)).spreads;
    expect(asked).toHaveLength(1);
    expect([first.entry, first.payoff.max_profit]).toEqual([1.25, 1.25]);
    expect([other.entry, other.payoff.max_profit]).toEqual([2.5, 2.5]);
    // and the cap, at 1, was never spent a second time: the same contracts grouped another way are free
    expect((await ask(`${D}:-P6800`, `${D}:+P6750`)).status).toBe(200);
    expect(asked).toHaveLength(1);
  });

  it("joins a call still in flight rather than making a second", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { asked, fetch } = quotingBook();
    start(async (codes) => { const answer = fetch(codes); await gate; return answer; });
    const both = Promise.all([ask(PUT_SPREAD), ask(PUT_SPREAD)]);
    release();
    expect((await both).map((r) => r.status)).toEqual([200, 200]);
    expect(asked).toHaveLength(1);
  });

  it("refuses the 13th uncached call inside 30s with 429 and the wait, and a cached one is free", async () => {
    const { asked, fetch } = quotingBook();
    start(fetch);
    at(SESSION);
    for (let i = 0; i < 12; i++) {
      at(new Date(SESSION.getTime() + i * 1000));
      expect((await ask(`${D}:-P${6000 + i * 5}`)).status).toBe(200);
    }
    expect(asked).toHaveLength(12);
    // a repeat of the last, inside its 5s, is answered without a call
    expect((await ask(`${D}:-P6055`)).status).toBe(200);
    const refused = await ask(`${D}:-P6800`);
    expect(refused.status).toBe(429);
    // the first call was at +0s and it is now +11s: the next is allowed 19 seconds from now
    expect(await body(refused)).toEqual({
      detail: "spread quotes are capped at 12 Provider calls in 30 seconds: the next is allowed in 19s",
    });
    expect(asked).toHaveLength(12);
    at(new Date(SESSION.getTime() + 30_000));
    expect((await ask(`${D}:-P6800`)).status).toBe(200);
  });

  it("caps at SPREAD_QUOTE_CALLS_PER_30S where .env says", async () => {
    const { fetch } = quotingBook();
    h = harness({ fetchQuotes: (codes) => fetch(codes), settings: { spreadQuoteCallsPer30s: 1 } });
    expect((await ask(PUT_SPREAD)).status).toBe(200);
    expect((await ask(CALL_SPREAD)).status).toBe(429);
  });

  it("shares one cap with the MCP door", async () => {
    const { asked, fetch } = quotingBook();
    h = harness({ fetchQuotes: (codes) => fetch(codes), settings: { spreadQuoteCallsPer30s: 1 } });
    expect((await ask(PUT_SPREAD)).status).toBe(200);
    const resp = await h.call("/mcp", {
      ...json({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "price_spreads", arguments: {
        structures: [{ expiry: D, legs: [{ side: "short", option_type: "CALL", strike: 7300 }] }],
      } } }),
      headers: { "Content-Type": "application/json" },
    });
    const { result } = await body(resp);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/answered 429: spread quotes are capped at 1 Provider calls/);
    expect(asked).toHaveLength(1);
  });

  it("wants the API's token", async () => {
    start(quotingBook().fetch);
    expect((await h.call(`/spreads/quote?spread=${encodeURIComponent(PUT_SPREAD)}`, { anonymous: true })).status)
      .toBe(401);
  });
});
