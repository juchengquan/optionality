/** The reference path: one bounded call, and a degrade the watchlist cannot afford (ADR 0018).
 *
 *  What is being protected here is the WATCHLIST, not these rows. A Reference is a backdrop; the
 *  rules are what the owner acts on. So the two rules this file holds are both about containment:
 *  a Reference never shares the `/quotes` batch, and a Reference that cannot be priced costs the
 *  others nothing.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DatabaseSync } from "node:sqlite";

import { insertReference } from "./db/queries/index.ts";
import { referenceReadings } from "./references.ts";
import type { QuoteBatch, QuoteFetcher } from "optionality/quotes";
import { harness } from "../testing/harness.ts";

/** US.SPY as the live gateway gave it on 2026-11-02. */
const SPY = {
  code: "US.SPY", name: "SPDR S&P 500 ETF Trust",
  bid_price: 758.7, ask_price: 758.76, mid_price: 758.73,
  last_price: 755.72, prev_close_price: 755.72,
};
const QQQ = { code: "US.QQQ", name: "Invesco QQQ Trust", mid_price: 598.5, prev_close_price: 600 };

function add(db: DatabaseSync, over: Partial<Parameters<typeof insertReference>[1]> = {}) {
  const id = String(over.id ?? "r1".padEnd(32, "0"));
  insertReference(db, {
    id, code: "US.SPY", label: "SPY", source: "moomoo", created_at: "2026-11-02 00:00:00.000000",
    ...over,
  });
  return id;
}

/** A Provider that prices these codes and nothing else, counting its calls. */
function pricing(records: Record<string, object>) {
  const calls: string[][] = [];
  const fetch: QuoteFetcher = (codes) => {
    calls.push([...codes]);
    return Promise.resolve({
      records: codes.filter((c) => c in records).map((c) => records[c]!),
      unknown: codes.filter((c) => !(c in records)),
    } as QuoteBatch);
  };
  return { fetch, calls };
}

describe("one bounded call of its own", () => {
  it("asks for every Reference in a single batch", async () => {
    const h = harness();
    add(h.db);
    add(h.db, {
      id: "r2".padEnd(32, "0"), code: "US.QQQ", label: null, source: "moomoo",
      created_at: "2026-11-02 00:00:01.000000",
    });
    const { fetch, calls } = pricing({ "US.SPY": SPY, "US.QQQ": QQQ });

    const rows = await referenceReadings(h.db, { moomoo: fetch });
    expect(calls).toEqual([["US.SPY", "US.QQQ"]]);
    expect(rows.map((r) => r.figure)).toEqual([758.73, 598.5]);
    h.close();
  });

  it("breaks a same-instant tie by code, so the strip cannot reshuffle between polls", async () => {
    // the strip reads left to right and the order they were ADDED in is the only order the owner
    // chose; two rows written in the same millisecond have none, and an undefined order would
    // reshuffle on a poll — which reads as a change
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "US.SPY" });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "US.QQQ", label: null, source: "moomoo" });
    const { fetch } = pricing({ "US.SPY": SPY, "US.QQQ": QQQ });
    expect((await referenceReadings(h.db, { moomoo: fetch })).map((r) => r.code))
      .toEqual(["US.QQQ", "US.SPY"]);
    h.close();
  });

  it("asks for nothing at all when there are no References", async () => {
    const h = harness();
    const { fetch, calls } = pricing({});
    expect(await referenceReadings(h.db, { moomoo: fetch })).toEqual([]);
    // the dashboard polls this every 15 seconds per open tab, and a call for an empty list would
    // be a Provider call that buys nothing (ADR 0010)
    expect(calls).toEqual([]);
    h.close();
  });

  it("carries the label, the source and the Security's own name through", async () => {
    const h = harness();
    add(h.db);
    const { fetch } = pricing({ "US.SPY": SPY });
    expect(await referenceReadings(h.db, { moomoo: fetch })).toEqual([{
      id: "r1".padEnd(32, "0"),
      code: "US.SPY",
      label: "SPY",
      source: "moomoo",
      name: "SPDR S&P 500 ETF Trust",
      figure: 758.73,
      field: "mid_price",
      change: (758.73 - 755.72) / 755.72,
      error: null,
      // moomoo reports no grade at all, so all three are null rather than false: false would
      // read as "the vendor told us this is live" (ADR 0019)
      delayed: null,
      last_known: null,
      delayed_by_minutes: null,
    }]);
    h.close();
  });
});

