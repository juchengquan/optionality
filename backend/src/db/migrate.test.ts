/** The schema migrations, which the TypeScript side did not have until now.
 *
 *  `applySchema` is documented as safe only on an empty database, so from the cutover until this
 *  change there was no way to alter the live file at all — the first schema change had to decide
 *  how. Alembic was the alternative and it leaves in three weeks with the Python (phase 10), so
 *  this is the mechanism that outlives it. See ADR 0011.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { takenInSession } from "optionality/domain/expiry";

import { COLUMNS } from "./rows.ts";
import { createDatabase, openDatabase } from "./open.ts";
import { APPLIED_TABLE, migrate, pendingMigrations, stampAll } from "./migrate.ts";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "optionality-migrate-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const columns = (db: DatabaseSync, table: string) =>
  (db.prepare(`select name from pragma_table_info(?)`).all(table) as { name: string }[])
    .map((r) => r.name);
const tables = (db: DatabaseSync) =>
  (db.prepare("select name from sqlite_master where type='table'").all() as { name: string }[])
    .map((r) => r.name);

/** The shape the live database actually had when this mechanism was written. A verbatim
 *  transcription, and a historical fact rather than a copy of anything that can now change —
 *  schema.sql carries the NEW shape, so it cannot be used to build the old one. */
function preChangeDatabase(path: string): DatabaseSync {
  const db = openDatabase(path);
  db.exec(`
    CREATE TABLE positions (
      id VARCHAR(32) NOT NULL,
      name VARCHAR(100) NOT NULL,
      strategy VARCHAR(50),
      strike_date VARCHAR(10) NOT NULL,
      contracts INTEGER NOT NULL,
      entry FLOAT,
      legs JSON NOT NULL,
      created_at DATETIME NOT NULL,
      PRIMARY KEY (id)
    );
    CREATE UNIQUE INDEX ix_positions_name ON positions (name);
  `);
  // ...and the rules and their links, as schema-base.sql records them: 0017 rebuilds the first and
  // sets the second aside, so a fragment without them is a database no migration could meet
  const base = readFileSync(new URL("../../../schema/schema-base.sql", import.meta.url), "utf8");
  for (const table of ["monitors", "monitor_positions"]) {
    db.exec(new RegExp(`CREATE TABLE ${table} \\([\\s\\S]*?\\n\\);`).exec(base)![0]);
  }
  return db;
}

