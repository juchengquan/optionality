/** One damaged holding or rule costs only itself, on all four reads of the book (#574).
 *
 *  Across routes rather than in each one's own suite, because the claim is about the four together: what
 *  `hydrate.ts` lets past, SOME read fails on, and it was never the same one. Each row here is a value
 *  only a hand edit, a bad import or a damaged restore leaves, set the way those set it: by SQL.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Harness, body, harness, json, pricedFetcher } from "../../../testing/harness.ts";

let h: Harness;
let warned: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warned = vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { warned.mockRestore(); h?.close(); });

const EXPIRY = "2026-12-18";
const SESSION = "2026-10-01T15:00:00Z"; // Thursday 11:00 New York
const OVERNIGHT = "2026-10-02T05:26:06.299Z"; // Friday 01:26, where a holding is valued by another path
const READS = ["/monitors", "/positions", "/positions/values", "/quotes"] as const;
const LIMITED = "between -1000000 and 1000000";

type Row = Record<string, unknown> & { id: string; name?: string; code?: string };

const made = async (path: string, payload: unknown) => {
  const resp = await h.call(path, json(payload));
  const data = await body(resp);
  expect(resp.status, JSON.stringify(data)).toBe(201);
  return data.id as string;
};

/** Two spreads held, a rule on each one's short leg, and a rule of the whole condor's value over both. */
async function book() {
  h = harness({ fetchQuotes: pricedFetcher });
  const legs = (type: string, short: number, long: number) => [
    { side: "short", option_type: type, strike: short }, { side: "long", option_type: type, strike: long },
  ];
  const holding = (name: string, held: unknown[]) =>
    made("/positions", { name, strike_date: EXPIRY, entry: 4, opened_at: "2026-09-01", legs: held });
  const rule = (option_type: string, strike: number) =>
    made("/monitors", { strike_date: EXPIRY, option_type, strike, field: "mid_price", threshold: 9 });
  return {
    calls: await holding("calls", legs("CALL", 8050, 8075)),
    puts: await holding("puts", legs("PUT", 7100, 7075)),
    onCalls: await rule("CALL", 8050),
    onPuts: await rule("PUT", 7100),
    span: await made("/monitors", {
      name: "span", strike_date: EXPIRY, threshold: 9, legs: [
        { sign: -1, option_type: "CALL", strike: 8050 }, { sign: 1, option_type: "CALL", strike: 8075 },
        { sign: -1, option_type: "PUT", strike: 7100 }, { sign: 1, option_type: "PUT", strike: 7075 },
      ],
    }),
  };
}

/** The four reads, each of which must answer. */
async function reads(): Promise<Record<(typeof READS)[number], Row[]>> {
  const found: Record<string, Row[]> = {};
  for (const path of READS) {
    const resp = await h.call(path);
    const data = await body(resp);
    expect([path, resp.status, data?.detail]).toEqual([path, 200, undefined]);
    found[path] = data as Row[];
  }
  return found as Record<(typeof READS)[number], Row[]>;
}

const byId = (rows: Row[], id: string) => rows.find((r) => r.id === id);