describe("what the vendor said about freshness", () => {
  it("carries a vendor's own claim through to the page", async () => {
    const h = harness();
    add(h.db, { code: "SPX", source: "ibkr" });
    const fetch = pricing({
      SPX: { code: "SPX", name: "S&P 500", last_price: 7376.86, delayed: true, last_known: true },
    }).fetch;
    const [row] = await referenceReadings(h.db, { ibkr: fetch });
    expect(row!.delayed).toBe(true);
    expect(row!.last_known).toBe(true);
  });

  it("carries minutes only where the vendor stated them", async () => {
    // Yahoo reports exchangeDataDelayedBy; IBKR reports a tier and no duration
    const h = harness();
    add(h.db, { code: "^VIX", source: "yahoo" });
    const fetch = pricing({
      "^VIX": { code: "^VIX", last_price: 25.64, delayed: true, delayed_by_minutes: 15 },
    }).fetch;
    const [row] = await referenceReadings(h.db, { yahoo: fetch });
    expect(row!.delayed_by_minutes).toBe(15);
  });

  it("says null where the vendor said nothing, never false", async () => {
    // moomoo reports no grade. False would be a claim the vendor never made.
    const h = harness();
    add(h.db, { code: "US.SPY", source: "moomoo" });
    const [row] = await referenceReadings(h.db, { moomoo: pricing({ "US.SPY": SPY }).fetch });
    expect(row!.delayed).toBe(null);
    expect(row!.last_known).toBe(null);
    expect(row!.delayed_by_minutes).toBe(null);
  });

  it("ignores a vendor's claim that is not a boolean", async () => {
    // a wire format with no published schema can send anything, and "yes" is not a claim
    const h = harness();
    add(h.db, { code: "SPX", source: "ibkr" });
    const fetch = pricing({ SPX: { code: "SPX", last_price: 1, delayed: "yes" } }).fetch;
    const [row] = await referenceReadings(h.db, { ibkr: fetch });
    expect(row!.delayed).toBe(null);
  });
});

