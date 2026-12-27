/** What a sweep does to HOLDINGS: the daily sample, and the target and manage-by notices.
 *
 *  All are `positions.ts`'s and none is an alarm. They are driven through `MonitorSweeper`
 *  anyway, and deliberately: the batch they read is the sweep's batch, the instant they stamp is
 *  the sweep's instant, and a unit test that handed `recordSamples` a record it built itself would
 *  stop proving the thing that actually broke twice — that a Position's legs are IN the batch.
 *
 *  These 494 lines lived in `sweeper.test.ts` because that is where the sweep was, which is how
 *  the sampler's tests ended up somewhere nobody looking for them would read. The fixture they
 *  share with that suite is `testing/sweep.ts`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildSpxCode } from "optionality/domain/contract";
import { volAttribution, type VolSample } from "optionality/domain/vol";
import { createDatabase, openDatabase } from "../db/open.ts";
import { findPosition, listPositionSamples } from "../db/queries/index.ts";
import { toPosition } from "../hydrate.ts";
import { toSqliteJson } from "../db/values.ts";
import { settingsFor, type Settings } from "../env.ts";
import { type NotifySender, Outbox } from "../notify.ts";
import type { QuoteRecord } from "optionality/quotes";
import { type FakeProvider, fakeFetcher } from "../../testing/harness.ts";
import {
  SINGLE_CODE as CODE, SWEEP_SETTINGS, insertMonitor, quoting,
} from "../../testing/sweep.ts";
import { MonitorSweeper } from "./index.ts";

let dir: string;
let db: ReturnType<typeof createDatabase>;
let now: Date;
let sent: string[];
/** the last sweeper's, stopped after each test: what a test leaves waiting must not arrive in the next */
let outbox: Outbox | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "optionality-positions-"));
  db = createDatabase(join(dir, "test.db"));
  now = new Date("2026-10-01T05:00:00Z");
  sent = [];
});
afterEach(() => {
  outbox?.stop();
  outbox = undefined;
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const daysFromNow = (n: number) =>
  new Date(now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
const future = () => daysFromNow(30);
const past = () => daysFromNow(-1);

const monitor = (over: Record<string, unknown> = {}) =>
  insertMonitor(db, { strike_date: future(), ...over });

const sweeper = (
  fetchQuotes: FakeProvider, over: Partial<Settings> = {},
  /** overridden only where the test is about a send that FAILS, which a collecting fake cannot do */
  send: NotifySender = (text) => { sent.push(text); },
) => {
  const settings = settingsFor({ ...SWEEP_SETTINGS, ...over });
  outbox = new Outbox({ settings, send, now: () => now });
  return new MonitorSweeper({ db, settings, fetchQuotes: fakeFetcher(fetchQuotes), outbox, now: () => now });
};

describe("positions in the batch", () => {
  it("fetches a held position's legs even when nothing alarms on them", async () => {
    // the dashboard values a position from this same fetch, and a held position must not read as
    // "—" merely because you happen not to be watching it
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values (?, 'held', 'credit_spread', ?, 1, 2.0, ?, '2026-08-01 00:00:00.000000')`,
    ).run("p".repeat(32), future(), toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8050 },
      { side: "long", option_type: "CALL", strike: 8075 },
    ]));
    monitor();
    const asked: string[][] = [];
    await sweeper((codes) => {
      asked.push(codes);
      return Promise.resolve(codes.map((c) => ({ code: c, name: c, option_delta: 0.1 })));
    }).sweep();

    expect(asked[0]).toEqual([
      CODE, buildSpxCode(future(), "CALL", 8050), buildSpxCode(future(), "CALL", 8075),
    ].sort());
  });

  it("widens the batch only — the alarm loop still runs over the active monitors", async () => {
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values (?, 'held', 'credit_spread', ?, 1, 2.0, ?, '2026-08-01 00:00:00.000000')`,
    ).run("p".repeat(32), future(), toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8050 },
    ]));
    // no monitors at all: the position's legs are fetched and nothing alarms
    const asked: string[][] = [];
    const s = sweeper((codes) => {
      asked.push(codes);
      return Promise.resolve(
        codes.map((c) => ({ code: c, name: c, option_delta: 0.99 } as QuoteRecord)),
      );
    });
    await s.sweep();
    expect(sent).toEqual([]);
    expect(s.health.lastSweepOk()).toBe(true);
    expect(asked[0]).toEqual([buildSpxCode(future(), "CALL", 8050)]);
  });
});

