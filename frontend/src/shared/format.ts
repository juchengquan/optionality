import type { Leg } from "./api";
import { ET, stampParts, weekdayDate, zoneOfStamp } from "./times";

/** Display rules the page shares between its arrangements. */

export const DASH = "—";

/** A leg as the page writes it: its side (`short` unset for the one contract a rule watches,
 *  which is no position and has no side), its type, its strike and its quantity, absent for one. */
export interface WrittenLeg { short?: boolean; option_type: string; strike: number; qty?: number }

/** How a place writes a leg: `signs` as the book and the charts write it, `−2C8150`, with the true
 *  minus (one format, 2026-11-16: the book's hyphen-minus and the charts' minus were two); `words`
 *  as the inspector writes it, `short 2× CALL 8150`; and `name`, its contract alone, `C8150`, as
 *  the strike strip and the SPX chart name a strike. */
export type LegForm = "signs" | "words" | "name";

/** −C8150 +C8100: the signs are what the signed-sum engine keys off, so a leg entered backwards is
 *  visible at a glance. A quantity sits between the sign and the contract, `−2C8150`, and a
 *  quantity of one is not written (#351). Every place that writes a leg draws it through
 *  `shared/Legs.tsx`, from these parts, and writes a structure's legs short first (`shortFirst`).
 *
 *  A leg's text in three parts — before its type, its type, after it — so the drawing can mark the
 *  type for its colour (#391) and still write exactly these characters. */
export function legParts(l: WrittenLeg, form: LegForm): [string, string, string] {
  const many = l.qty !== undefined && l.qty !== 1;
  if (form === "words") {
    return [`${l.short === undefined ? "" : l.short ? "short " : "long "}${many ? `${l.qty}× ` : ""}`, l.option_type, ` ${l.strike}`];
  }
  if (form === "name") return ["", l.option_type[0]!, String(l.strike)];
  const sign = l.short === undefined ? "" : l.short ? "\u2212" : "+";
  return [`${sign}${many ? l.qty : ""}`, l.option_type[0]!, String(l.strike)];
}

export const legText = (l: WrittenLeg, form: LegForm): string => legParts(l, form).join("");

/** A structure's legs in the order every place writes them (2026-11-16): the short legs first, then
 *  the long, each side in the order it was given — `−C8050 +C8100`, `−P6800 +P6750`, and a condor's
 *  two shorts before its two wings. A leg with no side (a rule's one contract) keeps its place. */
export function shortFirst<T extends { short?: boolean }>(legs: readonly T[]): T[] {
  const rank = (l: T) => (l.short === true ? 0 : l.short === false ? 1 : 0);
  return legs.map((l, i) => [l, i] as const).sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j).map(([l]) => l);
}

/** A signed leg (`sign`, a combo's) and a held one (`side`, a holding's) as a written leg. */
export const signedLeg = (l: Leg): WrittenLeg =>
  ({ short: l.sign < 0, option_type: l.option_type, strike: l.strike, qty: l.qty });
export const heldLeg = (l: { side: string; option_type: string; strike: number; qty?: number }): WrittenLeg =>
  ({ short: l.side === "short", option_type: l.option_type, strike: l.strike, qty: l.qty });

const NAMED_LEG = /^(?:([+-])([1-9]\d*)?)?([CP]\d+)$/;

/** Whether a card's name only spells out its expiry and its legs' strikes — `20270129_P6200_P6150`
 *  for −P6200 +P6150 — so the card can draw the legs themselves as its title (2026-12-23). A name the
 *  owner chose (`1231_IC`) does not: its legs stay a line of their own under it.
 *
 *  Every part after the first must be one `[CP]<strike>`, each naming one of the spread's own legs
 *  (as a multiset: one leg never counts twice, whatever order the name writes them in), and the
 *  first is the expiry — eight digits as the page writes a date, or six as a code does. Anything
 *  else, a rule's single contract included, is a chosen name.
 *
 *  A part may carry its leg's side, and then its quantity, as `derivedName` (`add.ts`) writes every
 *  leg of anything but a plain two-leg spread: `+P6150`, `-2C7350` (2026-12-24). Both must then be
 *  the leg's, a quantity not written being one: a name that says another structure is not its legs. */
export function namesItsLegs(name: string, legs: readonly WrittenLeg[]): boolean {
  const [expiry, ...parts] = name.split("_");
  if (expiry === undefined || !/^\d{6}(\d{2})?$/.test(expiry)) return false;
  if (legs.length === 0 || parts.length !== legs.length) return false;
  const used = new Set<number>();
  for (const part of parts) {
    const [, sign, qty, contract] = NAMED_LEG.exec(part) ?? [];
    const i = legs.findIndex((l, j) => !used.has(j) && legText(l, "name") === contract
      && (sign === undefined || (l.short === (sign === "-") && (l.qty ?? 1) === Number(qty ?? 1))));
    if (i < 0) return false;
    used.add(i);
  }
  return used.size === legs.length;
}