describe("more than one source", () => {
  it("asks each vendor once — one call per SOURCE, not per Reference", async () => {
    const h = harness();
    // distinct stamps, because rows order by created_at and then by CODE — sharing a stamp would
    // sort these as SPX, US.QQQ, US.SPY and make the assertions below about alphabet, not order
    add(h.db, { id: "r1".padEnd(32, "0"), code: "US.SPY", source: "moomoo", created_at: "2026-11-08 00:00:01.000000" });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "US.QQQ", source: "moomoo", created_at: "2026-11-08 00:00:02.000000" });
    add(h.db, { id: "r3".padEnd(32, "0"), code: "SPX", source: "ibkr", created_at: "2026-11-08 00:00:03.000000" });
    const moo = pricing({ "US.SPY": SPY, "US.QQQ": QQQ });
    const ibkr = pricing({ SPX: { code: "SPX", name: "S&P 500", mid_price: 7376.86 } });

    const rows = await referenceReadings(h.db, { moomoo: moo.fetch, ibkr: ibkr.fetch });

    expect(moo.calls).toEqual([["US.SPY", "US.QQQ"]]);
    expect(ibkr.calls).toEqual([["SPX"]]);
    expect(rows.map((r) => r.figure)).toEqual([758.73, 598.5, 7376.86]);
    expect(rows.map((r) => r.source)).toEqual(["moomoo", "moomoo", "ibkr"]);
  });

  it("leaves one vendor's figures standing when the other is dead", async () => {
    // the whole point of grouping by source. IB Gateway logs out every Sunday by design, and a
    // moomoo-sourced figure must not dash alongside it — the argument that gave References a
    // call of their own, one level up (ADR 0019)
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "US.SPY", source: "moomoo", created_at: "2026-11-08 00:00:01.000000" });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "SPX", source: "ibkr", created_at: "2026-11-08 00:00:02.000000" });
    const moo = pricing({ "US.SPY": SPY });

    const rows = await referenceReadings(h.db, {
      moomoo: moo.fetch,
      ibkr: () => Promise.reject(new Error("Couldn't connect to TWS")),
    });

    expect(rows[0]!.figure).toBe(758.73);
    expect(rows[0]!.error).toBe(null);
    expect(rows[1]!.figure).toBe(null);
    expect(rows[1]!.error).toMatch(/Couldn't connect to TWS/);
  });

  it("says which vendor is missing rather than blaming the code", async () => {
    // a name SOURCES knows and this build cannot reach. "does not know this code" would send the
    // owner looking at the code, which is the one thing that is fine.
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "SPX", source: "ibkr" });
    const rows = await referenceReadings(h.db, { moomoo: pricing({}).fetch });
    expect(rows[0]!.figure).toBe(null);
    expect(rows[0]!.error).toBe("no ibkr client in this build");
  });

  it("names the VENDOR that refused the code, not \"the Provider\"", async () => {
    // ADR 0019 let a Reference name its own source, and this sentence was written before it: a
    // Yahoo row whose symbol Yahoo does not carry said "the Provider does not know this code"
    // about a vendor the Provider had never been asked about. Measured on 2026-11-08. It is the
    // third appearance of this bug class — ADR 0018 fixed it in `verifyContracts` and the
    // sweeper's degraded default fixed it again — and each time the fault was the same: a
    // sentence that names one vendor while the service reads several.
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "NOTATICKER", source: "yahoo" });
    const rows = await referenceReadings(h.db, { yahoo: pricing({}).fetch });
    expect(rows[0]!.error).toBe("yahoo does not know this code");
    expect(rows[0]!.error, "never the word Provider").not.toMatch(/Provider/);
    h.close();
  });

  it("names the vendor for a SILENT omission too, which is the other half", async () => {
    // a batch that answered, with this code neither priced nor named unknown — a different
    // answer from both, and it named "the Provider" as well
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "^GSPC", source: "yahoo" });
    const silent: QuoteFetcher = () => Promise.resolve({ records: [], unknown: [] });
    const rows = await referenceReadings(h.db, { yahoo: silent });
    expect(rows[0]!.error).toBe("yahoo returned no quote for it");
    h.close();
  });

  it("spends no call on a vendor that has no Reference", async () => {
    const h = harness();
    add(h.db, { code: "US.SPY", source: "moomoo" });
    const moo = pricing({ "US.SPY": SPY });
    const ibkr = pricing({});
    await referenceReadings(h.db, { moomoo: moo.fetch, ibkr: ibkr.fetch });
    expect(ibkr.calls).toEqual([]);
  });
});

describe("a Reference the Provider will not price", () => {
  it("shows a dash and says so, and the others still read", async () => {
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "US.NOPE", label: null, source: "moomoo" });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "US.SPY" });
    const { fetch } = pricing({ "US.SPY": SPY });

    const rows = await referenceReadings(h.db, { moomoo: fetch });
    expect(rows[0]).toMatchObject({ code: "US.NOPE", figure: null, field: null });
    expect(rows[0]!.error).toMatch(/does not know/);
    expect(rows[1]!.figure).toBe(758.73);
    h.close();
  });

  it("is never disabled and never deleted", async () => {
    const h = harness();
    const id = add(h.db, { code: "US.NOPE" });
    const before = h.db.prepare("select * from reference_securities where id = ?").get(id);
    const { fetch } = pricing({});
    await referenceReadings(h.db, { moomoo: fetch });
    // the row is exactly as it was: quarantine is defined as a Monitor the service disabled
    // because it cannot be EVALUATED, and a Reference evaluates nothing. Nor is anything sent —
    // this path has no sender to speak through, which is the structural half of the same rule
    // (ADR 0018).
    expect(h.db.prepare("select * from reference_securities where id = ?").get(id))
      .toEqual(before);
    h.close();
  });

  it("says a quote that came back with no price is a missing price, not a missing quote", async () => {
    const h = harness();
    add(h.db, { code: "US.SPY", label: null, source: "moomoo" });
    // priced, named, and with an empty book: `(0 + 0) / 2` is a mid and 0 is not a price
    const { fetch } = pricing({ "US.SPY": { code: "US.SPY", name: "SPDR", mid_price: 0 } });
    const rows = await referenceReadings(h.db, { moomoo: fetch });
    expect(rows[0]).toMatchObject({ figure: null, name: "SPDR" });
    expect(rows[0]!.error).toMatch(/no price/);
    h.close();
  });
});