describe("a damaged holding", () => {
  it.each([
    ["a created time that is no time", "created_at = 'garbage'", "created_at must be a time"],
    ["legs that are null", "legs = 'null'", "legs must be a list"],
    ["a leg's infinite strike", `legs = '[{"side":"short","option_type":"CALL","strike":1e999}]'`,
      `legs[0].strike must be ${LIMITED}`],
    ["an infinite exit", "exit = 9e999", "exit must be a finite number or null"],
    ["an entry no figure can be made of", "entry = 1e308", `entry must be ${LIMITED}`],
    ["a count no number holds", "contracts = 1000000000000000000", `contracts must be ${LIMITED}`],
    ["the largest count SQLite holds", "contracts = 9223372036854775807", `contracts must be ${LIMITED}`],
  ])("with %s is listed by its reason, and everything else is served", async (_, damage, why) => {
    const ids = await book();
    h.db.exec(`update positions set ${damage} where name = 'calls'`);
    const reason = `position calls cannot be read: ${why}`;
    for (const now of [SESSION, OVERNIGHT]) {
      h.now = new Date(now);
      const found = await reads();
      for (const path of ["/positions", "/positions/values"] as const) {
        expect(found[path]).toHaveLength(2);
        expect(byId(found[path], ids.calls)).toMatchObject({ name: "calls", legs: [], unreadable: reason });
        expect(byId(found[path], ids.puts)).toMatchObject({ entry: 4, contracts: 1, unreadable: null });
      }
      // 3.00 − 1.50, and what the credit of 4.00 has made of it
      expect(byId(found["/positions/values"], ids.puts)).toMatchObject({ cost_to_close: 1.5, pnl: 250 });
      expect(byId(found["/positions/values"], ids.calls)).toMatchObject({ cost_to_close: null, valued_reason: reason });
      expect(found["/monitors"].map((m) => m.id).sort()).toEqual([ids.onCalls, ids.onPuts, ids.span].sort());
      expect(byId(found["/quotes"], ids.onCalls)).toMatchObject({ watched: 5 });
      expect(byId(found["/quotes"], ids.onPuts)).toMatchObject({ watched: 3 });
      expect(byId(found["/quotes"], ids.span)).toMatchObject({ combo_value: -4.5 });
    }
  });

  it("serves no count a reply could not hold exactly, and any other as it is stored", async () => {
    const ids = await book();
    h.db.exec("update positions set contracts = 9223372036854775807 where name = 'calls'");
    expect(byId((await reads())["/positions"], ids.calls)!.contracts).toBeNull();
    h.db.exec("update positions set contracts = 1000001 where name = 'calls'");
    expect(byId((await reads())["/positions"], ids.calls)!.contracts).toBe(1000001);
  });

  it.each([
    ["an infinite exit", "exit = 9e999", "exit must be a finite number or null"],
    ["an exit that is text", "exit = 'abc'", "exit must be a number or null"],
    ["a created time that is no time", "created_at = 'garbage'", "created_at must be a time"],
  ])("closed, with %s is listed by its reason too", async (_, damage, why) => {
    const ids = await book();
    expect((await h.call(`/positions/${ids.calls}/close`, json({ exit: 1 }))).status).toBe(200);
    h.db.exec(`update positions set ${damage} where name = 'calls'`);
    const found = await reads();
    expect(byId(found["/positions"], ids.calls)).toMatchObject({
      name: "calls", closed_on: "2026-10-02", realized_points: null,
      unreadable: `position calls cannot be read: ${why}`,
    });
    expect(found["/positions/values"].map((p) => [p.id, p.cost_to_close])).toEqual([[ids.puts, 1.5]]);
    // the close switched off the two rules it took
    expect(found["/quotes"].map((q) => q.id)).toEqual([ids.onPuts]);
  });

  it.each([
    ["no legs at all", "legs = '[]'"],
    ["a corrected time that is no time", "qty_corrected_at = 'garbage'"],
    ["no contracts", "contracts = 0"],
  ])("but not one with %s, which reads as it always did", async (_, stored) => {
    const ids = await book();
    h.db.exec(`update positions set ${stored} where name = 'calls'`);
    const found = await reads();
    for (const path of ["/positions", "/positions/values"] as const) {
      expect(byId(found[path], ids.calls)).toMatchObject({ unreadable: null });
    }
    // ...its history too, which is where a corrected time is said: one that is no time is not said
    const history = await h.call(`/positions/${ids.calls}/samples`);
    expect([history.status, (await body(history)).qty_corrected_at]).toEqual([200, null]);
  });

  it("nor one closed on a day that is no date", async () => {
    const ids = await book();
    h.db.exec("update positions set closed_on = 'garbage', exit = 1 where name = 'calls'");
    expect(byId((await reads())["/positions"], ids.calls)).toMatchObject({
      closed_on: "garbage", unreadable: null, realized_points: 3,
    });
  });
});