/** A contract as the owner reads it everywhere — the page, `/monitors`, every alarm: an SPXW code
 *  `US.SPXW261218P6800000` as `20261218 P6800`, its letter before its strike as a leg's is
 *  (`−P6800`), and anything else by `name` (the provider's name, or the code itself).
 *
 *  The domain's `contractName` (`contract.ts`), which the page cannot import (it reaches only the
 *  backend), so `Format.test.ts` holds it to the domain's golden cases, case for case. Until
 *  2026-11-17 this rewrote moomoo's NAME, "SPXW 261218 6800.00P", into `20261218 6800P`: the strike
 *  first, where the legs beside it and the bot wrote the letter first. Strict, as the domain's is: a
 *  code in any other shape is not shortened into a different-looking contract. */
const SPX_CODE = /^US\.SPXW(\d{6})([CP])(0|[1-9]\d*)000$/;

export function contractName(code: string, name: string = code): string {
  const m = SPX_CODE.exec(code);
  return m ? `20${m[1]} ${m[2]}${m[3]}` : name;
}

/** "2026-10-31 04:16:24+08:00" → "2026-10-31 04:16:24".
 *
 *  The service renders every timestamp it sends in DISPLAY_TZ, so the offset is identical on every
 *  row of every table and carries no information at all — the same argument `shortContract` makes
 *  about the SPXW prefix, and in the same place it matters: `last trade` is the widest column on
 *  the single-leg table, measured at 245px against the live book, and six of its twenty-five
 *  characters are this.
 *
 *  It stops at the offset. The DATE stays, because an SPX strike far from the money can go days
 *  without a print — the live book's last trades were yesterday's — and a bare `04:16:24` reads as
 *  this morning, which is a claim about liquidity rather than a shorter way of saying the same
 *  thing.
 *
 *  Strict, and returns anything else untouched: "x" is what every fixture in this repo passes for
 *  a timestamp, and a `Z` or a fractional second would mean the shape changed, which is a reason
 *  to show it whole rather than to guess at it.
 */
const ZONED = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})[+-]\d{2}:\d{2}$/;

export function shortStamp(served: string): string {
  const m = ZONED.exec(served);
  return m ? m[1]! : served;
}

/** Today's TRADING day, as the service counts it: the New York calendar date.
 *
 *  A mirror of `marketDate` in typescript/src/domain/expiry.ts, four lines of Intl rather than an
 *  import, because this package may import only the backend, and only its declared `exports`,
 *  which carry types and the input schemas and no runtime (check-boundaries, ADR 0014 and 0021).
 *  The domain copy is canonical; this one exists so the browser can NAME the day without a round
 *  trip, and `en-CA` is what makes it YYYY-MM-DD with no arithmetic of our own.
 *
 *  It matters because `position_samples.observed_on` is keyed to this calendar and a holding's
 *  `opened_at` has to agree with its first sample or the vol attribution is null. Singapore runs
 *  12 hours ahead of New York, so for the whole local morning — which is when a trade is recorded,
 *  the US session having closed at 04:00 — the local date is a day ahead of this one.
 */
const MARKET_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});

export function marketDay(now: Date = new Date()): string {
  return MARKET_DAY.format(now);
}

/** A market date in its dashed spelling: an expiry is stored either way, 2026-12-18 or 20261218,
 *  as `daysToExpiry` and `dteAtOpen` read it (`normalizeStrikeDate`). */
const dashed = (iso: string) => iso.replace(/^(\d{4})-?(\d{2})-?(\d{2})$/, "$1-$2-$3");

/** Calendar days from a market date to the expiry, as `daysToExpiry` counts the DTE the service serves:
 *  the samples' own (`dte` on each row), and with `marketDay` the book's headings'. */
export const daysTo = (on: string, expiry: string) =>
  Math.round((Date.parse(`${dashed(expiry)}T00:00:00Z`) - Date.parse(`${dashed(on)}T00:00:00Z`)) / 86_400_000);

/** "21:04:37": the wall clock the service wrote on something it served (`fetched_at`, rendered in
 *  DISPLAY_TZ as `2026-11-12 21:04:37+08:00`), read as written — the zone the owner reads every
 *  time the service states, and never the device's — or null where the stamp says no time. A
 *  holding's valuation and a Reference's reading both carry one (#354, #371). */