/** IB Gateway's SPX stream outside the regular session sends its previous close and nothing else
 *  (#492's probe, 2026-11-30; `index-overnight-close-only` is that answer's shape). The close stands
 *  as the figure, said as the close and as last known — the service's statement, since IB's grade
 *  says LIVE — with no move. Only for an IB Gateway INDEX, the owner's decision: an option and the
 *  other vendors keep their dash. The close here is invented. */
describe("an IB Gateway index that sent only its close (#492)", () => {
  const closeOnly = { code: "SPX", delayed: false, last_known: false, prev_close_price: 7412.63 };

  it("reads the close as the last known figure, with no move and no error", async () => {
    const h = harness();
    add(h.db, { code: "SPX", label: null, source: "ibkr" });
    const { fetch } = pricing({ SPX: closeOnly });
    const [row] = await referenceReadings(h.db, { ibkr: fetch });
    expect(row).toMatchObject({
      figure: 7412.63, field: "prev_close_price", change: null, error: null,
      delayed: false, last_known: true,
    });
    h.close();
  });

  it("reads a last price that came as now, never the close", async () => {
    const h = harness();
    add(h.db, { code: "SPX", label: null, source: "ibkr" });
    const { fetch } = pricing({ SPX: { ...closeOnly, last_price: 7420.5 } });
    const [row] = await referenceReadings(h.db, { ibkr: fetch });
    expect(row).toMatchObject({ figure: 7420.5, field: "last_price", last_known: false, error: null });
    expect(row!.change).toBeCloseTo((7420.5 - 7412.63) / 7412.63, 12);
    h.close();
  });

  it("keeps the dash for an IB Gateway option that sent only its close", async () => {
    const h = harness();
    const code = "US.SPXW261218C8100000";
    add(h.db, { code, label: null, source: "ibkr" });
    const { fetch } = pricing({ [code]: { ...closeOnly, code, prev_close_price: 3.65 } });
    const [row] = await referenceReadings(h.db, { ibkr: fetch });
    expect(row).toMatchObject({ figure: null, field: null, last_known: false });
    expect(row!.error).toMatch(/no price/);
    h.close();
  });

  it("keeps the dash for another vendor's quote that carries only a close", async () => {
    const h = harness();
    add(h.db, { code: "^GSPC", label: null, source: "yahoo" });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "US.SPY", label: null, source: "moomoo" });
    const yahoo = pricing({ "^GSPC": { code: "^GSPC", prev_close_price: 7412.63, last_known: true } });
    const moomoo = pricing({ "US.SPY": { code: "US.SPY", prev_close_price: 741.26 } });
    const rows = await referenceReadings(h.db, { yahoo: yahoo.fetch, moomoo: moomoo.fetch });
    for (const row of rows) {
      expect(row).toMatchObject({ figure: null, field: null });
      expect(row.error).toMatch(/no price/);
    }
    h.close();
  });
});

