/** The database as it is created and opened: the schema, the pragmas, and the transaction the
 *  delete paths depend on (ADR 0009, phase 4). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { atomic, createDatabase } from "./open.ts";
import { toSqlDatetime } from "./time.ts";
import { fromSqliteBool, toSqliteBool } from "./values.ts";

let dir: string;
let db: ReturnType<typeof createDatabase>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "optionality-db-"));
  db = createDatabase(join(dir, "test.db"));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const now = toSqlDatetime(new Date("2026-09-01T15:39:11.940Z"));
const monitor = (
  id: string, code = "US.SPXW261016C8050000", field = "option_delta", threshold = 0.5, direction = "above",
  compare = "abs",
) =>
  db.prepare(`insert into monitors
    (id, code, strike_date, option_type, strike, field, threshold, direction, compare,
     enabled, triggered, created_at)
    values (?, ?, '2026-10-16', 'CALL', 8050, ?, ?, ?, ?, 1, 0, ?)`)
    .run(id, code, field, threshold, direction, compare, now);
const position = (id: string, name: string) =>
  db.prepare(`insert into positions (id, name, strike_date, contracts, legs, created_at)
    values (?, ?, '2026-10-16', 1, '[]', ?)`).run(id, name, now);
const reference = (id: string, code: string, label: string | null = null) =>
  db.prepare(`insert into reference_securities (id, code, label, source, created_at)
    values (?, ?, ?, 'opend', ?)`).run(id, code, label, now);

describe("the schema", () => {
  it("creates the tables the alarm engine and the holdings use, and no others", () => {
    // the run pipeline's four tables and alembic's bookkeeping went in phase 10 (ADR 0014);
    // `reference_securities` arrived with ADR 0018, and is not called `references` because that
    // is a SQLite keyword; `sweep_interval` with ADR 0025, the one knob kept in the database
    const names = db.prepare("select name from sqlite_master where type='table' order by name")
      .all().map((r) => (r as { name: string }).name);
    expect(names).toEqual([
      "monitor_positions", "monitors", "position_samples", "positions", "reference_securities",
      "schema_migrations", "sweep_interval", "watch_samples",
    ]);
  });

  it("carries what ADR 0011 added beyond the Python's schema", () => {
    // `position_samples`, `schema_migrations` and the two newer positions columns never existed
    // in the Python's models. That divergence is what weakened the rollback until phase 10
    // removed it (ADR 0014).
    const names = new Set(
      db.prepare("select name from sqlite_master where type='table'").all()
        .map((r) => (r as { name: string }).name),
    );
    expect([...names].filter((n) => ["position_samples", "schema_migrations"].includes(n)).sort())
      .toEqual(["position_samples", "schema_migrations"]);

    const positions = (db.prepare("select name from pragma_table_info('positions')").all() as
      { name: string }[]).map((r) => r.name);
    expect(positions.slice(-6, -4)).toEqual(["opened_at", "manage_notified_at"]);
    // ...and after them, the two that let a holding be CLOSED rather than deleted (ADR 0022)
    expect(positions.slice(-4, -2)).toEqual(["closed_on", "exit"]);
    // ...and the stamp of a corrected quantity, which the samples are read against (#359)
    expect(positions.slice(-2, -1)).toEqual(["qty_corrected_at"]);
    // ...and the sent-once marker of the target notice (#578)
    expect(positions.slice(-1)).toEqual(["target_notified_at"]);
  });

  it("creates every index under the name SQLAlchemy gave it", () => {
    // kept from the Python's models so that a live file and a fresh one agree name for name
    const names = db.prepare(
      "select name from sqlite_master where type='index' and name not like 'sqlite_%' order by name",
    ).all().map((r) => (r as { name: string }).name);
    expect(names).toEqual(["ix_monitors_code", "ix_positions_name"]);
  });

  it("keeps a monitor unique as a whole rule, never as a (code, field) alone (#501)", () => {
    monitor("a".repeat(32));
    // the same contract watched on a different field is legitimate
    expect(() => monitor("b".repeat(32), "US.SPXW261016C8050000", "mid_price")).not.toThrow();
    // ...and so, since #501, is a second rule on one field that differs in anything it compares
    const code = "US.SPXW261016C8050000";
    expect(() => monitor("d".repeat(32), code, "option_delta", 0.3)).not.toThrow();
    expect(() => monitor("e".repeat(32), code, "option_delta", 0.5, "below")).not.toThrow();
    expect(() => monitor("f".repeat(32), code, "option_delta", 0.5, "above", "signed")).not.toThrow();
    // an exact copy is not: every alarm would be sent twice
    expect(() => monitor("c".repeat(32))).toThrow(/UNIQUE|constraint/i);
  });

  it("keeps a position's name unique", () => {
    position("a".repeat(32), "1016_IC");
    expect(() => position("b".repeat(32), "1016_IC")).toThrow(/UNIQUE|constraint/i);
  });

  it("keeps a reference's code unique", () => {
    // the route refuses a duplicate with a 409 after a `findReferenceByCode` of its own, so its
    // test passes with no constraint at all; the table-level UNIQUE is also invisible to the
    // index test above, which filters out the `sqlite_autoindex_` a table-level UNIQUE creates
    reference("a".repeat(32), "US.SPY");
    // a second row for a different code is what the table is for
    expect(() => reference("b".repeat(32), "HK.800000")).not.toThrow();
    expect(() => reference("c".repeat(32), "US.SPY")).toThrow(/UNIQUE|constraint/i);
  });
});

describe("the pragmas", () => {
  it("enforces foreign keys, which SQLite does not do by default", () => {
    // without this, a link to a monitor that does not exist is accepted silently and the row
    // becomes an orphan — the shape of the three bugs in #70-#72
    expect(() => db.prepare("insert into monitor_positions values (?, ?)")
      .run("nope".repeat(8), "alsonope".repeat(4))).toThrow(/FOREIGN KEY/i);
  });

  it("enforces EACH end of a link, not just one of them", () => {
    // a row with both ends missing is rejected by either constraint alone, so testing only that
    // case let one of the two be dropped without any test noticing
    monitor("m".repeat(32));
    position("p".repeat(32), "one");
    expect(() => db.prepare("insert into monitor_positions values (?, ?)")
      .run("m".repeat(32), "ghost".repeat(6) + "pp"), "real monitor, missing position")
      .toThrow(/FOREIGN KEY/i);
    expect(() => db.prepare("insert into monitor_positions values (?, ?)")
      .run("ghost".repeat(6) + "mm", "p".repeat(32)), "missing monitor, real position")
      .toThrow(/FOREIGN KEY/i);
  });

  it("accepts a link whose both ends exist", () => {
    monitor("m".repeat(32));
    position("p".repeat(32), "1016_IC");
    expect(() => db.prepare("insert into monitor_positions values (?, ?)")
      .run("m".repeat(32), "p".repeat(32))).not.toThrow();
  });

  it("is in WAL, as the Python's file is", () => {
    expect(db.prepare("pragma journal_mode").get()).toMatchObject({ journal_mode: "wal" });
  });
});

describe("a transaction", () => {
  const count = (t: string) =>
    (db.prepare(`select count(*) n from ${t}`).get() as { n: number }).n;

  it("commits everything when the body finishes", () => {
    atomic(db, () => {
      monitor("a".repeat(32));
      position("b".repeat(32), "one");
    });
    expect(count("monitors")).toBe(1);
    expect(count("positions")).toBe(1);
  });

  it("rolls everything back when the body throws", () => {
    expect(() => atomic(db, () => {
      monitor("a".repeat(32));
      throw new Error("boom");
    })).toThrow("boom");
    expect(count("monitors")).toBe(0);
  });

  it("rolls back a half-finished delete, which is the case it exists for", () => {
    // clearing monitor_positions and removing what it pointed at must happen together: a commit
    // in between leaves either an orphan link or a monitor nothing can delete
    monitor("m".repeat(32));
    position("p".repeat(32), "one");
    db.prepare("insert into monitor_positions values (?, ?)").run("m".repeat(32), "p".repeat(32));

    expect(() => atomic(db, () => {
      db.prepare("delete from monitor_positions where monitor_id = ?").run("m".repeat(32));
      throw new Error("interrupted");
    })).toThrow("interrupted");
    expect(count("monitor_positions")).toBe(1);
  });

  it("rolls back when a constraint fails partway through", () => {
    monitor("a".repeat(32));
    expect(() => atomic(db, () => {
      position("b".repeat(32), "one");
      monitor("c".repeat(32)); // duplicate code+field
    })).toThrow();
    expect(count("positions")).toBe(0);
    expect(count("monitors")).toBe(1);
  });

  it("returns what the body returned", () => {
    expect(atomic(db, () => 42)).toBe(42);
  });

  // It awaited the body, so even a synchronous one held the transaction open across a turn of the
  // event loop: a second transaction begun meanwhile — two requests, or a request and a sweep —
  // met "cannot start a transaction within a transaction", and any other statement run then was
  // committed or rolled back with somebody else's work.
  it("never yields while open, so two begun together both commit", async () => {
    const [a, b] = await Promise.allSettled([
      Promise.resolve().then(() => atomic(db, () => monitor("a".repeat(32)))),
      Promise.resolve().then(() => atomic(db, () => position("b".repeat(32), "one"))),
    ]);
    expect([a.status, b.status]).toEqual(["fulfilled", "fulfilled"]);
    expect([count("monitors"), count("positions")]).toEqual([1, 1]);
  });

  it("leaves no unhandled rejection behind when the refused body later fails", async () => {
    const unhandled: unknown[] = [];
    const listen = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", listen);
    try {
      expect(() => atomic(db, (async () => { throw new Error("late"); }) as unknown as () => void))
        .toThrow(/must not await/);
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listen);
    }
  });

  it("refuses a body that awaits, rolling back what it did before", () => {
    expect(() => atomic(db, (async () => { monitor("a".repeat(32)); }) as unknown as () => void))
      .toThrow(/must not await/);
    expect(count("monitors")).toBe(0);
  });
});

describe("binding values", () => {
  it("refuses a JavaScript boolean, which is why the conversion helpers exist", () => {
    // node:sqlite will not bind true/false at all. Without toSqliteBool every enabled flag
    // would throw at the first write, or worse, be written as something else.
    monitor("a".repeat(32));
    expect(() => db.prepare("update monitors set enabled = ? where id = ?")
      .run(true as never, "a".repeat(32))).toThrow(/cannot be bound/i);
    expect(() => db.prepare("update monitors set enabled = ? where id = ?")
      .run(toSqliteBool(true), "a".repeat(32))).not.toThrow();
    expect(db.prepare("select enabled from monitors").get()).toMatchObject({ enabled: 1 });
  });

  it("round-trips a boolean through the column the Python writes 0 and 1 into", () => {
    monitor("a".repeat(32));
    db.prepare("update monitors set enabled = ?").run(toSqliteBool(false));
    const row = db.prepare("select enabled from monitors").get() as { enabled: number };
    expect(row.enabled).toBe(0);
    expect(fromSqliteBool(row.enabled)).toBe(false);
  });
});