describe("recording what a Position was worth", () => {
  /** One observation per Position per market day, so the √T decay shape can be checked against
   *  this book rather than defended on arithmetic — it had one confirming observation when it was
   *  chosen (ADR 0011). Nothing reads these yet; that is the point of starting now. */
  const held = (name: string, over: Partial<{ strike_date: string; legs: unknown }> = {}) => {
    const id = name.padEnd(32, "0");
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at,
                              opened_at, manage_notified_at)
       values (?, ?, null, ?, 1, 2.0, ?, '2026-08-01 00:00:00.000000', null, null)`,
    ).run(id, name, over.strike_date ?? future(), toSqliteJson(over.legs ?? [
      { side: "short", option_type: "CALL", strike: 8050 },
      { side: "long", option_type: "CALL", strike: 8075 },
    ]));
    return id;
  };
  const samples = () => db.prepare(
    "select position_id, observed_on, dte, cost_to_close from position_samples order by position_id",
  ).all() as { position_id: string; observed_on: string; dte: number; cost_to_close: number }[];

  const spread = (sold: number, bought: number): FakeProvider => (codes) =>
    Promise.resolve(codes.map((c) => ({
      code: c, name: c,
      mid_price: c === buildSpxCode(future(), "CALL", 8050) ? sold : bought,
    })));

  // inside the hours a sample may be taken in (11:00 in New York, the same market day as the
  // file's 01:00 clock): the file's clock is the small hours, which is now when nothing is written
  beforeEach(() => { now = new Date("2026-10-01T15:00:00Z"); });

  it("writes one row per Position, with the Cost to close and the dashboard's DTE", async () => {
    const id = held("held");
    await sweeper(spread(5.0, 1.0)).sweep();

    // sold 5.00 and bought 1.00: 4.00 to buy the spread back
    expect(samples()).toEqual([
      { position_id: id, observed_on: "2026-10-01", dte: 30, cost_to_close: 4 },
    ]);
  });

  it("keeps the LAST sweep of a market day, not the first", async () => {
    // the sweep runs every 60 seconds and a day of samples is a day, not 1,440 of them. Last
    // rather than first because the service runs through the close, so the row converges on the
    // settled mark instead of the opening spread.
    const id = held("held");
    await sweeper(spread(5.0, 1.0)).sweep();
    now = new Date("2026-10-01T19:55:00Z");
    await sweeper(spread(4.0, 1.0)).sweep();

    expect(samples()).toEqual([
      { position_id: id, observed_on: "2026-10-01", dte: 30, cost_to_close: 3 },
    ]);
  });

  /** The held spread priced at codes fixed by the caller — so moving the clock does not move the
   *  contracts — with both vol readings unless `without` names one. */
  const pricing = (short: string, sold: number, without?: "iv" | "vega"): FakeProvider => (codes) =>
    Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === short ? sold : 1.0,
      ...(without === "iv" ? {} : { option_implied_volatility: 14.5 }),
      ...(without === "vega" ? {} : { option_vega: 4.25 }),
    })));
  const rows = () => db.prepare(
    `select observed_on, cost_to_close, observed_at,
            legs_iv is not null as iv, legs_vega is not null as vega
     from position_samples order by observed_on`,
  ).all();

  it("stamps every write with the sweep's own instant", async () => {
    // so a chart can tell a close from a point filled after hours (ADR 0011)
    held("held");
    await sweeper(spread(5.0, 1.0)).sweep(); // 11:00 EDT on 2026-10-01
    expect(db.prepare("select observed_at from position_samples").get())
      .toEqual({ observed_at: "2026-10-01 15:00:00.000000" });
  });

  it("never changes a complete row outside the hours, however the mark moves", async () => {
    // a settled close stays the close. The hazard the sweeper's own expiry comment names is here
    // too: 22:00 on a New York Thursday is Friday in UTC, and the row is still Thursday's
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    await sweeper(pricing(short, 5.0)).sweep(); // 11:00 on 2026-10-01
    now = new Date("2026-10-02T02:00:00Z"); // 22:00 on 2026-10-01 in New York, Friday in UTC
    await sweeper(pricing(short, 3.0)).sweep();

    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: 4, observed_at: "2026-10-01 15:00:00.000000", iv: 1, vega: 1 },
    ]);
  });

  it("takes a holding's FIRST sample whatever the hour, and leaves it alone after", async () => {
    // the owner records a trade in the Singapore morning, which is New York's evening after the
    // close of the day it was put on. Under the hours alone its first row would be the next day's,
    // never its Opened day, and the vol chain — which must start on Opened — would never start
    // (takesSample). The evening's row is dated the market day, as every row is.
    now = new Date("2026-10-02T00:30:00Z"); // 20:30 on 2026-10-01 in New York
    const id = held("recorded-late");
    const short = buildSpxCode(future(), "CALL", 8050);
    await sweeper(pricing(short, 5.0)).sweep();
    now = new Date("2026-10-02T00:45:00Z"); // 20:45, a moved mark, and the row now exists
    await sweeper(pricing(short, 4.0)).sweep();

    // ...with its vol and no price: 20:30 is GTH, and an overnight price is no day's close (#416)
    expect(samples()).toEqual([
      { position_id: id, observed_on: "2026-10-01", dte: 31, cost_to_close: null },
    ]);
    expect(rows()[0]).toMatchObject({ observed_at: "2026-10-02 00:30:00.000000", iv: 1, vega: 1 });
  });

  it("fills a day whose session was missed whole, after the hours, and marks it", async () => {
    // a reboot waiting at the FileVault login, OpenD waiting for one: no sweep ran in the session,
    // and a day with no row is a hole that blanks the Vol part for good (vol.ts). The fill is
    // written once and then left alone like any complete row.
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    await sweeper(pricing(short, 5.0)).sweep(); // 11:00 on 2026-10-01
    now = new Date("2026-10-03T00:30:00Z"); // 20:30 on 2026-10-02: its whole session missed
    await sweeper(pricing(short, 4.0)).sweep();
    now = new Date("2026-10-03T00:45:00Z");
    await sweeper(pricing(short, 3.0)).sweep();

    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: 4, observed_at: "2026-10-01 15:00:00.000000", iv: 1, vega: 1 },
      // Friday 20:30: nothing trades, and no price is stored but a regular session's (#416)
      { observed_on: "2026-10-02", cost_to_close: null, observed_at: "2026-10-03 00:30:00.000000", iv: 1, vega: 1 },
    ]);
  });

  it("never 'completes' a priced row after the close: the GTH reading would blank its price (#416)", async () => {
    // the row is written whole, and after the close no reading has a price; trading the session's
    // Cost to close for the evening's vega would cost the day its close, so the row stays as it is
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    await sweeper(pricing(short, 5.0, "vega")).sweep(); // 11:00: the vegas withheld all session
    now = new Date("2026-10-02T00:30:00Z"); // 20:30 the same market day, GTH
    await sweeper(pricing(short, 4.5)).sweep();

    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: 4, observed_at: "2026-10-01 15:00:00.000000", iv: 1, vega: 0 },
    ]);
  });

  it("stores no price from a GTH sweep, keeps its vol, and never replaces a stored close (#416)", async () => {
    // Sunday 20:15 New York starts Monday's GTH, and moomoo quotes SPX options live: the first sweep
    // fills Sunday's costless row with its vol, never its 3.40; Monday 00:00 fills Monday's the same
    // way; and Friday's close, priced in the session, is never touched by either
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    now = new Date("2026-10-02T19:00:00Z"); // Friday 15:00 EDT, the session
    await sweeper(pricing(short, 5.0)).sweep();
    now = new Date("2026-10-03T00:30:00Z"); // Friday 20:30: priced by a fake, never by the session
    await sweeper(pricing(short, 3.0)).sweep();
    now = new Date("2026-10-05T00:15:07Z"); // Sunday 20:15:07 EDT, GTH
    await sweeper(pricing(short, 4.4)).sweep();
    now = new Date("2026-10-05T04:00:06Z"); // Monday 00:00 EDT, GTH
    await sweeper(pricing(short, 4.05)).sweep();

    expect(rows()).toEqual([
      { observed_on: "2026-10-02", cost_to_close: 4, observed_at: "2026-10-02 19:00:00.000000", iv: 1, vega: 1 },
      { observed_on: "2026-10-04", cost_to_close: null, observed_at: "2026-10-05 00:15:07.000000", iv: 1, vega: 1 },
      { observed_on: "2026-10-05", cost_to_close: null, observed_at: "2026-10-05 04:00:06.000000", iv: 1, vega: 1 },
    ]);
  });

  it("does not 'complete' a row from a sweep missing the other map", async () => {
    // the row is written whole, so this would trade the stored IV for the missing vega
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    await sweeper(pricing(short, 5.0, "vega")).sweep();
    now = new Date("2026-10-02T00:30:00Z");
    await sweeper(pricing(short, 4.5, "iv")).sweep();

    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: 4, observed_at: "2026-10-01 15:00:00.000000", iv: 1, vega: 0 },
    ]);
  });

  it("starts the vol chain on the Opened day for a trade recorded after the close", async () => {
    // the regression the hours alone caused, end to end: volAttribution returns null unless the
    // first sample is dated Opened. Recorded at 20:30 on its Opened day, the holding has that row,
    // and the next day's session row completes a chain the Vol part can be read from.
    const strike = "2026-10-31";
    const sold = buildSpxCode(strike, "CALL", 8050);
    const id = "late".padEnd(32, "0");
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at,
                              opened_at, manage_notified_at)
       values (?, 'late', null, ?, 1, 2.0, ?, '2026-10-02 00:30:00.000000', '2026-10-01', null)`,
    ).run(id, strike, toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8050 },
      { side: "long", option_type: "CALL", strike: 8075 },
    ]));
    const book = (soldIv: number): FakeProvider => (codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === sold ? 5.0 : 1.0,
      option_implied_volatility: c === sold ? soldIv : 11.0, option_vega: c === sold ? 1.4 : 0.9,
    })));

    now = new Date("2026-10-02T00:30:00Z"); // 20:30 on the Opened day, after the close
    await sweeper(book(10.5)).sweep();
    now = new Date("2026-10-02T15:00:00Z"); // 11:00 the next day, in the session
    await sweeper(book(11.5)).sweep();

    const chain: VolSample[] = listPositionSamples(db, id).map((s) => ({
      observed_on: s.observed_on, dte: s.dte,
      legs_iv: s.legs_iv === null ? null : JSON.parse(s.legs_iv),
      legs_vega: s.legs_vega === null ? null : JSON.parse(s.legs_vega),
    }));
    const attributed = volAttribution(chain, toPosition(findPosition(db, id)!));
    expect(attributed).not.toBeNull();
    expect(attributed).toMatchObject({ from: "2026-10-01", to: "2026-10-02", days: 1 });
  });

  it("settles on the close: a mark that moves after 16:15 does not move the day's row", async () => {
    // SPXW trades again from about 20:15 in Global Trading Hours, and until this the day's row was
    // rewritten by every overnight mark that differed, up to New York's midnight — so the row that
    // survived was whatever traded last before it, not the close the burndown says it is. 16:15 is
    // the options' close, a quarter hour after the stocks'.
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    now = new Date("2026-10-01T20:14:45Z"); // 16:14:45 EDT
    await sweeper(pricing(short, 5.0)).sweep();
    now = new Date("2026-10-01T20:15:00Z"); // 16:15:00 EDT, the close itself, still in
    await sweeper(pricing(short, 4.5)).sweep();
    now = new Date("2026-10-01T20:15:15Z"); // the next sweep, after the close
    await sweeper(pricing(short, 4.0)).sweep();
    now = new Date("2026-10-02T01:30:00Z"); // 21:30, overnight trading, same market day
    await sweeper(pricing(short, 3.0)).sweep();

    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: 3.5, observed_at: "2026-10-01 20:15:00.000000", iv: 1, vega: 1 },
    ]);
  });

  it("fills a day before the open, and the session then writes over it", async () => {
    // a day with no row is filled whenever it is first seen, the small hours included; inside the
    // hours the row is written freely again, so the session's figures replace the overnight ones
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    now = new Date("2026-10-01T13:29:59Z"); // 09:29:59 EDT, no row for the day yet
    await sweeper(pricing(short, 5.0)).sweep();
    now = new Date("2026-10-01T13:30:00Z"); // 09:30, the session
    await sweeper(pricing(short, 4.5)).sweep();

    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: 3.5, observed_at: "2026-10-01 13:30:00.000000", iv: 1, vega: 1 },
    ]);
  });

  it("leaves a provisional fill alone before the open: only a missing row is filled then", async () => {
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    now = new Date("2026-10-01T04:05:00Z"); // 00:05 EDT, the first sweep of the day
    await sweeper(pricing(short, 5.0)).sweep();
    now = new Date("2026-10-01T09:00:00Z"); // 05:00 EDT, a moved overnight mark
    await sweeper(pricing(short, 4.0)).sweep();

    // the fill keeps its vol and no price: 00:05 is GTH (#416)
    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: null, observed_at: "2026-10-01 04:05:00.000000", iv: 1, vega: 1 },
    ]);
  });

  it("replaces the midnight fill with the evening's after a session missed whole", async () => {
    // the first sweep after New York's midnight fills the day from overnight marks, and that row is
    // complete; the session is then missed, and the service is back at 20:30. Without this the day
    // would keep its 00:05 overnight mark rather than the post-close reading
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    now = new Date("2026-10-01T04:05:00Z"); // 00:05 EDT: the midnight fill, provisional
    await sweeper(pricing(short, 5.0)).sweep();
    now = new Date("2026-10-02T00:30:00Z"); // 20:30 EDT the same market day: the session was missed
    await sweeper(pricing(short, 4.0)).sweep();
    now = new Date("2026-10-02T00:45:00Z"); // and now settled, so a later mark does not move it
    await sweeper(pricing(short, 3.0)).sweep();

    // neither with a price: both readings are GTH's (#416)
    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: null, observed_at: "2026-10-02 00:30:00.000000", iv: 1, vega: 1 },
    ]);
  });

  it("restamps a weekend's midnight fill in the hours, though nothing moved", async () => {
    // a Saturday's row is filled just after midnight and nothing trades all day, so the "only when
    // something differs" check would skip every write and leave it stamped as an overnight mark
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    now = new Date("2026-10-03T04:05:00Z"); // 00:05 EDT on Saturday 3 October
    await sweeper(pricing(short, 5.0)).sweep();
    now = new Date("2026-10-03T15:00:00Z"); // 11:00 EDT, the same figures
    await sweeper(pricing(short, 5.0)).sweep();
    const restamped = rows();
    now = new Date("2026-10-03T16:00:00Z"); // 12:00, still the same: settled now, so no write
    await sweeper(pricing(short, 5.0)).sweep();

    // a weekend's row has no price, whoever quotes one (#416)
    expect(restamped).toEqual([
      { observed_on: "2026-10-03", cost_to_close: null, observed_at: "2026-10-03 15:00:00.000000", iv: 1, vega: 1 },
    ]);
    expect(rows()).toEqual(restamped);
  });

  it("leaves a row settled after the close alone up to midnight", async () => {
    held("held");
    const short = buildSpxCode(future(), "CALL", 8050);
    now = new Date("2026-10-02T00:30:00Z"); // 20:30 EDT on 1 October: the day's first row, settled
    await sweeper(pricing(short, 5.0)).sweep();
    now = new Date("2026-10-02T03:59:59Z"); // 23:59:59 EDT, a moved mark
    await sweeper(pricing(short, 3.0)).sweep();

    expect(rows()).toEqual([
      { observed_on: "2026-10-01", cost_to_close: null, observed_at: "2026-10-02 00:30:00.000000", iv: 1, vega: 1 },
    ]);
  });

  it("records a Position whose Opened nobody has entered yet", async () => {
    // the sample is raw: (DTE, Cost to close) means something without an Opened, and filling the
    // Opened in later makes the history it already collected interpretable. Waiting for the field
    // would throw away the days between.
    held("unopened");
    await sweeper(spread(5.0, 1.0)).sweep();
    expect(samples()).toHaveLength(1);
    const p = db.prepare("select opened_at from positions").get() as { opened_at: string | null };
    expect(p.opened_at).toBeNull();
  });

  it("skips a Position it could not price, QUIETLY", async () => {
    // one unpriced leg and the Cost to close is unknown, not zero — the same all-or-nothing rule
    // the dashboard holds to. A half-priced observation would quietly bend the curve.
    //
    // With nothing else read either there is no row to write: #380 writes one with an EMPTY cost
    // only to keep a vol reading. The silence is the half worth asserting — a mutation sweep once
    // found this test could not tell "skipped" from "failed and logged" on every sweep.
    const errors: unknown[][] = [];
    const realError = console.error;
    console.error = (...args: unknown[]) => { errors.push(args); };
    try {
      held("held");
      await sweeper((codes) => Promise.resolve(
        codes.filter((c) => c !== buildSpxCode(future(), "CALL", 8075))
          .map((c) => ({ code: c, name: c, mid_price: 5.0 })),
      )).sweep();
    } finally {
      console.error = realError;
    }
    expect(samples()).toEqual([]);
    expect(errors, `an unpriced Position should be silent, not logged: ${JSON.stringify(errors)}`)
      .toEqual([]);
  });

  /** both legs as moomoo answers them out of hours (#380): bid 0 / ask 0 and so no mid, the vol
   *  still served */
  const noBook: FakeProvider = (codes) => Promise.resolve(codes.map((c) => ({
    code: c, name: c, bid_price: 0, ask_price: 0,
    option_implied_volatility: c === buildSpxCode(future(), "CALL", 8050) ? 10.5 : 22.1,
    option_vega: 2.5, option_delta: 0.1,
  })));
  const row = (id: string) => db.prepare(
    "select cost_to_close, legs_iv, legs_vega, legs_delta, observed_at from position_samples where position_id = ?",
  ).get(id) as { cost_to_close: number | null; legs_iv: string | null; legs_vega: string | null;
    legs_delta: string | null; observed_at: string } | undefined;

  it("fills a day with an empty cost and its vol when no leg has a book (#380)", async () => {
    // out of hours moomoo quotes 0/0, and this row was a Cost to close of 0.00 — a weekend's, or
    // the Opened day of a trade recorded in the evening. The vol chain needs the day; the price was
    // not there to read, so it is left empty rather than invented.
    const id = held("held");
    const legs = { [buildSpxCode(future(), "CALL", 8050)]: 10.5, [buildSpxCode(future(), "CALL", 8075)]: 22.1 };
    const quotes: FakeProvider = (codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, bid_price: 0, ask_price: 0,
      option_implied_volatility: legs[c], option_vega: 2.5, option_delta: 0.1,
    })));
    now = new Date("2026-10-17T14:00:00Z"); // a Saturday, mid-morning in New York
    await sweeper(quotes).sweep();
    const r = row(id);
    expect(r?.cost_to_close).toBeNull();
    expect(JSON.parse(r!.legs_iv!)).toEqual(legs);
    expect(r?.legs_vega).not.toBeNull();
    expect(r?.legs_delta).not.toBeNull();
  });

  it("never replaces a stored cost with an empty one (#380)", async () => {
    // in the hours a row is rewritten whenever its figures move, and the open quotes one leg before
    // another: a costless reading must not blank the day's price
    const id = held("held");
    await sweeper(spread(5.0, 1.0)).sweep();
    const before = row(id);
    now = new Date(now.getTime() + 60_000);
    await sweeper(noBook).sweep();
    expect(row(id)).toEqual(before);
    expect(before?.cost_to_close).toBe(4);
    // and after the close, where an incomplete row would otherwise be "completed"
    now = new Date("2026-10-02T01:30:00Z"); // 21:30 the same New York day
    await sweeper(noBook).sweep();
    expect(row(id)).toEqual(before);
  });

  it("gives a costless row its cost when a sweep prices it (#380)", async () => {
    const id = held("held");
    await sweeper(noBook).sweep();
    expect(row(id)?.cost_to_close).toBeNull();
    now = new Date(now.getTime() + 60_000);
    await sweeper(spread(5.0, 1.0)).sweep();
    expect(row(id)?.cost_to_close).toBe(4);
  });

  it("stops recording once a Position has expired", async () => {
    held("gone", { strike_date: past() });
    await sweeper(spread(5.0, 1.0)).sweep();
    expect(samples()).toEqual([]);
  });

  it("records nothing for a holding that has been closed (ADR 0022)", async () => {
    const id = held("closed");
    db.prepare("update positions set closed_on = '2026-08-02', exit = 0.5 where id = ?").run(id);
    await sweeper(spread(5.0, 1.0)).sweep();
    expect(samples()).toEqual([]);
  });

  it("records nothing for a holding CLOSED while the sweep's call was in flight", async () => {
    // The holdings are read before the provider call and written after it. The rules are checked
    // again at that point (a rule muted mid-fetch is not alarmed on); the holdings were not, so a
    // close that landed during the fetch got one more sample, dated after it ended.
    const id = held("closing");
    const closingMidFetch: FakeProvider = (codes) => {
      db.prepare("update positions set closed_on = '2026-08-02', exit = 0.5 where id = ?").run(id);
      return spread(5.0, 1.0)(codes);
    };
    await sweeper(closingMidFetch).sweep();
    expect(samples()).toEqual([]);
  });

  it("records each leg's IV beside the cost, which is what a vol adjustment needs", async () => {
    // The √T shape silently assumes IV has not moved: time value scales with σ√T and only √T is
    // used. The condor's net vega is about -1.3 points per IV point, so half a vol point accounts
    // for a whole pace gap — the reference is mostly a vol reading. Fixing that needs a baseline,
    // and nothing recorded one, so this starts.
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c,
      mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      option_implied_volatility: c === buildSpxCode(future(), "CALL", 8050) ? 10.5 : 22.1,
    })))).sweep();

    const row = db.prepare("select legs_iv from position_samples where position_id = ?").get(id) as
      { legs_iv: string | null };
    expect(JSON.parse(row.legs_iv!)).toEqual({
      [buildSpxCode(future(), "CALL", 8050)]: 10.5,
      [buildSpxCode(future(), "CALL", 8075)]: 22.1,
    });
  });

  it("records a row on a SATURDAY, which the vol chain depends on", async () => {
    // volAttribution requires consecutive samples to be exactly one calendar day apart, and that
    // is only exact because this writes every day: marketDate is the New York CALENDAR date and
    // there is no market-day filter anywhere. If the sampler ever starts skipping non-market days,
    // this fails here rather than silently killing the vol figure for every holding.
    const id = held("held");
    // 2026-10-17 is a Saturday; 14:00 UTC is mid-morning in New York
    const saved = now;
    now = new Date("2026-10-17T14:00:00Z");
    try {
      // with its vol: a Saturday's row has no price (#416), and is kept for the vol readings
      await sweeper(pricing(buildSpxCode(future(), "CALL", 8050), 5.0)).sweep();
    } finally {
      now = saved;
    }

    const row = db.prepare("select observed_on from position_samples where position_id = ?").get(id) as
      { observed_on: string } | undefined;
    expect(row?.observed_on, "a Saturday row").toBe("2026-10-17");
  });

  it("records each leg's vega beside its IV, because a weighted vol needs weights", async () => {
    // The adjustment multiplies the pace reference by one vol ratio, and these legs do not share a
    // vol — 10.5 against 22.1 here, and the same 2x skew on the owner's live condor. Collapsing
    // them into one number needs a weight per leg, and the weight is vega: points of value per
    // point of IV. Stored beside the IV rather than derived later, because a vega is only knowable
    // at the moment it was observed — a row without it can never be weighted.
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c,
      mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      option_implied_volatility: c === buildSpxCode(future(), "CALL", 8050) ? 10.5 : 22.1,
      option_vega: c === buildSpxCode(future(), "CALL", 8050) ? 1.4 : 0.9,
    })))).sweep();

    const row = db.prepare("select legs_vega from position_samples where position_id = ?").get(id) as
      { legs_vega: string | null };
    expect(JSON.parse(row.legs_vega!)).toEqual({
      [buildSpxCode(future(), "CALL", 8050)]: 1.4,
      [buildSpxCode(future(), "CALL", 8075)]: 0.9,
    });
  });

  it("records no vega at all rather than some of it", async () => {
    // same all-or-nothing as the IV map, for the same reason: a weighted mean over half the legs
    // is not a weighted mean of the structure.
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      option_implied_volatility: 10.5,
      ...(c === buildSpxCode(future(), "CALL", 8050) ? { option_vega: 1.4 } : {}),
    })))).sweep();

    const row = db.prepare("select legs_vega from position_samples where position_id = ?").get(id) as
      { legs_vega: string | null };
    expect(row.legs_vega).toBeNull();
  });

  it("still records the IV map when only the vegas are missing", async () => {
    // the two maps are gated independently. A vega the feed withheld does not make the IV reading
    // untrue, and that reading is the one thing that cannot be reconstructed after the day passes
    // — throwing it away because a weight was absent would lose the measurement to save the
    // weighting of it.
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      option_implied_volatility: c === buildSpxCode(future(), "CALL", 8050) ? 10.5 : 22.1,
    })))).sweep();

    const row = db.prepare("select legs_iv, legs_vega from position_samples where position_id = ?")
      .get(id) as { legs_iv: string | null; legs_vega: string | null };
    expect(row.legs_vega).toBeNull();
    expect(JSON.parse(row.legs_iv!)).toEqual({
      [buildSpxCode(future(), "CALL", 8050)]: 10.5,
      [buildSpxCode(future(), "CALL", 8075)]: 22.1,
    });
  });

  it("still records the vega map when only the IVs are missing", async () => {
    // the other direction of the same independence, which nothing held: making the vega map wait
    // for the IV map passed every test above, because each one that withheld an IV withheld the
    // vegas too. "Per map" and "gated separately" are the rule, and a vega is only knowable when
    // it was observed (ADR 0011), so a feed that withheld the IVs has not made the vegas untrue —
    // dropping them would lose a reading no later sweep can take, to keep a column company.
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      option_vega: c === buildSpxCode(future(), "CALL", 8050) ? 1.4 : 0.9,
    })))).sweep();

    const row = db.prepare("select legs_iv, legs_vega from position_samples where position_id = ?")
      .get(id) as { legs_iv: string | null; legs_vega: string | null };
    expect(row.legs_iv).toBeNull();
    expect(JSON.parse(row.legs_vega!)).toEqual({
      [buildSpxCode(future(), "CALL", 8050)]: 1.4,
      [buildSpxCode(future(), "CALL", 8075)]: 0.9,
    });
  });

  it("records no IV at all rather than some of it", async () => {
    // a vol adjustment needs every leg: with one missing you cannot say what the structure's vol
    // did, and a partial map would invite an answer computed from half a structure. The cost to
    // close is still recorded — that is a different all-or-nothing, and it has all its mids.
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      ...(c === buildSpxCode(future(), "CALL", 8050) ? { option_implied_volatility: 10.5 } : {}),
    })))).sweep();

    const row = db.prepare("select legs_iv, cost_to_close from position_samples where position_id = ?")
      .get(id) as { legs_iv: string | null; cost_to_close: number };
    expect(row.legs_iv).toBeNull();
    expect(row.cost_to_close).toBe(4);
  });

  it("records each leg's delta, which is the risk the owner watches", async () => {
    // short-leg delta is how this book is managed, and a chart of it over a trade's life needs it
    // recorded on the day: like a vega, a delta is only knowable when it was observed
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c,
      mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      option_delta: c === buildSpxCode(future(), "CALL", 8050) ? 0.16 : 0.11,
    })))).sweep();

    const row = db.prepare("select legs_delta from position_samples where position_id = ?").get(id) as
      { legs_delta: string | null };
    expect(JSON.parse(row.legs_delta!)).toEqual({
      [buildSpxCode(future(), "CALL", 8050)]: 0.16,
      [buildSpxCode(future(), "CALL", 8075)]: 0.11,
    });
  });

  it("records SPX's price, derived from the sweep's own batch (ADR 0024)", async () => {
    // the index the day's row was observed against, so a chart can place it beside the strikes;
    // from the whole batch, as /quotes has it, and inverted from each leg's premium and last
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      // (8050 + 5) / 1.15 and (8075 + 1) / 1.15: averaged, 7011.30…
      last_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0, option_premium: 15,
    })))).sweep();

    const row = db.prepare("select spx from position_samples where position_id = ?").get(id) as
      { spx: number | null };
    expect(row.spx).toBe(Number((((8055 + 8076) / 2) / 1.15).toFixed(2)));
  });

  it("records no SPX price where the batch cannot give one, and the sample regardless", async () => {
    // a sample is the cost to close first: an index the Provider cannot imply costs it nothing
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: 1.0, last_price: 1.0,
    })))).sweep();

    const row = db.prepare("select spx, cost_to_close from position_samples where position_id = ?")
      .get(id) as { spx: number | null; cost_to_close: number };
    expect(row.spx).toBeNull();
    expect(row.cost_to_close).toBe(0);
  });

  it("records no delta at all rather than some of it, and the other maps regardless", async () => {
    // the same all-or-nothing per map as the IV and the vega, and gated on its own: a withheld
    // delta makes neither the IV nor the vega reading untrue
    const id = held("held");
    await sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      option_implied_volatility: 10.5, option_vega: 1.0,
      ...(c === buildSpxCode(future(), "CALL", 8050) ? { option_delta: 0.16 } : {}),
    })))).sweep();

    const row = db.prepare(
      "select legs_delta, legs_iv, legs_vega from position_samples where position_id = ?",
    ).get(id) as { legs_delta: string | null; legs_iv: string | null; legs_vega: string | null };
    expect(row.legs_delta).toBeNull();
    expect(row.legs_iv).not.toBeNull();
    expect(row.legs_vega).not.toBeNull();
  });
});