describe("a fetch that THREW", () => {
  /** The failure this exists for: moomoo refuses a US stock index as a CLASS, naming no culprit,
   *  so the containment loop in `opend/client.ts` re-throws — and a Reference in the sweep's
   *  batch would have taken every sweep down with it every fifteen seconds (#175's shape). */
  const refusing = (bad: string, records: Record<string, object>) => {
    const calls: string[][] = [];
    const fetch: QuoteFetcher = (codes) => {
      calls.push([...codes]);
      if (codes.some((c) => c.startsWith(bad))) {
        return Promise.reject(new Error("snapshot API failed: US stock indices are not supported"));
      }
      return Promise.resolve({
        records: codes.filter((c) => c in records).map((c) => records[c]!),
        unknown: codes.filter((c) => !(c in records)),
      } as QuoteBatch);
    };
    return { fetch, calls };
  };

  it("retries one code at a time, so the culprit alone goes dark", async () => {
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "US..SPX", label: null, source: "moomoo" });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "US.SPY" });
    const { fetch, calls } = refusing("US..SPX", { "US.SPY": SPY });  // exact, so SPY is priced

    const rows = await referenceReadings(h.db, { moomoo: fetch });
    // the batch, then one call per Reference — bounded by the number of References, which is what
    // the sweep cannot afford and this path can
    expect(calls).toEqual([["US..SPX", "US.SPY"], ["US..SPX"], ["US.SPY"]]);
    expect(rows[0]!.figure).toBeNull();
    // the Provider's own sentence, because it is what says whether the gateway is down or whether
    // it answered and declined the security
    expect(rows[0]!.error).toContain("US stock indices are not supported");
    expect(rows[1]!.figure).toBe(758.73);
    h.close();
  });

  it("retries at most once per Reference, however many throw", async () => {
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "US..SPX", label: null });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "US..VIX", label: null });
    const { fetch, calls } = refusing("US.", {});
    const rows = await referenceReadings(h.db, { moomoo: fetch });
    expect(calls).toHaveLength(3);
    expect(rows.every((r) => r.error !== null)).toBe(true);
    h.close();
  });

  it("does not retry when the batch answered — an unknown code is an answer", async () => {
    const h = harness();
    add(h.db, { code: "US.NOPE", label: null });
    const { fetch, calls } = pricing({});
    await referenceReadings(h.db, { moomoo: fetch });
    expect(calls).toEqual([["US.NOPE"]]);
    h.close();
  });
});

