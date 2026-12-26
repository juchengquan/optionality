/** The three things every query in this directory was writing out by hand.
 *
 *  node:sqlite returns `unknown` from `get` and `all`, so every one of thirty-five queries ended
 *  in `as unknown as MonitorRow[]` — a double cast, repeated, that says nothing about the row and
 *  cannot be checked. And three inserts and two updates built the same column lists and
 *  placeholders from `COLUMNS`, differing only in the table name.
 *
 *  Collected here so that each aggregate's file is SQL and the reason for it, not boilerplate.
 *  The casts are no safer than they were — nothing can make them safe, because the shape comes
 *  from the database rather than from the compiler — but they are now in one place, named, and
 *  held to `schema.sql` by `rows.test.ts` rather than retyped per query.
 */
import type { DatabaseSync, StatementSync } from "node:sqlite";

import { COLUMNS, type TableName } from "../rows.ts";

/** A statement whose integers come back whatever their size (#574).
 *
 *  node:sqlite THROWS for an integer past the last safe one, and throws for the whole read, so one
 *  holding of 10^18 contracts failed every read that listed it. Asked for BigInts it never does, and
 *  `plain` makes each one the Number it always was — the nearest one, past the last safe integer, which
 *  is then `hydrate.ts`'s to refuse by name. */
function reading(db: DatabaseSync, sql: string): StatementSync {
  const statement = db.prepare(sql);
  statement.setReadBigInts(true);
  return statement;
}

/** A row read by `reading`, every column the type it has always been. */
function plain(found: Record<string, unknown>): Record<string, unknown> {
  for (const key of Object.keys(found)) {
    if (typeof found[key] === "bigint") found[key] = Number(found[key]);
  }
  return found;
}

/** Every row a statement answers with, as the row type the caller names.
 *
 *  The cast is the unavoidable one: node:sqlite hands back `unknown`, and what the columns
 *  actually are is `schema.sql`'s business. `rows.test.ts` is what ties the two together.
 *
 *  Every read of a row goes through this or `row`, the joins in `links.ts` included: a read of its own
 *  would fail on the integer these get past (#574).
 */
export function rows<T>(db: DatabaseSync, sql: string, ...params: unknown[]): T[] {
  return reading(db, sql).all(...(params as never[])).map(plain) as unknown as T[];
}

/** The first row, or undefined. */
export function row<T>(db: DatabaseSync, sql: string, ...params: unknown[]): T | undefined {
  const found = reading(db, sql).get(...(params as never[]));
  return found === undefined ? undefined : plain(found) as unknown as T;
}

/** Insert every column the schema declares, in its order.
 *
 *  Every column, not the ones that happen to be set: a row built by `blank()` carries all of
 *  them, and listing only the present keys would let a half-built row through as a row with
 *  defaults. The caller re-reads what it wrote, because SQLite applies the defaults.
 */
export function insertRow<T extends object>(db: DatabaseSync, table: TableName, value: T): void {
  const columns = COLUMNS[table];
  db.prepare(
    `insert into ${table} (${columns.map((c) => `"${c}"`).join(", ")})
     values (${columns.map(() => "?").join(", ")})`,
  ).run(...columns.map((c) => (value as Record<string, unknown>)[c] as never));
}

/** Update the named columns of one row by id, and say whether anything was written.
 *
 *  The caller decides which columns, because PATCH changes only what it was given. False for an
 *  empty change set rather than a statement with no assignments, which SQLite rejects — and the
 *  callers use the answer to skip a pointless re-read.
 */
export function updateFields<T extends object>(
  db: DatabaseSync, table: TableName, id: string, changes: Partial<T>,
): boolean {
  const keys = Object.keys(changes);
  if (keys.length === 0) return false;
  db.prepare(`update ${table} set ${keys.map((k) => `"${k}" = ?`).join(", ")} where id = ?`)
    .run(...keys.map((k) => (changes as Record<string, unknown>)[k] as never), id);
  return true;
}

/** Whether the database answers at all — /health reports rather than raising. */
export function databaseResponds(db: DatabaseSync): boolean {
  try {
    db.prepare("select 1").get();
    return true;
  } catch {
    return false;
  }
}