describe("how often the sampler actually writes", () => {
  /** It wrote on every sweep — 5,760 times a day at a 15-second interval, to persist ONE row, and
   *  overnight almost every one of those stored a value identical to what was already there. The
   *  live file carried a 3.1MB write-ahead log against a 110KB database because of it.
   *
   *  Bounded rather than broken: SQLite folds the log in at about 4MB. But the IV map triples the
   *  payload of each of those writes, so it is worth fixing in the same change rather than after.
   */
  const held = (name: string) => {
    const id = name.padEnd(32, "0");
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at,
                              opened_at, manage_notified_at)
       values (?, ?, null, ?, 1, 2.0, ?, '2026-08-01 00:00:00.000000', null, null)`,
    ).run(id, name, future(), toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8050 },
      { side: "long", option_type: "CALL", strike: 8075 },
    ]));
    return id;
  };
  const writes = () =>
    (db.prepare("select total_changes() n").get() as { n: number }).n;
  const quiet = (mid: number, iv: number, vega = 1.0, delta = 0.16): FakeProvider => (codes) =>
    Promise.resolve(codes.map((c) => ({
      code: c, name: c,
      mid_price: c === buildSpxCode(future(), "CALL", 8050) ? mid : 1.0,
      option_implied_volatility: iv,
      option_vega: vega,
      option_delta: delta,
    })));

  // inside the sample hours, so each sweep below is one that may write (see the suite above)
  beforeEach(() => { now = new Date("2026-10-01T15:00:00Z"); });

  it("writes nothing on a sweep that would store the same row again", async () => {
    held("held");
    await sweeper(quiet(5.0, 10.5)).sweep();
    const after = writes();

    for (let i = 0; i < 20; i++) await sweeper(quiet(5.0, 10.5)).sweep();
    expect(writes() - after, "twenty identical sweeps should cost no writes").toBe(0);
  });

  it("writes when the figure moves, so the day's row still settles on the close", async () => {
    held("held");
    await sweeper(quiet(5.0, 10.5)).sweep();
    const after = writes();
    await sweeper(quiet(4.0, 10.5)).sweep();
    expect(writes()).toBeGreaterThan(after);

    const row = db.prepare("select cost_to_close from position_samples").get() as
      { cost_to_close: number };
    expect(row.cost_to_close).toBe(3);
  });

  it("writes when only SPX moves, so the day's row keeps the index of its close", async () => {
    // the index moves on a sweep where every mark sits still, and the row should say where it was
    held("held");
    const at = (premium: number): FakeProvider => (codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, mid_price: c === buildSpxCode(future(), "CALL", 8050) ? 5.0 : 1.0,
      option_implied_volatility: 10.5, option_vega: 1.0, option_delta: 0.16,
      last_price: 1.0, option_premium: premium,
    })));
    await sweeper(at(15)).sweep();
    const after = writes();
    await sweeper(at(14)).sweep();
    expect(writes()).toBeGreaterThan(after);

    const row = db.prepare("select spx from position_samples").get() as { spx: number };
    expect(row.spx).toBe(Number((((8051 + 8076) / 2) / 1.14).toFixed(2)));
  });

  it("writes when only the IV moves, which the cost alone would hide", async () => {
    // the mid can sit still while vol moves, and the vol is the half being recorded for later
    held("held");
    await sweeper(quiet(5.0, 10.5)).sweep();
    const after = writes();
    await sweeper(quiet(5.0, 12.0)).sweep();
    expect(writes()).toBeGreaterThan(after);

    const row = db.prepare("select legs_iv from position_samples").get() as { legs_iv: string };
    expect(JSON.parse(row.legs_iv)[buildSpxCode(future(), "CALL", 8050)]).toBe(12.0);
  });

  it("writes when only a vega moves, which neither the cost nor the IV would show", async () => {
    // vega moves with spot and with time even at a fixed mid and a fixed IV, and it is the weight
    // the stored IVs will be combined with — a row left behind with a stale weight would be
    // weighted wrongly for ever.
    held("held");
    await sweeper(quiet(5.0, 10.5, 1.4)).sweep();
    const after = writes();
    await sweeper(quiet(5.0, 10.5, 1.1)).sweep();
    expect(writes()).toBeGreaterThan(after);

    const row = db.prepare("select legs_vega from position_samples").get() as { legs_vega: string };
    expect(JSON.parse(row.legs_vega)[buildSpxCode(future(), "CALL", 8050)]).toBe(1.1);
  });

  it("writes when only a delta moves, which the cost, the IV and the vega can all hide", async () => {
    // spot moving between two strikes changes the deltas while a mid barely does, and the delta is
    // the figure the owner manages by — a row that kept the morning's delta beside the close's
    // cost would chart a risk that was never there at the close
    held("held");
    await sweeper(quiet(5.0, 10.5, 1.0, 0.16)).sweep();
    const after = writes();
    await sweeper(quiet(5.0, 10.5, 1.0, 0.21)).sweep();
    expect(writes()).toBeGreaterThan(after);

    const row = db.prepare("select legs_delta from position_samples").get() as { legs_delta: string };
    expect(JSON.parse(row.legs_delta)[buildSpxCode(future(), "CALL", 8050)]).toBe(0.21);
  });

  it("does not stop the sweep if recording fails", async () => {
    // the sweep's job is the alarm. A sample is a nice-to-have and must never be the reason a
    // breach goes unmessaged, so the write is guarded like the telegram send is.
    const id = held("held");
    monitor({ threshold: 0.05 });
    db.exec("DROP TABLE position_samples");
    const s = sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, option_delta: 0.9, mid_price: 5.0,
    }))));
    await s.sweep();

    expect(sent.some((t) => t.includes("⚠️")), "the alarm still went out").toBe(true);
    expect(s.health.lastSweepOk()).toBe(true);
    expect(id).toBeTruthy();
  });
});

describe("the manage-by notice", () => {
  /** A deadline is a date, and a date is the one thing the service can act on while nobody is
   *  looking (ADR 0011). Pace deliberately does NOT notify: being behind fires on every IV spike.
   *  Monitor thresholds are untouched — this is a notice about a Position, not an Alarm. */
  const held = (
    name: string, openedAt: string | null, dteLeft: number, createdAt = "2026-08-01 00:00:00.000000",
  ) => {
    const id = name.padEnd(32, "0");
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at,
                              opened_at, manage_notified_at)
       values (?, ?, null, ?, 1, 6.86, ?, ?, ?, null)`,
    ).run(id, name, daysFromNow(dteLeft), toSqliteJson([
      { side: "short", option_type: "CALL", strike: 8050 },
    ]), createdAt, openedAt);
    return id;
  };
  const notices = () => sent.filter((t) => t.includes("manage"));
  const notifiedAt = (id: string) =>
    (db.prepare("select manage_notified_at from positions where id = ?").get(id) as
      { manage_notified_at: string | null }).manage_notified_at;

  it("speaks when a declared Position reaches the deadline", async () => {
    const id = held("condor", daysFromNow(-24), 21); // opened at 45 DTE, now at 21
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 4.4 }))
      .sweep();

    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("condor");
    expect(notices()[0]).toContain("21 DTE");
    expect(notifiedAt(id)).toBeTruthy();
  });

  it("says it once, not once a minute", async () => {
    held("condor", daysFromNow(-24), 21);
    const fetch = quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 4.4 });
    await sweeper(fetch).sweep();
    await sweeper(fetch).sweep();
    await sweeper(fetch).sweep();
    expect(notices()).toHaveLength(1);
  });

  it("stays quiet on a Position whose Opened nobody declared, and logs nothing", async () => {
    // THE reason `opened_at` is the opt-in. Three of the five Positions in the live book were
    // already inside 21 DTE when this shipped; without the gate the first sweep after deploy
    // would have fired three retroactive notices at once and looked like a fault.
    //
    // The silence is asserted as well as the quiet. Removing the gate is caught by the COMPILER
    // — opened_at is `string | null` and dteAtOpen takes a `string` — but a mutation sweep showed
    // the test itself could not tell "skipped" from "threw and was swallowed", which would log a
    // failure every minute for ever.
    const errors: unknown[][] = [];
    const realError = console.error;
    console.error = (...args: unknown[]) => { errors.push(args); };
    try {
      held("undeclared", null, 4);
      await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(4), "CALL", 8050)]: 0.1 }))
        .sweep();
    } finally {
      console.error = realError;
    }
    expect(notices()).toEqual([]);
    expect(errors, `an undeclared Position should be silent: ${JSON.stringify(errors)}`).toEqual([]);
  });

  it("stays quiet while the deadline is still ahead", async () => {
    held("condor", daysFromNow(-6), 39); // opened at 45, now at 39: eighteen days to go
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(39), "CALL", 8050)]: 6.5 }))
      .sweep();
    expect(notices()).toEqual([]);
  });

  it("speaks for a Position already past the deadline when it is declared", async () => {
    // declaring an Opened on something already inside 21 DTE is not a mistake — it is overdue,
    // and overdue is exactly what the notice is for
    held("late", daysFromNow(-41), 4);
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(4), "CALL", 8050)]: 0.1 }))
      .sweep();
    expect(notices()).toHaveLength(1);
  });

  it("carries the pace, because that is what decides what to do about it", async () => {
    held("condor", daysFromNow(-24), 21);
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 4.4 }))
      .sweep();
    // Entry 6.86 opened at 45 DTE, now 21: on-pace 4.69, and 4.40 is ahead of it
    expect(notices()[0]).toMatch(/4\.69/);
    expect(notices()[0]).toMatch(/ahead/i);
  });

  it("tries again next sweep when the notice could not be delivered", async () => {
    // ADR 0011: "Manage-by raises exactly one notice." A send that throws must leave the deadline
    // un-stamped, or that one notice is zero notices — for ever, since the stamp is what stops it
    // being raised again.
    //
    // The case below this one is named "if the notice fails" but unconfigures telegram, where the
    // send is a no-op that cannot fail. Nothing exercised a send that throws, and `notify` swallows
    // every send error — it must, because the sweep's job is the alarm — so the stamp could not be
    // conditioned on it throwing, however the comment there read.
    const id = held("condor", daysFromNow(-24), 21);
    const fetch = quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 4.4 });
    let down = true;
    const flaky = (text: string) => {
      if (down) throw new Error("telegram down");
      sent.push(text);
    };

    await sweeper(fetch, {}, flaky).sweep();
    expect(notices(), "nothing reached the phone").toHaveLength(0);
    expect(notifiedAt(id), "so the deadline must still be owed").toBeNull();

    down = false;
    await sweeper(fetch, {}, flaky).sweep();
    expect(notices(), "the next sweep delivers it").toHaveLength(1);
    expect(notifiedAt(id)).toBeTruthy();
  });

  it("is said once in all where its send failed: by the next sweep, and never by the outbox's retry (#576)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      held("condor", daysFromNow(-24), 21);
      let down = true;
      const s = sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 4.4 }), {}, (text) => {
        if (down) throw new TypeError("fetch failed");
        sent.push(text);
      });
      await s.sweep();
      down = false;
      await vi.advanceTimersByTimeAsync(700_000);
      expect(notices(), "the outbox kept nothing").toEqual([]);
      await s.sweep();
      await s.sweep();
      await vi.advanceTimersByTimeAsync(700_000);
      expect(sent).toEqual(notices());
      expect(notices()).toHaveLength(1);
      expect(notices()[0]).not.toContain("⏱");
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("stamps the deadline when telegram is not configured, rather than owing it for ever", async () => {
    // "not configured" is not a failure to retry: there is nowhere to deliver, and a notice held
    // open would be reconsidered every 15 seconds for ever, logging the same line each time. So it
    // counts as delivered-as-far-as-possible, which is the one asymmetry in notify's answer.
    const id = held("condor", daysFromNow(-24), 21);
    const fetch = quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 4.4 });
    await sweeper(fetch, { telegramBotToken: "", telegramChatId: "" }).sweep();
    expect(notices()).toHaveLength(0);
    expect(notifiedAt(id)).toBeTruthy();
  });

  /** #380: the notice goes ONCE, so a sweep with no Cost to close to say holds it rather than
   *  sending it without its "now" line for good. Out of hours moomoo prices nothing (0/0), so the
   *  window is often first crossed with no price; a delta still arrives, and the day's row is kept
   *  for it with an empty cost — which values nothing. */
  const priceless = (dte: number) => quoting("option_delta", { [buildSpxCode(daysFromNow(dte), "CALL", 8050)]: 0.2 });
  const closeRow = (id: string, observedOn: string, observedAt: string, cost: number | null, dte: number) =>
    db.prepare(
      `insert into position_samples (position_id, observed_on, dte, cost_to_close, observed_at, contract_size)
       values (?, ?, ?, ?, ?, 100)`,
    ).run(id, observedOn, dte, cost, observedAt);

  it("waits for a cost: a sweep that prices nothing sends nothing and stamps nothing (#380)", async () => {
    const id = held("condor", daysFromNow(-24), 21);
    await sweeper(priceless(21)).sweep();
    expect(notices(), "no cost to say, and no close to say it from").toEqual([]);
    expect(notifiedAt(id), "so it is still owed").toBeNull();

    // the next sweep that prices it says it, with its "now" line
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 4.4 })).sweep();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("now 4.40");
    expect(notifiedAt(id)).toBeTruthy();
  });

  it("out of hours with no price, says the latest close's cost and day, paced at its DTE (#380)", async () => {
    // 01:00 New York on Thursday 1 October: yesterday's close, observed at 16:14 (20:14 UTC, EDT)
    const id = held("condor", daysFromNow(-24), 21);
    closeRow(id, "2026-09-30", "2026-09-30 20:14:59.000000", 4.4, 22);
    await sweeper(priceless(21)).sweep();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("entry 6.86 · 4.40 at the 20260930 close");
    // on-pace at the close's own 22 DTE (opened at 45): 6.86 × √(22/45) = 4.80, and 4.40 is ahead
    expect(notices()[0]).toContain("on-pace 4.80 — ahead by 0.40");
    expect(notifiedAt(id)).toBeTruthy();
  });

  it("overnight (GTH) says the batch's cost where it quotes every leg, as /holdings does (#416)", async () => {
    // 01:00 New York is GTH: the leg is quoted at 3.90, and the page and the bot value the holding
    // live from that quote, so the notice says it, never yesterday's close
    const id = held("condor", daysFromNow(-24), 21);
    closeRow(id, "2026-09-30", "2026-09-30 20:14:59.000000", 4.4, 22);
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 3.9 })).sweep();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("entry 6.86 · now 3.90 (overnight, thin)");
  });

  it("in the Curb says the batch's cost is the Curb's, thin (#416)", async () => {
    now = new Date("2026-10-01T20:40:00Z"); // Thursday 16:40 New York
    const id = held("condor", daysFromNow(-24), 21);
    closeRow(id, "2026-09-30", "2026-09-30 20:14:59.000000", 4.4, 22);
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 3.9 })).sweep();
    expect(notices()[0]).toContain("entry 6.86 · now 3.90 (Curb, thin)");
  });

  it("while nothing trades says the latest close though the batch prices it, as /holdings does (#387)", async () => {
    // 18:30 New York, between the Curb and GTH: a Provider that quotes then prices the leg at 3.90,
    // but the page and the bot value the holding from yesterday's close, so the notice says that one
    now = new Date("2026-10-01T22:30:00Z");
    const id = held("condor", daysFromNow(-24), 21);
    closeRow(id, "2026-09-30", "2026-09-30 20:14:59.000000", 4.4, 22);
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 3.9 })).sweep();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("entry 6.86 · 4.40 at the 20260930 close");
    expect(notices()[0]).not.toContain("now");
  });

  it("overnight with no close, says the batch's cost live — never a stored GTH price (#416)", async () => {
    // 01:00 New York and no row yet: the sweep fills the day with no price (GTH), and the holding
    // is valued live from the batch, as the page and the bot value it
    const id = held("condor", daysFromNow(-24), 21);
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 4.4 })).sweep();
    // ...and says it is a thin overnight figure, as the page's and the bot's line do: the notice goes
    // once, and is usually first due just after New York's midnight (#416 review)
    expect(notices()).toEqual(["⏰ condor is at 21 DTE — manage by 21\nentry 6.86 · now 4.40 (overnight, thin)"
      + "\non-pace 4.69 — ahead by 0.29"]);
    expect(notifiedAt(id)).toBeTruthy();
  });

  it("in the session says the batch's cost though a close is stored (#387)", async () => {
    now = new Date("2026-10-01T15:00:00Z"); // 11:00 New York, Thursday
    const id = held("condor", daysFromNow(-24), 21);
    closeRow(id, "2026-09-30", "2026-09-30 20:14:59.000000", 4.4, 22);
    await sweeper(quoting("mid_price", { [buildSpxCode(daysFromNow(21), "CALL", 8050)]: 3.9 })).sweep();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("entry 6.86 · now 3.90");
    expect(notices()[0]).not.toContain("thin");
  });

  it("never values from a weekend reading: a Provider's weekend price is no close (#387, #416)", async () => {
    // Saturday 3 October, 13:00 New York: no weekday close has a cost, and Saturday's noon row was
    // priced by a Provider that quotes at weekends — no close, so there is no cost to say yet
    now = new Date("2026-10-03T17:00:00Z");
    const id = held("condor", daysFromNow(-24), 21);
    closeRow(id, "2026-10-03", "2026-10-03 16:00:00.000000", 4.1, 21);
    await sweeper(priceless(21)).sweep();
    expect(notices()).toEqual([]);
    expect(notifiedAt(id)).toBeNull();
  });

  it("holds it no longer than a whole session: still no cost after one, it goes without its now line (#380)", async () => {
    // 01:00 New York on Thursday 1 October, at 19 DTE: the window opened on Tuesday the 29th at 21,
    // and Tuesday's and Wednesday's sessions have closed since with no price and no close
    const id = held("condor", daysFromNow(-26), 19);
    await sweeper(priceless(19)).sweep();
    expect(notices()).toEqual(["⏰ condor is at 19 DTE — manage by 21\nentry 6.86\non-pace 4.46"]);
    expect(notifiedAt(id)).toBeTruthy();
  });

  it("counts no session that opened before the holding was recorded: one put on in the evening waits", async () => {
    // 18:30 New York on Thursday 1 October, the day it was Opened at 21 DTE — inside its window from
    // that day — and recorded a minute ago. Thursday's session closed two hours before the service
    // knew of it, so it has had no session at all, and the notice waits for a cost as any other
    now = new Date("2026-10-01T22:30:00Z");
    const id = held("evening", daysFromNow(0), 21, "2026-10-01 22:29:00.000000");
    await sweeper(priceless(21)).sweep();
    expect(notices(), "Thursday's session could not have priced it").toEqual([]);
    expect(notifiedAt(id)).toBeNull();

    // Friday's session runs and closes with still no price: now the wait is over
    now = new Date("2026-10-02T21:00:00Z"); // 17:00 New York, Friday
    await sweeper(quoting("option_delta", { [buildSpxCode("2026-10-22", "CALL", 8050)]: 0.2 })).sweep();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).not.toContain("now");
    expect(notifiedAt(id)).toBeTruthy();
  });

  it("in the session with no price, holds it whatever close is stored: the session's price is live (#380)", async () => {
    now = new Date("2026-10-01T15:00:00Z"); // 11:00 New York, Thursday
    const id = held("condor", daysFromNow(-24), 21);
    closeRow(id, "2026-09-30", "2026-09-30 20:14:59.000000", 4.4, 22);
    await sweeper(priceless(21)).sweep();
    expect(notices()).toEqual([]);
    expect(notifiedAt(id)).toBeNull();
  });

  it("does not stop the sweep, nor the alarms, if the notice fails", async () => {
    held("condor", daysFromNow(-24), 21);
    monitor({ threshold: 0.05, strike_date: daysFromNow(21) });
    const s = sweeper((codes) => Promise.resolve(codes.map((c) => ({
      code: c, name: c, option_delta: 0.9, mid_price: 4.4,
    }))), { telegramBotToken: "", telegramChatId: "" }); // unconfigured: the send is a no-op
    await s.sweep();
    expect(s.health.lastSweepOk()).toBe(true);
  });
});