describe("migrating a database that predates the mechanism", () => {
  it("adds what the exit schedule needs, keeping the rows that were there", () => {
    const db = preChangeDatabase(join(dir, "old.db"));
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values ('p1', '1120_IC', null, '2026-11-20', 1, 6.86, '[]', '2026-10-06 04:15:51')`,
    ).run();

    migrate(db);

    expect(columns(db, "positions")).toContain("opened_at");
    expect(columns(db, "positions")).toContain("manage_notified_at");
    expect(tables(db)).toContain("position_samples");
    // the point of a migration rather than a rebuild: the holding survives it
    const row = db.prepare("select name, entry, opened_at from positions").get() as
      { name: string; entry: number; opened_at: string | null };
    expect(row).toEqual({ name: "1120_IC", entry: 6.86, opened_at: null });
    db.close();
  });

  it("is a no-op the second time, and the tenth", () => {
    const db = preChangeDatabase(join(dir, "twice.db"));
    migrate(db);
    const after = columns(db, "positions");
    for (let i = 0; i < 9; i++) migrate(db);
    expect(columns(db, "positions")).toEqual(after);
    db.close();
  });
});

describe("a database built from schema.sql", () => {
  it("is stamped, so nothing is applied to it twice", () => {
    // schema.sql carries the new shape, so re-applying the migration would fail on a duplicate
    // column. Stamping on creation is what alembic does, and what the cutover did by hand.
    const db = createDatabase(join(dir, "fresh.db"));
    expect(pendingMigrations(db)).toEqual([]);
    expect(() => migrate(db)).not.toThrow();
    expect(columns(db, "positions")).toContain("opened_at");
    db.close();
  });

  it("agrees with the migrated shape, column for column", () => {
    // the two paths into a database must not diverge: a fresh test database and the live file
    // have to be the same thing, or tests pass against a schema production does not have
    const fresh = createDatabase(join(dir, "a.db"));
    const migrated = preChangeDatabase(join(dir, "b.db"));
    migrate(migrated);

    expect(columns(migrated, "positions")).toEqual(columns(fresh, "positions"));
    expect(columns(migrated, "position_samples")).toEqual(columns(fresh, "position_samples"));
    fresh.close();
    migrated.close();
  });
});

describe("when a migration fails", () => {
  it("records nothing and leaves the database as it was", () => {
    const db = preChangeDatabase(join(dir, "bad.db"));
    const bad = join(dir, "migrations");
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, "9999-broken.sql"),
      "ALTER TABLE positions ADD COLUMN ok INTEGER;\nTHIS IS NOT SQL;\n");

    expect(() => migrate(db, bad)).toThrow();
    // both halves rolled back: the column it managed to add, and the record of having run
    expect(columns(db, "positions")).not.toContain("ok");
    const applied = db.prepare(`select count(*) n from ${APPLIED_TABLE}`).get() as { n: number };
    expect(applied.n).toBe(0);
    db.close();
  });
});

describe("what is pending", () => {
  it("is every file not yet recorded, in name order", () => {
    const db = preChangeDatabase(join(dir, "order.db"));
    const d = join(dir, "m");
    mkdirSync(d, { recursive: true });
    for (const n of ["0002-b.sql", "0001-a.sql", "0010-c.sql"]) {
      writeFileSync(join(d, n), "select 1;");
    }
    expect(pendingMigrations(db, d)).toEqual(["0001-a.sql", "0002-b.sql", "0010-c.sql"]);
    migrate(db, d);
    expect(pendingMigrations(db, d)).toEqual([]);
    db.close();
  });

  it("stamps without running, which is how a fresh database skips history", () => {
    const db = preChangeDatabase(join(dir, "stamp.db"));
    stampAll(db);
    expect(pendingMigrations(db)).toEqual([]);
    // stamping did NOT apply it — this database is still the old shape, which is why stampAll
    // is only ever called on one built from schema.sql
    expect(columns(db, "positions")).not.toContain("opened_at");
    db.close();
  });
});

describe("the schema file itself", () => {
  it("declares position_samples one row per position per day", () => {
    const db = createDatabase(join(dir, "pk.db"));
    // a sample belongs to a Position and the foreign key says so — this insert is refused
    // outright without one, which is the behaviour wanted and how this test first failed
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values ('p1', '1120_IC', null, '2026-11-20', 1, 6.86, '[]', '2026-10-06 04:15:51')`,
    ).run();
    db.prepare(`insert into position_samples (position_id, observed_on, dte, cost_to_close)
                values ('p1', '2026-10-12', 39, 6.50)`).run();
    // a second sweep on the same day replaces rather than accumulates: the sweep runs every
    // 60 seconds and a day of samples is a day, not 1,440 of them
    db.prepare(`insert or replace into position_samples (position_id, observed_on, dte, cost_to_close)
                values ('p1', '2026-10-12', 39, 6.55)`).run();
    const rows = db.prepare("select * from position_samples").all() as { cost_to_close: number }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.cost_to_close).toBe(6.55);

    // and a sample for a Position that does not exist is refused, so the series cannot outlive
    // the holding it describes
    expect(() => db.prepare(
      `insert into position_samples (position_id, observed_on, dte, cost_to_close)
       values ('nope', '2026-10-12', 39, 1.0)`).run()).toThrow(/FOREIGN KEY/);
    db.close();
  });

  it("declares watch_samples one row per set of contracts per day, belonging to no rule (#402)", () => {
    const db = createDatabase(join(dir, "watch.db"));
    const put = (mid: string) => db.prepare(
      `insert or replace into watch_samples (contracts, observed_on, dte, legs_mid, observed_at)
       values ('US.SPXW261218P6750000,US.SPXW261218P6800000', '2026-11-13', 35, ?,
               '2026-11-13 21:14:00.000000')`).run(mid);
    put('{"US.SPXW261218P6750000":3.1,"US.SPXW261218P6800000":4.2}');
    put('{"US.SPXW261218P6750000":3.0,"US.SPXW261218P6800000":4.1}');
    const rows = db.prepare("select legs_mid from watch_samples").all() as { legs_mid: string }[];
    expect(rows).toEqual([{ legs_mid: '{"US.SPXW261218P6750000":3.0,"US.SPXW261218P6800000":4.1}' }]);
    // no foreign key: a history outlives the rule that watched it, and is found again by whatever
    // next watches or holds the same contracts — no rule of that name need exist
    expect(db.prepare("select count(*) n from pragma_foreign_key_list('watch_samples')").get())
      .toEqual({ n: 0 });
    db.close();
  });
});

