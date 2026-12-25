/** The one place the stored datetime format is known (ADR 0009, phase 4).
 *
 *  Storage is SQLAlchemy's: UTC wall time as text, `2026-09-01 15:39:11.940183`, with no offset
 *  and six fractional digits. Keeping that format is what lets the Python open this file if the
 *  cutover has to be undone, so it is not an implementation detail to tidy up later.
 */
import { displayTime } from "optionality/domain/timefmt";

/** Format an instant the way the Python writes it. */
export function toSqlDatetime(when: Date = new Date()): string {
  const iso = when.toISOString(); // 2026-09-01T15:39:11.940Z — always UTC, always 3 digits
  // six digits with the last three zero: a Date has no finer resolution to offer, and the shape
  // stays identical to every row already in the file
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}000`;
}

const SQL_DATETIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?$/;

/** Read a stored datetime. */
export function fromSqlDatetime(value: string): Date {
  const m = SQL_DATETIME.exec(value);
  if (!m) throw new Error(`not a stored datetime: ${value}`);
  // truncated to milliseconds, not rounded — a Date cannot hold microseconds. Everything that
  // reads these compares them in seconds (the alarm cooldown, the sweep watchdog), so the lost
  // digits cannot change a decision; it is recorded here so nobody later assumes a round trip.
  const ms = (m[3] ?? "").padEnd(3, "0").slice(0, 3);
  // the Z is the point: without it, Date.parse reads this naive text as the machine's local time
  return new Date(`${m[1]}T${m[2]}.${ms}Z`);
}

/** The first and last days a stored time may be on: a day inside each end of the calendar, so that no
 *  zone it is displayed in carries it past the end, which a Python datetime refuses. */
const FIRST_DAY = "0001-01-02";
const LAST_DAY = "9999-12-30";

/** Whether a stored value is a time every reader here can use (#574): written in the stored format, and
 *  naming an instant there was. `fromSqlDatetime` alone is not the question, because a Date ROLLS a day
 *  that never was (30 February is 2 March, 24:00 the next midnight) where a Python datetime refuses it,
 *  and the two backends must agree on which rows are damaged. */
export function readsAsATime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = SQL_DATETIME.exec(value);
  if (!m || m[1]! < FIRST_DAY || m[1]! > LAST_DAY) return false;
  const when = fromSqlDatetime(value);
  if (Number.isNaN(when.getTime())) return false;
  const iso = when.toISOString();
  return iso.slice(0, 10) === m[1] && iso.slice(11, 19) === m[2];
}

/** A stored timestamp as the API reports it. Stored text in, display string out — the two
 *  conversions always travel together, and splitting them is how a naive parse creeps in.
 *
 *  Here rather than in domain/timefmt.ts, which is pure and canonical (the Python mirrors it):
 *  reading the storage format is the database's business, and the one thing this adds. */
export function displayStored(stored: string | null | undefined, tzName = ""): string | null {
  if (stored === null || stored === undefined) return null;
  return displayTime(fromSqlDatetime(stored), tzName);
}

/** ...and for a reply that must answer whatever is stored: null for a value that is no time (#574). */
export function displayWhereReadable(stored: unknown, tzName = ""): string | null {
  return readsAsATime(stored) ? displayStored(stored, tzName) : null;
}