describe("the target notice (#578)", () => {
  /** One message in a holding's life, when a sweep of the regular session finds its Cost to close at the
   *  Target `exitLevels` gives. 8.40 taken in and half of it kept is a Target of 4.20. */
  const SESSION = new Date("2026-10-01T15:00:00Z"); // 11:00 New York, Thursday
  beforeEach(() => { now = SESSION; });

  // reckoned from SESSION and not from the clock, which these tests move
  const DAY = 86_400_000;
  const day = (n: number) => new Date(SESSION.getTime() + n * DAY).toISOString().slice(0, 10);
  const EXPIRES = day(34);
  const SHORT = buildSpxCode(EXPIRES, "CALL", 8050);
  const LONG = buildSpxCode(EXPIRES, "CALL", 8075);
  const spread = [
    { side: "short", option_type: "CALL", strike: 8050 },
    { side: "long", option_type: "CALL", strike: 8075 },
  ];
  const held = (name = "FEB_CONDOR", over: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = {
      id: name.padEnd(32, "0"), name, strategy: null, strike_date: EXPIRES, contracts: 1, entry: 8.4,
      legs: spread, created_at: "2026-09-20 00:00:00.000000", opened_at: day(-11), closed_on: null, ...over,
    };
    db.prepare(
      `insert into positions (${Object.keys(row).join(", ")}) values (${Object.keys(row).map(() => "?").join(", ")})`,
    ).run(...Object.values({ ...row, legs: toSqliteJson(row.legs) }) as (string | number | null)[]);
    return row.id as string;
  };
  /** The spread costing `cost` to close: the short leg at that much over the long one's 1.00. */
  const costing = (cost: number) => quoting("mid_price", { [SHORT]: cost + 1, [LONG]: 1 });
  const notices = () => sent.filter((t) => t.startsWith("🎯"));
  const stamped = (id: string) =>
    (db.prepare("select target_notified_at from positions where id = ?").get(id) as
      { target_notified_at: string | null }).target_notified_at;

  it("says it once, in the words, when the cost falls to the target exactly", async () => {
    const id = held("FEB_CONDOR", { entry: 8.5 }); // a target of 4.25, which a double holds exactly
    await sweeper(costing(4.375)).sweep();
    expect(sent, "just above it").toEqual([]);
    expect(stamped(id)).toBeNull();

    await sweeper(costing(4.25)).sweep();
    expect(sent).toEqual([
      "🎯 FEB_CONDOR has reached its target 4.25\nentry 8.50 · now 4.25 · 50% captured · 34 DTE",
    ]);
    expect(stamped(id)).toBe("2026-10-01 15:00:00.000000");

    await sweeper(costing(4.25)).sweep();
    await sweeper(costing(3)).sweep();
    expect(sent).toHaveLength(1);
  });

  it("says it at the target exactly, whatever float noise the mids' sum carries", async () => {
    // 8.05 - 3.85 is 4.200000000000001, a hair over the target it is exactly at
    const two = held();
    await sweeper(quoting("mid_price", { [SHORT]: 8.05, [LONG]: 3.85 })).sweep();
    await sweeper(quoting("mid_price", { [SHORT]: 8.05, [LONG]: 3.85 })).sweep();
    expect(sent).toEqual([
      "🎯 FEB_CONDOR has reached its target 4.20\nentry 8.40 · now 4.20 · 50% captured · 34 DTE",
    ]);
    expect(stamped(two)).toBe("2026-10-01 15:00:00.000000");
  });

  it("says it of a condor whose four mids come to the target exactly", async () => {
    // 1.475 - 1.425 + 8 - 4.65 is 3.4000000000000004, against half of 6.80
    const id = held("FEB_CONDOR", {
      entry: 6.8,
      legs: [
        ...spread, { side: "short", option_type: "PUT", strike: 6400 }, { side: "long", option_type: "PUT", strike: 6350 },
      ],
    });
    const mids = {
      [SHORT]: 1.475, [LONG]: 1.425,
      [buildSpxCode(EXPIRES, "PUT", 6400)]: 8, [buildSpxCode(EXPIRES, "PUT", 6350)]: 4.65,
    };
    await sweeper(quoting("mid_price", mids)).sweep();
    await sweeper(quoting("mid_price", mids)).sweep();
    expect(sent).toEqual([
      "🎯 FEB_CONDOR has reached its target 3.40\nentry 6.80 · now 3.40 · 50% captured · 34 DTE",
    ]);
    expect(stamped(id)).toBe("2026-10-01 15:00:00.000000");
  });

  it("says nothing half a cent short of the target", async () => {
    const id = held();
    await sweeper(quoting("mid_price", { [SHORT]: 8.055, [LONG]: 3.85 })).sweep();
    expect(sent).toEqual([]);
    expect(stamped(id)).toBeNull();
  });

  it("says the figures of the sweep that found it, below the target", async () => {
    held();
    await sweeper(costing(4.15)).sweep();
    expect(sent).toEqual([
      "🎯 FEB_CONDOR has reached its target 4.20\nentry 8.40 · now 4.15 · 51% captured · 34 DTE",
    ]);
  });

  it("is said once in all: slipping back, reaching it again, a restart and a corrected entry add nothing", async () => {
    const id = held();
    await sweeper(costing(4)).sweep();
    await sweeper(costing(5)).sweep();
    await sweeper(costing(4)).sweep();
    expect(notices()).toHaveLength(1);

    // the restart: the process gone, the file opened again
    db.close();
    db = openDatabase(join(dir, "test.db"));
    now = new Date(SESSION.getTime() + DAY);
    await sweeper(costing(3.5)).sweep();
    db.prepare("update positions set entry = 10 where id = ?").run(id);
    await sweeper(costing(3.5), { exitTakeFraction: 0.6 }).sweep();
    expect(notices()).toHaveLength(1);
  });

  it.each([
    ["overnight (GTH)", "2026-10-01T05:00:00Z"],
    ["between GTH and the open", "2026-10-01T13:27:00Z"],
    ["in the Curb", "2026-10-01T20:40:00Z"],
    ["between the Curb and GTH", "2026-10-01T22:30:00Z"],
    ["at the weekend", "2026-10-03T15:00:00Z"],
  ])("says and stamps nothing %s, though the batch prices it; the next session's first sweep says it", async (_, clock) => {
    now = new Date(clock);
    const id = held();
    await sweeper(costing(4)).sweep();
    expect(sent).toEqual([]);
    expect(stamped(id)).toBeNull();

    now = new Date("2026-10-05T13:30:00Z"); // 09:30:00 New York, Monday
    await sweeper(costing(4)).sweep();
    expect(notices()).toHaveLength(1);
    expect(stamped(id)).toBeTruthy();
  });

  it("asks for a cost from this sweep's own batch: a leg with no price says nothing, whatever close is stored", async () => {
    const id = held();
    db.prepare(
      `insert into position_samples (position_id, observed_on, dte, cost_to_close, observed_at, contract_size)
       values (?, '2026-09-30', 35, 3, '2026-09-30 20:14:59.000000', 100)`,
    ).run(id);
    await sweeper(quoting("mid_price", { [SHORT]: 4 })).sweep();
    expect(sent).toEqual([]);
    expect(stamped(id)).toBeNull();

    await sweeper(costing(4)).sweep();
    expect(notices()).toHaveLength(1);
  });

  it.each([
    ["a debit", { entry: -5 }, -9],
    ["a holding with no entry", { entry: null }, 0.1],
    ["a holding with no Opened date", { opened_at: null }, 0.1],
    ["a closed holding", { closed_on: "2026-09-30" }, 0.1],
    ["a holding at its stop", {}, 20],
  ])("says nothing of %s, and logs nothing", async (_, over, cost) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const id = held("FEB_CONDOR", over);
      held("beside", { strike_date: day(40), opened_at: null }); // so the batch is never empty
      await sweeper(costing(cost)).sweep();
      expect(sent).toEqual([]);
      expect(stamped(id)).toBeNull();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it("says nothing of a holding closed while the batch was in flight", async () => {
    const id = held();
    await sweeper((codes) => {
      db.prepare("update positions set closed_on = '2026-10-01' where id = ?").run(id);
      return costing(4)(codes);
    }).sweep();
    expect(sent).toEqual([]);
    expect(stamped(id)).toBeNull();
  });

  it("is said once where a sweep that was given up on answers after another has said it", async () => {
    // the scheduler abandons a slow sweep without cancelling it, so two can be out at once
    const id = held();
    let release = () => {};
    const slow = new Promise<void>((resolve) => { release = resolve; });
    const first = sweeper(async (codes) => { await slow; return costing(4)(codes); }).sweep();
    await sweeper(costing(3.5)).sweep();
    expect(notices()).toHaveLength(1);
    const at = stamped(id);
    now = new Date(SESSION.getTime() + 60_000);
    release();
    await first;
    expect(notices(), "the second sweep's, and no other").toHaveLength(1);
    expect(notices()[0]).toContain("now 3.50");
    expect(stamped(id)).toBe(at);
  });

  const CORRECTIONS: [string, string, string | number][] = [
    ["its entry", "entry", 4.8],
    ["its legs", "legs", toSqliteJson([{ ...spread[0], qty: 2 }, spread[1]])],
    ["its Opened date", "opened_at", day(-10)],
    ["its expiry", "strike_date", day(35)],
  ];
  const correct = (id: string, column: string, value: string | number) =>
    db.prepare(`update positions set ${column} = ? where id = ?`).run(value, id);

  it.each(CORRECTIONS)("says nothing of a holding with %s corrected while the batch was in flight", async (_, column, value) => {
    const id = held();
    await sweeper((codes) => { correct(id, column, value); return costing(4)(codes); }).sweep();
    expect(sent).toEqual([]);
    expect(stamped(id)).toBeNull();
  });

  it("asks anew at the next sweep where the entry was corrected, with the target it now has", async () => {
    const id = held();
    await sweeper((codes) => { correct(id, "entry", 4.8); return costing(4)(codes); }).sweep();
    await sweeper(costing(4)).sweep();
    expect(sent, "4.00 is above the corrected target of 2.40").toEqual([]);
    await sweeper(costing(2.25)).sweep();
    expect(sent).toEqual([
      "🎯 FEB_CONDOR has reached its target 2.40\nentry 4.80 · now 2.25 · 53% captured · 34 DTE",
    ]);
  });

  it.each([
    ["closed", "update positions set closed_on = '2026-10-01' where name = 'b-second'"],
    ["deleted", "delete from position_samples; delete from positions where name = 'b-second'"],
    ["corrected", "update positions set entry = 4.8 where name = 'b-second'"],
  ])("says nothing of a holding %s while an earlier one's message was being sent", async (_, change) => {
    const first = held("a-first");
    held("b-second");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await sweeper(costing(4), {}, async (text) => {
        await Promise.resolve();
        sent.push(text);
        db.exec(change);
      }).sweep();
      expect(notices().map((t) => t.split(" ")[1])).toEqual(["a-first"]);
      expect(stamped(first)).toBeTruthy();
      expect(db.prepare("select count(*) as n from positions where target_notified_at is not null").get())
        .toEqual({ n: 1 });
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it("says it under the name the holding has now, where only that changed", async () => {
    const id = held();
    await sweeper((codes) => { correct(id, "name", "FEB_IC"); return costing(4)(codes); }).sweep();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("🎯 FEB_IC has reached its target 4.20\n");
    expect(stamped(id)).toBeTruthy();
  });

  it("says nothing of a holding that has expired and is still open, whatever a quote for it says", async () => {
    const gone = day(-1);
    const id = held("FEB_CONDOR", { strike_date: gone });
    const quotes = { [buildSpxCode(gone, "CALL", 8050)]: 1.1, [buildSpxCode(gone, "CALL", 8075)]: 1 };
    await sweeper(quoting("mid_price", quotes)).sweep();
    expect(sent).toEqual([]);
    expect(stamped(id)).toBeNull();
  });

  it("takes the fraction the page takes, EXIT_TAKE_FRACTION", async () => {
    held();
    await sweeper(costing(4), { exitTakeFraction: 0.75 }).sweep();
    expect(sent).toEqual([]);
    await sweeper(costing(2), { exitTakeFraction: 0.75 }).sweep();
    expect(notices()[0]).toContain("has reached its target 2.10\n");
  });

  it("a send that fails is not stamped: the next sweep says it with its own figures, and no retry does", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const id = held();
      let down = true;
      const s = sweeper(costing(4), {}, (text) => {
        if (down) throw new TypeError("fetch failed");
        sent.push(text);
      });
      await s.sweep();
      expect(stamped(id), "still owed").toBeNull();
      down = false;
      await vi.advanceTimersByTimeAsync(700_000);
      expect(sent, "the outbox kept nothing").toEqual([]);

      await sweeper(costing(5)).sweep();
      expect(sent, "no longer at its target").toEqual([]);
      expect(stamped(id)).toBeNull();

      await sweeper(costing(3.5)).sweep();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("now 3.50 · 58% captured");
      expect(stamped(id)).toBeTruthy();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("stamps it when telegram is not configured, as the manage-by notice is", async () => {
    const id = held();
    await sweeper(costing(4), { telegramBotToken: "", telegramChatId: "" }).sweep();
    expect(sent).toEqual([]);
    expect(stamped(id)).toBeTruthy();
  });

  it("may arrive in one sweep with the manage-by notice, each with a stamp of its own", async () => {
    const id = held("FEB_CONDOR", { opened_at: day(-20) });
    await sweeper(costing(4), { exitManageByDte: 40 }).sweep();
    expect(sent.map((t) => t.split("\n")[0])).toEqual([
      "🎯 FEB_CONDOR has reached its target 4.20", "⏰ FEB_CONDOR is at 34 DTE — manage by 40",
    ]);
    const row = findPosition(db, id)!;
    expect([row.target_notified_at, row.manage_notified_at])
      .toEqual(["2026-10-01 15:00:00.000000", "2026-10-01 15:00:00.000000"]);
  });

  it("one that throws costs only its own holding: not another's notice, the samples or an alarm", async () => {
    // SQLite refuses the first one's stamp, which is the one step of a notice that can throw here
    held("a-refused");
    const id = held("b-fine");
    monitor({ code: SHORT, strike_date: EXPIRES, strike: 8050, field: "mid_price", threshold: 4 });
    db.exec(`create trigger refuse before update of target_notified_at on positions
      when new.name = 'a-refused' begin select raise(abort, 'refused'); end`);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const s = sweeper(costing(4));
      await s.sweep();
      expect(errors.mock.calls.map((c) => c[0])).toEqual(["target notice for a-refused failed:"]);
      expect(notices().map((t) => t.split(" ")[1])).toEqual(["a-refused", "b-fine"]);
      expect(stamped(id)).toBeTruthy();
      expect(sent.some((t) => t.startsWith("⚠️")), "the alarm").toBe(true);
      expect(db.prepare("select count(*) as n from position_samples").get()).toEqual({ n: 2 });
      expect(s.health.lastSweepOk()).toBe(true);
    } finally {
      errors.mockRestore();
    }
  });
});