describe("0004: a Leg's Side is long or short (ADR 0013)", () => {
  const NAME = "0004-side-is-long-or-short.sql";
  /** a database one migration behind: built current, then 0004 un-recorded */
  function behind(): DatabaseSync {
    const db = createDatabase(join(dir, "behind.db"));
    db.prepare(`delete from ${APPLIED_TABLE} where name = ?`).run(NAME);
    return db;
  }
  const insert = (db: DatabaseSync, id: string, legs: string) => db.prepare(
    `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
     values (?, ?, null, '2026-11-20', 1, 6.86, ?, '2026-10-06 04:15:51')`,
  ).run(id, id, legs);
  const legsOf = (db: DatabaseSync, id: string) =>
    JSON.parse((db.prepare("select legs from positions where id = ?").get(id) as { legs: string }).legs);

  it("renames every Side, keeping the legs' order and every other field", () => {
    const db = behind();
    insert(db, "ic", JSON.stringify([
      { side: "bought", option_type: "PUT", strike: 6450 },
      { side: "sold", option_type: "PUT", strike: 6500 },
      { side: "sold", option_type: "CALL", strike: 7100 },
      { side: "bought", option_type: "CALL", strike: 7150 },
    ]));
    expect(migrate(db)).toEqual([NAME]);
    expect(legsOf(db, "ic")).toEqual([
      { side: "long", option_type: "PUT", strike: 6450 },
      { side: "short", option_type: "PUT", strike: 6500 },
      { side: "short", option_type: "CALL", strike: 7100 },
      { side: "long", option_type: "CALL", strike: 7150 },
    ]);
  });

  it("reads the JSON rather than matching text, so Python's spacing migrates too", () => {
    // rows that came across from the Python database were written by json.dumps, which puts a
    // space after every colon — a text replace of '"side":"sold"' would leave them untouched
    const db = behind();
    insert(db, "py", '[{"side": "sold", "option_type": "PUT", "strike": 6500.0}]');
    migrate(db);
    expect(legsOf(db, "py")).toEqual([{ side: "short", option_type: "PUT", strike: 6500 }]);
  });

  it("leaves a Position with no legs, and one already renamed, as they were", () => {
    const db = behind();
    insert(db, "empty", "[]");
    insert(db, "done", '[{"side":"short","option_type":"CALL","strike":7100}]');
    migrate(db);
    expect(legsOf(db, "empty")).toEqual([]);
    expect(legsOf(db, "done")).toEqual([{ side: "short", option_type: "CALL", strike: 7100 }]);
  });
});