export function servedClock(served: string | null | undefined): string | null {
  const m = /^\d{4}-\d{2}-\d{2}[ T](\d{2}:\d{2}:\d{2})/.exec(served ?? "");
  return m ? m[1]! : null;
}

/** The same instant in New York, as `09:47:23 EDT`, or null where there is no instant to show.
 *
 *  The service renders its own timestamps in DISPLAY_TZ and sends them as strings
 *  (`2026-10-21 21:47:23+08:00`), which is the zone the owner reads — and says nothing about where
 *  in the TRADING day the figures are. That matters twice over now the dashboard saves pictures:
 *  the person receiving one does not know this dashboard's zone at all.
 *
 *  The abbreviation comes from the tz database (`timeZoneName: "short"`), never from an offset of
 *  ours: it is EDT in October and EST in January, and a second clock with no zone on it would be
 *  worse than no second clock. A space instead of `T` is ISO-adjacent rather than ISO, and V8
 *  parses it — the swap makes that explicit rather than relying on it.
 */
/* `en-US`, not `en-GB`: both put the clock in the same place, and only the American locale
   spells the zone as the market does — en-GB renders `GMT-4` where this needs `EDT`. `hourCycle`
   rather than `hour12: false`, which is the spelling that cannot render midnight as 24:00. */
const MARKET_CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit",
  hourCycle: "h23",
});

export function marketClock(served: string | null | undefined): string | null {
  if (!served) return null;
  const at = new Date(served.replace(" ", "T"));
  // "x" is what every fixture in this repo passes, and a service that has never swept sends
  // nothing at all: "Invalid Date" beside a real figure reads as a fault in the figure
  if (Number.isNaN(at.getTime())) return null;
  // the market's clock is marked `ET` all year, as every New York time on the page is (part F)
  return `${MARKET_CLOCK.format(at)} ${ET}`;
}

/** "21:04:37 SGT", or "Fri 20261113 21:04:37 SGT" where it is not from `now`'s day: when the service fetched,
 *  on the viewer's clock — the stamp as written, in DISPLAY_TZ — with its zone by name, never the
 *  `+08:00` it was served with (part F). The stamp whole where it is not one. */
export function fetchedWords(served: string, now: Date = new Date()): string {
  const p = stampParts(served);
  if (!p) return served;
  const zone = zoneOfStamp(served);
  const clock = `${p.clock}:${p.seconds} ${zone}`;
  if (p.offset === null || p.at === null) return clock;
  const today = new Date(now.getTime() + p.offset * 60_000).toISOString().slice(0, 10);
  return p.date === today ? clock : `${weekdayDate(p.date)} ${clock}`;
}

/** The status line's clock (the owner, 2026-12-17): "22:19:58 ET · 11:19:58 SGT" — the market's
 *  clock first, then the viewer's, where the freshness line said "fetched at" the other way round.
 *  Where the figures are not from the viewer's today, both clocks carry their own day — "Mon 20261214
 *  22:19:58 ET · Tue 20261215 11:19:58 SGT" — since a time alone would read as this morning's. */
export function statusClock(fetchedAt: string | null, now: Date = new Date()): string {
  if (!fetchedAt) return "waiting for first sweep";
  const local = fetchedWords(fetchedAt, now);
  const market = marketClock(fetchedAt);
  const p = stampParts(fetchedAt);
  if (!market || !p?.at) return local;
  const dated = local !== `${p.clock}:${p.seconds} ${zoneOfStamp(fetchedAt)}`;
  return `${dated ? `${weekdayDate(marketDay(p.at))} ` : ""}${market} · ${local}`;
}

/** The freshness line's words: the status line's hover (`StatusLine.tsx`) and the saved
 *  picture's header and its text (#394). Both cadences where the page has one (#442): this page's
 *  refresh and the service's sweep are two knobs, set in two places, and a line naming one read as
 *  if it were the other. The saved picture refreshes nothing, so it names the sweep alone. */
export function freshnessWords(
  fetchedAt: string | null, polledAt: string | null, sweepSeconds: number | null, now: Date = new Date(),
  refreshSeconds: number | null = null,
): string {
  const session = marketClock(fetchedAt);
  return (fetchedAt ? `fetched at ${fetchedWords(fetchedAt, now)}` : "waiting for first sweep")
    + (session ? ` · ${session}` : "")
    + (polledAt ? ` · screen updated ${polledAt}` : "")
    + (refreshSeconds ? ` · refreshes every ${refreshSeconds}s` : "")
    + (sweepSeconds ? ` · alarms checked every ${sweepSeconds}s` : "");
}