describe("a damaged rule", () => {
  it.each([
    ["a leg's sign of 2", "span", `legs = '[{"sign":2,"option_type":"CALL","strike":8050}]'`, "legs[0].sign must be 1 or -1",
      { legs: [{ sign: 2, option_type: "CALL", strike: 8050 }] }],
    ["an infinite threshold", "onCalls", "threshold = 9e999", `threshold must be ${LIMITED}`, { threshold: null }],
    ["a threshold past the limit", "onCalls", "threshold = 1e300", `threshold must be ${LIMITED}`, { threshold: 1e300 }],
    ["a created time that is no time", "onCalls", "created_at = 'garbage'", "created_at must be a time",
      { created_at: null }],
    ["an infinite strike", "onCalls", "strike = -9e999", `strike must be ${LIMITED}`, { strike: null }],
    ["a leg's infinite strike", "span", `legs = '[{"sign":1,"option_type":"CALL","strike":1e999}]'`,
      `legs[0].strike must be ${LIMITED}`, { legs: [] }],
    ["legs that are not JSON", "span", "legs = '{not json'", "legs must be JSON", { legs: [] }],
    ["legs that are a number no JavaScript number holds", "span", "legs = 1000000000000000000", "legs must be a list",
      { legs: [] }],
    ["a strike date that is no date", "onCalls", "strike_date = 'garbage'", "strike_date must be a date",
      { strike_date: "garbage" }],
    ["a last alarm that is no time", "onCalls", "last_alarm_at = 'garbage'", "last_alarm_at must be a time or null", {}],
    ["a scope that is bytes", "onCalls", "scope = x'01'", "scope must be text or null", { scope: null }],
  ] as const)("with %s is listed with what can be sent, and left out of the prices", async (_, which, damage, why, served) => {
    const ids = await book();
    h.db.exec(`update monitors set ${damage} where id = '${ids[which]}'`);
    const found = await reads();
    expect(found["/monitors"]).toHaveLength(3);
    expect(byId(found["/monitors"], ids[which])).toMatchObject({ enabled: true, ...served });
    expect(byId(found["/monitors"], ids.onPuts)).toMatchObject({ threshold: 9, strike: 7100 });

    const left = [ids.onCalls, ids.onPuts, ids.span].filter((id) => id !== ids[which]);
    expect(found["/quotes"].map((q) => q.id).sort()).toEqual(left.sort());
    expect(byId(found["/quotes"], ids.onPuts)).toMatchObject({ watched: 3 });
    // both holdings, valued as ever
    expect(found["/positions/values"].map((p) => p.cost_to_close).sort()).toEqual([1.5, 3]);

    // said in the log, with the reader's words, by the name of the rule
    const code = which === "span" ? "span" : "US.SPXW261218C8050000";
    expect(warned.mock.calls.map((c: unknown[]) => [c[0], (c[1] as Error).message]))
      .toEqual([[`cannot read monitor ${code}:`, `monitor ${code} cannot be read: ${why}`]]);
  });

  it.each([
    ["last_value = 9e999", { last_value: null }],
    ["last_checked_at = 'garbage'", { last_checked_at: null }],
  ])("is none for %s, which the next sweep writes over: priced, and the figure left empty", async (stored, served) => {
    const ids = await book();
    h.db.exec(`update monitors set ${stored} where id = '${ids.onCalls}'`);
    const found = await reads();
    expect(byId(found["/monitors"], ids.onCalls)).toMatchObject(served);
    expect(found["/quotes"]).toHaveLength(3);
    expect(warned).not.toHaveBeenCalled();
  });

  it("asks the Provider nothing where every rule is damaged", async () => {
    await book();
    h.db.exec("update monitors set threshold = 9e999");
    h.close();
    let asked = 0;
    h = harness({ fetchQuotes: (codes) => { asked += 1; return pricedFetcher(codes); } });
    h.db.exec(`insert into monitors (id, code, strike_date, option_type, strike, field, threshold, enabled, triggered, created_at)
      values ('m', 'US.SPXW261218C8050000', '${EXPIRY}', 'CALL', 8050, 'mid_price', 9e999, 1, 0, '2026-09-01 00:00:00.000000')`);
    const resp = await h.call("/quotes");
    expect([resp.status, await body(resp), asked]).toEqual([200, [], 0]);
  });

  it("stops no holding beside it being recorded, closed or deleted", async () => {
    const ids = await book();
    // linked to nothing, so each of the three looks at it for a holding it may have been watching
    h.db.exec(`insert into monitors (id, code, strike_date, option_type, strike, field, threshold, legs, enabled, triggered, created_at)
      values ('orphan', 'orphan', '${EXPIRY}', 'CMB', 0, 'mid_price', 2, '[{"sign":2}]', 1, 0, '2026-09-01 00:00:00.000000')`);
    await made("/positions", {
      name: "third", strike_date: EXPIRY, legs: [{ side: "long", option_type: "CALL", strike: 8200 }],
    });
    await made("/monitors", { strike_date: EXPIRY, option_type: "CALL", strike: 8200, threshold: 0.2 });
    expect((await h.call(`/positions/${ids.calls}/close`, json({}))).status).toBe(200);
    expect((await h.call(`/positions/${ids.puts}`, { method: "DELETE" })).status).toBe(204);
  });

  it("is still switched off, and answered for, by a PATCH", async () => {
    const ids = await book();
    h.db.exec(`update monitors set threshold = 9e999 where id = '${ids.onCalls}'`);
    const patch = (payload: unknown) => h.call(`/monitors/${ids.onCalls}`, { ...json(payload), method: "PATCH" });
    const muted = await patch({ enabled: false });
    expect([muted.status, await body(muted)]).toMatchObject([200, { enabled: false, threshold: null }]);
    // ...and mended, by typing what it should have been
    const mended = await patch({ enabled: true, threshold: 8 });
    expect([mended.status, await body(mended)]).toMatchObject([200, { enabled: true, threshold: 8 }]);
    expect((await reads())["/quotes"]).toHaveLength(3);
  });

  it.each(["9e999", "-9e999", "'garbage'", "''", "x'0102'", "x''"])(
    "with a threshold of %s is switched off by hand, one nobody typed being nobody's to refuse", async (stored) => {
      const ids = await book();
      h.db.exec(`update monitors set threshold = ${stored} where id = '${ids.onCalls}'`);
      const muted = await h.call(`/monitors/${ids.onCalls}`, { ...json({ enabled: false }), method: "PATCH" });
      expect([muted.status, await body(muted)]).toMatchObject([200, { enabled: false, disabled_reason: "manual", threshold: null }]);
    });
});