describe("the log says how long each source took (#489)", () => {
  // one line per answer rather than one per source: the sources are asked at once, so only the
  // line together says which of them the answer waited on
  const said = () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    return () => info.mock.calls.map((call) => call.join(" ")).filter((l) => l.startsWith("references:"));
  };
  afterEach(() => { vi.restoreAllMocks(); });

  /** A gate a fetch waits at until the test opens it, so the clock can be moved in between. */
  const held = () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    return { gate, open: () => open() };
  };
  /** Every microtask and the timers' turn after them: a settled fetch has been timed by then. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("writes each source's codes, time and outcome, in the order the rows name them", async () => {
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "SPX", source: "ibkr", created_at: "2026-11-08 00:00:01.000000" });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "^VIX", source: "yahoo", created_at: "2026-11-08 00:00:02.000000" });
    const lines = said();
    let t = 1000;
    const ibkrGate = held(), yahooGate = held();
    const ibkr: QuoteFetcher = async () => {
      await ibkrGate.gate;
      return { records: [{ code: "SPX", last_price: 7376.86 }], unknown: [] };
    };
    // the batch and its one retry both refuse, as a vendor that is down does, and the retry takes
    // its own time: the batch refuses at 1230.4, the retry at 1241.2
    let asked = 0;
    const yahoo: QuoteFetcher = async () => {
      await yahooGate.gate;
      if (++asked === 2) t = 1241.2;
      throw new Error("Too Many Requests");
    };

    const answer = referenceReadings(h.db, { ibkr, yahoo }, () => t);
    t = 1230.4; yahooGate.open(); await settle();
    t = 1512.6; ibkrGate.open();
    await answer;

    // whole milliseconds, from each source's start to its end, the retry included
    expect(lines()).toEqual(["references: ibkr 1 code 513 ms ok · yahoo 1 code 241 ms failed: Too Many Requests"]);
    h.close();
  });

  /** A batch refused in these words, then each code asked alone: those in `records` priced and the
   *  rest refused, every call moving the clock to the next of `ends`. */
  const refusedThenRetried = (words: string, records: Record<string, object>, ends: number[]) => {
    let t = 0;
    const fetch: QuoteFetcher = (codes) => {
      t = ends.shift()!;
      if (codes.length > 1 || !(codes[0]! in records)) return Promise.reject(new Error(words));
      return Promise.resolve({ records: [records[codes[0]!]!], unknown: [] } as QuoteBatch);
    };
    return { fetch, clock: () => t };
  };
  const twoCodes = (db: DatabaseSync) => {
    add(db, { id: "r1".padEnd(32, "0"), code: "US.SPY", created_at: "2026-11-08 00:00:01.000000" });
    add(db, { id: "r2".padEnd(32, "0"), code: "US.QQQ", label: null, created_at: "2026-11-08 00:00:02.000000" });
  };

  it("says a refused batch failed, in its words, though the retries priced some codes", async () => {
    // the owner's decision of 2026-11-30 (#489, "keep it as built"): the line is about the CALL,
    // and the time runs to the end of the retries, which is what the answer waited on. A half is
    // rounded up, as Math.round rounds it.
    const h = harness();
    twoCodes(h.db);
    const lines = said();
    const { fetch, clock } = refusedThenRetried("snapshot API failed", { "US.SPY": SPY }, [2, 7, 12.5]);
    const rows = await referenceReadings(h.db, { moomoo: fetch }, clock);
    expect(rows.map((r) => r.figure)).toEqual([758.73, null]);
    expect(lines()).toEqual(["references: moomoo 2 codes 13 ms failed: snapshot API failed"]);
    h.close();
  });

  it("says a refused batch failed though the retries priced every code", async () => {
    const h = harness();
    twoCodes(h.db);
    const lines = said();
    const { fetch, clock } = refusedThenRetried("timed out", { "US.SPY": SPY, "US.QQQ": QQQ }, [1, 2, 2.5]);
    const rows = await referenceReadings(h.db, { moomoo: fetch }, clock);
    expect(rows.map((r) => r.figure)).toEqual([758.73, 598.5]);
    expect(lines()).toEqual(["references: moomoo 2 codes 3 ms failed: timed out"]);
    h.close();
  });

  it("keeps the line one line when the words have line breaks in them", async () => {
    // each run of \r and \n is one space: a second line would escape a grep for "references:"
    const h = harness();
    add(h.db, { code: "SPX", source: "ibkr" });
    const lines = said();
    const ibkr: QuoteFetcher = () => Promise.reject(new Error("connect failed\r\nretry later\n\n(code 502)"));
    const rows = await referenceReadings(h.db, { ibkr }, () => 0);
    expect(lines()).toEqual(["references: ibkr 1 code 0 ms failed: connect failed retry later (code 502)"]);
    // the log's alone: the strip keeps the vendor's own words as they came
    expect(rows[0]!.error).toBe("connect failed\r\nretry later\n\n(code 502)");
    h.close();
  });

  it("counts codes in the plural and says which source this build cannot reach", async () => {
    const h = harness();
    add(h.db, { id: "r1".padEnd(32, "0"), code: "US.SPY", source: "moomoo", created_at: "2026-11-08 00:00:01.000000" });
    add(h.db, { id: "r2".padEnd(32, "0"), code: "SPX", source: "ibkr", created_at: "2026-11-08 00:00:02.000000" });
    add(h.db, { id: "r3".padEnd(32, "0"), code: "US.QQQ", source: "moomoo", created_at: "2026-11-08 00:00:03.000000" });
    const lines = said();
    await referenceReadings(h.db, { moomoo: pricing({ "US.SPY": SPY, "US.QQQ": QQQ }).fetch }, () => 0);
    expect(lines()).toEqual(["references: moomoo 2 codes 0 ms ok · ibkr 1 code 0 ms no client"]);
    h.close();
  });

  it("calls a batch that answered with unknown codes ok: an unknown code is an answer", async () => {
    const h = harness();
    add(h.db, { code: "US.NOPE", label: null });
    const lines = said();
    await referenceReadings(h.db, { moomoo: pricing({}).fetch }, () => 0);
    expect(lines()).toEqual(["references: moomoo 1 code 0 ms ok"]);
    h.close();
  });

  it("logs nothing when there are no References", async () => {
    const h = harness();
    const lines = said();
    await referenceReadings(h.db, { moomoo: pricing({}).fetch }, () => 0);
    expect(lines()).toEqual([]);
    h.close();
  });
});
