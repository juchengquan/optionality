/** Converting between what SQLite stores and what TypeScript works in (ADR 0009, phase 4).
 *
 *  Booleans are the reason this file exists: node:sqlite REFUSES a JavaScript boolean as a bind
 *  value — "Provided value cannot be bound to SQLite parameter" — so every write of `enabled`,
 *  `triggered` or `notify` has to go through here. The Python's rows hold 0 and 1, and so must
 *  ours, or the file stops being one both can read.
 *
 *  Minting an id belongs here for the same reason: it is a value shaped for a stored column.
 */
import { randomUUID } from "node:crypto";

/** A new row id: uuid4().hex in the Python — 32 hex characters, no dashes, which every
 *  `id VARCHAR(32)` column is sized for. One definition, because a dashed uuid is 36. */
export function newId(): string {
  return randomUUID().replaceAll("-", "");
}

/** A boolean on its way into the database. */
export function toSqliteBool(value: boolean): 0 | 1 {
  return value ? 1 : 0;
}

/** A boolean on its way out. Anything non-zero is true, which is what SQLAlchemy does. */
export function fromSqliteBool(value: number): boolean {
  return value !== 0;
}

/** JSON on its way into the database.
 *
 *  Note the Python writes `[{"sign": -1, ...}]` with spaces after the separators, and 8050.0
 *  rather than 8050; JSON.stringify writes neither. The values are the same and both sides parse
 *  the other's text, so new rows will look different from copied ones. That is accepted, not
 *  overlooked: matching Python's repr would mean writing a JSON serialiser to imitate another
 *  language's formatting, and nothing reads these bytes except a JSON parser.
 */
export function toSqliteJson(value: unknown): string {
  return JSON.stringify(value);
}

/** A stored value for a reply that must answer whatever a damaged row holds (#422, #574): the text or the
 *  figure it is, or null for anything else — an infinity included, which JSON cannot write. */
export function textOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Whether a stored value is the one it was. A column holding bytes is a new array at every read, so
 *  two reads of one row are never `===`: a rule damaged that way read as redefined at every sweep, and
 *  was never switched off (#574). */
export function sameStored(a: unknown, b: unknown): boolean {
  return a === b || (a instanceof Uint8Array && b instanceof Uint8Array && Buffer.compare(a, b) === 0);
}

export function fromSqliteJson<T>(value: string | null): T | null {
  return value === null ? null : (JSON.parse(value) as T);
}