describe("text that is not UTF-8", () => {
  it("is served with the replacement character, and nothing else is written over it", async () => {
    const ids = await book();
    h.db.exec(`update monitors set scope = cast(x'61ff62' as text) where id = '${ids.onCalls}'`);
    h.db.exec(`update positions set strategy = cast(x'63e28264' as text) where id = '${ids.calls}'`);
    const found = await reads();
    expect(byId(found["/monitors"], ids.onCalls)).toMatchObject({ scope: "a\ufffdb" });
    expect(byId(found["/positions"], ids.calls)).toMatchObject({ strategy: "c\ufffdd", unreadable: null });

    // a change to another column leaves what is stored in this one exactly as it is
    const rule = await h.call(`/monitors/${ids.onCalls}`, { ...json({ threshold: 8 }), method: "PATCH" });
    const held = await h.call(`/positions/${ids.calls}`, { ...json({ entry: 5 }), method: "PATCH" });
    expect([rule.status, held.status]).toEqual([200, 200]);
    const hex = (table: string, column: string, id: string) =>
      (h.db.prepare(`select hex(${column}) as stored from ${table} where id = ?`).get(id) as { stored: string }).stored;
    expect([hex("monitors", "scope", ids.onCalls), hex("positions", "strategy", ids.calls)]).toEqual(["61FF62", "63E28264"]);
  });
});

describe("an Entry too small for a share", () => {
  it("leaves the book answering, with no share captured", async () => {
    // 5e-324 is the smallest number there is, and no limit refuses one: the share of it is infinite
    const ids = await book();
    const legs = [{ side: "short", option_type: "CALL", strike: 8050 }];
    const tiny = await made("/positions", { name: "tiny", strike_date: EXPIRY, entry: 5e-324, legs });
    const found = await reads();
    expect(byId(found["/positions/values"], tiny)).toMatchObject({ entry: 5e-324, cost_to_close: 5, captured: null });
    expect(byId(found["/positions/values"], ids.puts)).toMatchObject({ captured: 0.625 });
  });
});

describe("any column of either table", () => {
  it.each(["monitors", "positions"] as const)("of %s may hold bytes, text of any kind or an infinity, and the four still answer", async (table) => {
    const ids = await book();
    const columns = (h.db.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    const [id, healthy] = table === "monitors" ? [ids.onCalls, ids.onPuts] : [ids.calls, ids.puts];
    // the id names the row; nothing else is left out, so a column added later is asked about too
    for (const column of columns.filter((c) => c !== "id")) {
      for (const damage of ["x'0102'", "'garbage'", "9e999", "cast(x'ff' as text)"]) {
        h.db.exec(`savepoint one; update ${table} set ${column} = ${damage} where id = '${id}'`);
        const found = await reads();
        for (const path of table === "monitors" ? ["/monitors", "/quotes"] as const : ["/positions", "/positions/values"] as const) {
          expect(byId(found[path], healthy), `${column} = ${damage} on ${path}`).toBeDefined();
        }
        expect(found["/monitors"]).toHaveLength(3);
        expect(found["/positions"]).toHaveLength(2);
        h.db.exec("rollback to one; release one");
      }
    }
  });
});