describe("0005: the run pipeline's tables go with it (phase 10, ADR 0014)", () => {
  const NAME = "0005-drop-the-run-pipeline.sql";
  const GONE = ["configs", "schedules", "runs", "reports", "alembic_version"];

  it("drops exactly the run pipeline's tables and alembic's, and keeps every other row", () => {
    const db = createDatabase(join(dir, "behind.db"));
    db.prepare(`delete from ${APPLIED_TABLE} where name = ?`).run(NAME);
    // what 0005 removes has to exist first for the test to mean anything; a database one
    // migration behind is built current, so the tables are put back the way they last were
    db.exec(`
      CREATE TABLE IF NOT EXISTS configs (id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS schedules (id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS runs (id VARCHAR(32) PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS alembic_version (version_num VARCHAR(32) PRIMARY KEY);
    `);
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values ('p1', '1120_IC', null, '2026-11-20', 1, 3.0, '[]', '2026-10-06 04:15:51')`,
    ).run();

    expect(migrate(db)).toEqual([NAME]);
    expect(tables(db).filter((t) => GONE.includes(t))).toEqual([]);
    expect(tables(db)).toEqual(expect.arrayContaining(
      ["monitors", "positions", "monitor_positions", "position_samples", APPLIED_TABLE]));
    expect(db.prepare("select count(*) n from positions").get()).toEqual({ n: 1 });
  });

  it("is what schema.sql describes, so a fresh database has none of them either", () => {
    const db = createDatabase(join(dir, "fresh.db"));
    expect(tables(db).filter((t) => GONE.includes(t))).toEqual([]);
  });
});

/** The two roads into a database must arrive at the same place.
 *
 *  A test database is BUILT from schema.sql and stamped; the live file is MIGRATED. Everything in
 *  this suite above checks the second road against a hand-written fragment of the first, covering
 *  `positions` and `position_samples` — which is what the migrations of the day touched. Nothing
 *  compared the roads as wholes, and .claude/rules/schema.md claims the compiler and rows.test.ts
 *  make a half-done schema change fail rather than drift. They tie three legs of four: rows.test.ts
 *  builds its subject with `createDatabase`, so it reads schema.sql, and the migrations directory
 *  was compared to nothing at all.
 *
 *  Two changes passed every check and broke the live database:
 *    a column added to schema.sql, COLUMNS, NULLABLE and the row interface with NO migration file
 *      — green, because every test database is built from schema.sql; `no such column` after the
 *      next deploy;
 *    a migration writing NOT NULL DEFAULT '' for a column schema.sql leaves nullable — green, and
 *      the live table then rejects the nulls NULLABLE and the row interface both promise.
 *
 *  This is what notices, and it needs a baseline that predates the first migration: schema-base.sql
 *  (a transcription, see its header).
 */
describe("0015: no price read outside a regular session is a day's price (#416)", () => {
  const NAME = "0015-no-overnight-price-is-a-close.sql";
  /** a database one migration behind: built current, then 0015 un-recorded */
  function behind(): DatabaseSync {
    const db = createDatabase(join(dir, "behind.db"));
    db.prepare(`delete from ${APPLIED_TABLE} where name = ?`).run(NAME);
    db.prepare(
      `insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
       values ('pos-1', 'condor', null, '2026-12-18', 1, 6.4, '[]', '2026-11-02 14:30:00.000000')`,
    ).run();
    return db;
  }
  /** Every edge the domain draws, in both of New York's offsets and across both changes of the
   *  clocks, as stored: the live rows the migration exists for among them. */
  const STAMPS = [
    // the live database's two GTH rows (Sunday 20:15:07 and Monday 00:00 New York, EST)
    "2026-11-16 01:15:07.004000", "2026-11-16 05:00:06.363000",
    // Friday's and Thursday's closes, 16:14 EST
    "2026-11-13 21:14:59.561000", "2026-11-12 21:14:58.100000",
    // the session's edges in EST: 09:29:59.999, 09:30, 16:15, 16:15:00.001
    "2026-11-09 14:29:59.999000", "2026-11-09 14:30:00.000000", "2026-11-09 21:15:00.000000",
    "2026-11-09 21:15:00.001000",
    // ...and in EDT
    "2026-10-01 13:29:59.999000", "2026-10-01 13:30:00.000000", "2026-10-01 20:15:00.000000",
    "2026-10-01 20:15:00.001000",
    // the Curb, a weekend's noon, Saturday's midnight fill, a weekday's evening
    "2026-11-13 21:40:00.000000", "2026-11-14 17:00:00.000000", "2026-11-14 05:00:12.407000",
    "2026-11-11 01:00:00.000000",
    // the Mondays after each change of the clocks, at 09:30 New York, and the Sundays themselves
    "2026-03-09 13:30:00.000000", "2026-03-09 13:29:59.000000", "2026-11-02 14:30:00.000000",
    "2026-11-02 14:29:59.000000", "2026-03-08 06:59:59.000000", "2026-03-08 07:00:00.000000",
    "2026-11-01 05:59:59.000000", "2026-11-01 06:00:00.000000",
    // a stamp with no fraction, and one with a short fraction
    "2026-11-10 15:00:00", "2026-11-10 21:15:00.5",
  ];

  it("clears exactly the holdings' prices the domain would not read as a session's", () => {
    const db = behind();
    const insert = db.prepare(
      `insert into position_samples (position_id, observed_on, dte, cost_to_close, legs_iv, observed_at, spx)
       values ('pos-1', ?, 30, 3.05, '{"a":14.5}', ?, 6900.5)`,
    );
    STAMPS.forEach((stamp, i) => insert.run(`d${String(i).padStart(3, "0")}`, stamp));
    // a row with no stamp, and one that will not read, are left as they are
    insert.run("legacy", null);
    insert.run("garbled", "2026-11-14T17:00:00Z");
    expect(migrate(db)).toEqual([NAME]);

    const rows = db.prepare("select observed_on, observed_at, cost_to_close, legs_iv, spx from position_samples")
      .all() as { observed_on: string; observed_at: string | null; cost_to_close: number | null; legs_iv: string; spx: number }[];
    for (const r of rows) {
      const kept = r.observed_on === "legacy" || r.observed_on === "garbled" || takenInSession(r.observed_at);
      expect(r.cost_to_close, `${r.observed_at}`).toBe(kept ? 3.05 : null);
      // the row stays, and everything but its price
      expect([r.legs_iv, r.spx]).toEqual(['{"a":14.5}', 6900.5]);
    }
    // and the classification is not trivial: some of each
    expect(rows.filter((r) => r.cost_to_close === null).length).toBeGreaterThan(10);
    expect(rows.filter((r) => r.cost_to_close !== null).length).toBeGreaterThan(5);
  });

  it("clears exactly the watched days' mids the domain would not read as a session's", () => {
    const db = behind();
    const insert = db.prepare(
      `insert into watch_samples (contracts, observed_on, dte, legs_mid, legs_iv, observed_at)
       values ('US.X', ?, 30, '{"US.X":3.65}', '{"US.X":14.5}', ?)`,
    );
    STAMPS.forEach((stamp, i) => insert.run(`d${String(i).padStart(3, "0")}`, stamp));
    migrate(db);
    const rows = db.prepare("select observed_at, legs_mid, legs_iv from watch_samples").all() as
      { observed_at: string; legs_mid: string | null; legs_iv: string }[];
    expect(rows).toHaveLength(STAMPS.length);
    for (const r of rows) {
      expect(r.legs_mid, r.observed_at).toBe(takenInSession(r.observed_at) ? '{"US.X":3.65}' : null);
      expect(r.legs_iv).toBe('{"US.X":14.5}');
    }
  });
});

describe("0017: rules on one (code, field) may be several, an exact copy never (#501)", () => {
  const NAME = "0017-several-rules-on-one-field.sql";
  /** A database as the live one stood before 0017: schema-base.sql migrated by every file before
   *  it, so `monitors` carries the old `UNIQUE (code, field)` — then filled. */
  function before(): DatabaseSync {
    const earlier = join(dir, "earlier");
    mkdirSync(earlier);
    const all = new URL("../../../schema/migrations/", import.meta.url);
    for (const name of readdirSync(all).filter((n) => n.endsWith(".sql") && n < NAME)) {
      writeFileSync(join(earlier, name), readFileSync(new URL(name, all)));
    }
    const db = openDatabase(join(dir, "before.db"));
    db.exec(readFileSync(new URL("../../../schema/schema-base.sql", import.meta.url), "utf8"));
    migrate(db, earlier);
    db.exec(`
      insert into positions (id, name, strategy, strike_date, contracts, entry, legs, created_at)
      values ('pos-1', 'condor', null, '2026-12-18', 1, 6.4, '[]', '2026-11-02 14:30:00.000000');
      insert into monitors values
        ('m-1', 'condor', '2026-12-18', 'CMB', 0, 'mid_price', -3.81, 'below', 'signed',
         '[{"sign":-1,"option_type":"PUT","strike":6350}]', 'all', 1, null, 1, -3.9,
         '2026-12-15 15:00:00.000000', '2026-12-15 14:00:00.000000', '2026-12-01 10:00:00.000000'),
        ('m-2', 'US.SPXW261218P6350000', '2026-12-18', 'PUT', 6350, 'option_delta', 0.12, 'above',
         'abs', null, null, 0, 'manual', 0, null, null, null, '2026-12-02 10:00:00.000000');
      insert into monitor_positions values ('m-1', 'pos-1');
    `);
    return db;
  }
  const everything = (db: DatabaseSync) => ({
    monitors: db.prepare("select * from monitors order by id").all(),
    links: db.prepare("select * from monitor_positions order by monitor_id").all(),
  });

  it("keeps every rule, column for column, and every link", () => {
    const db = before();
    const was = everything(db);
    expect(migrate(db)[0]).toBe(NAME);
    expect(everything(db)).toEqual(was);
    expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    db.close();
  });

  it("lets a second rule on one (code, field) in, and refuses an exact copy of one", () => {
    const db = before();
    migrate(db);
    const add = db.prepare(
      `insert into monitors (id, code, strike_date, option_type, strike, field, threshold, direction,
       compare, enabled, triggered, created_at)
       values (?, 'condor', '2026-12-18', 'CMB', 0, 'mid_price', ?, ?, ?, 1, 0, '2026-12-16 10:00:00')`,
    );
    // an entry signal beside the stop: another threshold, another direction, another compare
    expect(() => add.run("m-3", 3.51, "above", "abs")).not.toThrow();
    expect(() => add.run("m-4", -3.81, "above", "signed")).not.toThrow();
    expect(() => add.run("m-5", -3.81, "below", "abs")).not.toThrow();
    // the stop again, word for word: every alarm would be sent twice
    expect(() => add.run("m-6", -3.81, "below", "signed")).toThrow(/UNIQUE/);
    db.close();
  });

  it("still refuses a link to a rule that is not there, and keeps the code's index", () => {
    const db = before();
    migrate(db);
    expect(() => db.prepare("insert into monitor_positions values ('nope', 'pos-1')").run())
      .toThrow(/FOREIGN KEY/);
    expect(db.prepare("select name from sqlite_master where type='index' and tbl_name='monitors' and sql is not null")
      .all()).toEqual([{ name: "ix_monitors_code" }]);
    db.close();
  });
});

describe("0018: a holding can say it has had its target notice (#578)", () => {
  it("keeps every holding, column for column, and marks none of them as told", () => {
    const earlier = join(dir, "earlier");
    mkdirSync(earlier);
    const all = new URL("../../../schema/migrations/", import.meta.url);
    for (const name of readdirSync(all).filter((n) => n.endsWith(".sql") && n < "0018")) {
      writeFileSync(join(earlier, name), readFileSync(new URL(name, all)));
    }
    const db = openDatabase(join(dir, "before.db"));
    db.exec(readFileSync(new URL("../../../schema/schema-base.sql", import.meta.url), "utf8"));
    migrate(db, earlier);
    db.exec(`
      insert into positions values
        ('pos-1', 'condor', null, '2026-12-18', 1, 6.4, '[]', '2026-11-02 14:30:00.000000', '2026-11-02',
         '2026-11-27 14:30:00.000000', null, null, '2026-11-03 14:30:00.000000'),
        ('pos-2', 'closed', 'butterfly', '2026-11-20', 2, -5, '[]', '2026-10-02 14:30:00.000000', null,
         null, '2026-11-10', 7.5, null);
    `);
    const was = db.prepare("select * from positions order by id").all();
    expect(was).toHaveLength(2);

    migrate(db);
    expect(db.prepare("select * from positions order by id").all())
      .toEqual(was.map((row) => ({ ...row, target_notified_at: null })));
    db.close();
  });
});

describe("the two roads into a database", () => {
  /** The database as it stood before migration 0001, with no schema_migrations table — so every
   *  migration is pending, exactly as it was on the live file. */
  const baseDatabase = (path: string) => {
    const db = openDatabase(path);
    db.exec(readFileSync(new URL("../../../schema/schema-base.sql", import.meta.url), "utf8"));
    return db;
  };

  /** Everything the code can depend on about a column: its name, its position, whether it may be
   *  null, its default and whether it is the key. `columns()` above compares names only, which the
   *  NOT NULL variant above walks straight past. */
  const shape = (db: DatabaseSync, table: string) =>
    db.prepare(`select name, type, "notnull", dflt_value, pk from pragma_table_info(?)`).all(table);

  it("ends at the same shape, for every table the code reads", () => {
    const migrated = baseDatabase(join(dir, "base.db"));
    migrate(migrated);
    const fresh = createDatabase(join(dir, "fresh.db"));

    // COLUMNS is the list of tables the code reads, and its own comment says a table left out of
    // it is a table nothing checks — so iterating it is what makes this cover the schema rather
    // than a chosen corner of it.
    for (const table of Object.keys(COLUMNS)) {
      expect(shape(migrated, table), `${table} differs between the two roads`)
        .toEqual(shape(fresh, table));
    }
    migrated.close();
    fresh.close();
  });

  /** The indexes as SQLite itself records them, `sqlite_autoindex_…` rows included. Those are how
   *  a table-level UNIQUE shows up, and they carry no `sql`, so an index comparison that filtered
   *  them out — as open.test.ts's by-name listing does — would see a dropped `UNIQUE (code)` as
   *  nothing at all. */
  const indexes = (db: DatabaseSync) =>
    db.prepare("select name, tbl_name, sql from sqlite_master where type='index' order by name")
      .all();

  /** Every link out of a table: which table it points at, which columns, and what happens to the
   *  child row. A foreign key is in the CREATE TABLE text, so a table-recreating migration drops
   *  one by omission and the orphan rows the pragma was turned on to prevent become legal again. */
  const foreignKeys = (db: DatabaseSync, table: string) =>
    db.prepare(`select "table", "from", "to", on_update, on_delete from pragma_foreign_key_list(?)
      order by "table", "from"`).all(table);

  it("ends with the same indexes and the same foreign keys", () => {
    // the shape test above compares columns, which is three quarters of a schema: a constraint, an
    // index and a foreign key are all invisible to pragma_table_info. Removing `UNIQUE (code)`
    // from one road alone is then a divergence nothing reported.
    const migrated = baseDatabase(join(dir, "base-constraints.db"));
    migrate(migrated);
    const fresh = createDatabase(join(dir, "fresh-constraints.db"));

    expect(indexes(migrated)).toEqual(indexes(fresh));
    for (const table of Object.keys(COLUMNS)) {
      expect(foreignKeys(migrated, table), `${table}'s foreign keys differ between the two roads`)
        .toEqual(foreignKeys(fresh, table));
    }
    migrated.close();
    fresh.close();
  });

  it("leaves no table behind on either road", () => {
    // the other direction: a table created by schema.sql and by no migration is missing from the
    // live file, and one the migrations fail to drop outlives the code that read it. 0005 drops
    // five of those, and the baseline still has them because the live database did.
    const migrated = baseDatabase(join(dir, "base2.db"));
    migrate(migrated);
    const fresh = createDatabase(join(dir, "fresh2.db"));

    expect(tables(migrated).sort()).toEqual(tables(fresh).sort());
    migrated.close();
    fresh.close();
  });

  it("knows the baseline is older than every migration", () => {
    // a baseline quietly brought up to date would make both tests above pass by agreeing with
    // nothing. It is only a baseline while every migration still has work to do on it.
    const db = baseDatabase(join(dir, "base3.db"));
    expect(pendingMigrations(db)).toEqual(
      readdirSync(new URL("../../../schema/migrations/", import.meta.url))
        .filter((n) => n.endsWith(".sql")).sort(),
    );
    db.close();
  });
});
