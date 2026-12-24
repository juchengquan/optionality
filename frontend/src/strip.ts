/** The strike strip's figures (#297): a spread's short and long strikes, SPX's derived price, and
 *  how far the one is from the other. Pure — no React, no DOM — so the strip, the desk's column and
 *  its measuring read one text.
 *
 *  Every figure is the service's (ADR 0005): the short strikes, their Δ and their distances in
 *  points and σ are `short_strikes` (`strikeDistances` in the domain), and SPX is the row's own
 *  `spx`, derived from the same batch (ADR 0024). Where it has none, the row's `spx_reason` says
 *  why, and nothing here fills the gap — not the References' SPX, which nothing derives
 *  from (ADR 0018). The one piece of arithmetic is where a strike sits on the drawn scale.
 */
import { delta, spx } from "./shared/numbers";
import type { Entry, Holding } from "./shared/api";
import { DASH } from "./shared/format";

export type ShortStrike = Holding["short_strikes"][number];

export interface LongStrike {
  option_type: string;
  strike: number;
}

export interface Strip {
  shorts: ShortStrike[];
  longs: LongStrike[];
  spx: number | null;
  /** why `spx` is null, as the service said it — or, beside a price, why it is not current (#416) */
  reason: string | null;
}

/** "SPX 6900.50", or with its reason beside it where the price is not current — outside the
 *  regular session it is the last close's level, and the distances below it are measured against
 *  that (#416) — or a dash and why where there is none. */
export function spxStripWords(strip: Strip): string {
  if (strip.spx === null) return `SPX ${DASH} ${strip.reason ?? "no price"}`;
  return `SPX ${spx(strip.spx)}${strip.reason ? ` (${strip.reason})` : ""}`;
}

/** A holding's strip; null for one with no short leg — a lone long held as a hedge — which has no
 *  short strike for SPX to near, as `stripOfEntry` draws none for a single contract. */
export function stripOfHolding(h: Holding): Strip | null {
  if (!h.legs.some((l) => l.side === "short")) return null;
  return {
    // `?? []`: a payload from before the field was served draws no short strikes rather than failing
    shorts: h.short_strikes ?? [],
    longs: h.legs.filter((l) => l.side === "long").map((l) => ({ option_type: l.option_type, strike: l.strike })),
    spx: h.spx ?? null, reason: h.spx_reason ?? null,
  };
}

/** A watched spread's strip; null for a single contract, which is no spread. Its legs are signed,
 *  minus short (the canonical convention), so plus is long. */
export function stripOfEntry(e: Entry): Strip | null {
  if (!e.legs || e.legs.length === 0) return null;
  return {
    shorts: e.short_strikes ?? [],
    longs: e.legs.filter((l) => l.sign > 0).map((l) => ({ option_type: l.option_type, strike: l.strike })),
    spx: e.spx ?? null, reason: e.spx_reason ?? null,
  };
}

/** Whether a strip draws at all: it has a strike to place. One with none — a spread whose legs the
 *  service did not describe — draws nothing (`StrikeStrip`), and so says nothing of SPX either. */
export const stripDraws = (s: Strip | null): s is Strip => s !== null && (s.shorts.length > 0 || s.longs.length > 0);

/** Why SPX is not current, once for a whole book (2026-11-17): each distinct reason a drawn strip
 *  carries — a holding with a short leg, a rule on a spread — in the order first met. One, outside
 *  the session, where every strip is measured against the same last close; none in session. */
export function bookSpxReasons(holdings: readonly Holding[] | null, quotes: readonly Entry[]): string[] {
  const strips = [
    ...(holdings ?? []).map(stripOfHolding),
    ...quotes.map(stripOfEntry),
  ];
  return [...new Set(strips.flatMap((s) => (stripDraws(s) && s.reason ? [s.reason] : [])))];
}

/** A condor held as two spreads, on one strip: both came from the same response, so one SPX. */
export function joinStrips(a: Strip, b: Strip): Strip {
  return { shorts: [...a.shorts, ...b.shorts], longs: [...a.longs, ...b.longs], spx: a.spx, reason: a.reason };
}

/** The short strike SPX is nearest to — or furthest past — by the served points; null with none. */
export function nearest(strip: Strip): ShortStrike | null {
  let best: ShortStrike | null = null;
  for (const k of strip.shorts) {
    if (k.points === null) continue;
    if (best === null || k.points < best.points!) best = k;
  }
  return best;
}

const pts = (n: number) => Math.abs(n).toFixed(2);

/** "500.50 pts · 1.25σ away", "249.50 pts · 0.62σ past it", or a dash where there is no distance. */
export function distanceWords(k: ShortStrike): string {
  if (k.points === null) return DASH;
  const sigma = k.sigma === null ? "" : ` · ${pts(k.sigma)}σ`;
  const where = k.points > 0 ? "away" : k.points < 0 ? "past it" : "at the strike";
  return `${pts(k.points)} pts${sigma} ${where}`;
}

/** A short strike's distance as the strip draws it on its scale, under the gap from SPX's dot to the
 *  strike (2026-11-17): the points over the σ, signed where SPX is past it, as a row's cell is.
 *  Null with no distance to draw. */
export function gapWords(k: ShortStrike): { points: string; sigma: string | null } | null {
  if (k.points === null) return null;
  const signed = (n: number) => `${n < 0 ? "−" : ""}${pts(n)}`;
  return { points: `${signed(k.points)} pts`, sigma: k.sigma === null ? null : `${signed(k.sigma)}σ` };
}

/** What a row says beside its strip: the nearest short strike's distance, or a dash. */
export function cellWords(strip: Strip): string {
  const k = nearest(strip);
  if (k === null || k.points === null) return DASH;
  const signed = (n: number) => `${n < 0 ? "−" : ""}${pts(n)}`;
  return `${signed(k.points)} pts${k.sigma === null ? "" : ` · ${signed(k.sigma)}σ`}`;
}

/** "488 · 1.64σ", "−250 · −0.62σ": `cellWords`'s distance shorter, for the saved table (#400) —
 *  whole points, σ to two places, and a strike SPX is past with its sign as the service served it;
 *  a dash where there is no distance. */
export function compactWords(k: ShortStrike): string {
  if (k.points === null) return DASH;
  // the sign of what is WRITTEN: a distance that rounds to nothing is "0", never "−0"
  const signed = (n: number, text: string) => `${n < 0 && Number(text) !== 0 ? "−" : ""}${text}`;
  const points = signed(k.points, String(Math.round(Math.abs(k.points))));
  return `${points}${k.sigma === null ? "" : ` · ${signed(k.sigma, pts(k.sigma))}σ`}`;
}

/** "P6400": which short strike, as the legs column writes it. */
export const strikeName = (k: { option_type: string; strike: number }) => `${k.option_type[0]}${k.strike}`;

/** Δ to three places with a true minus, as the strip writes it on its strike. */
export const deltaWords = (d: number | null) => `Δ ${delta(d)}`;

/** Where a price sits across the drawn scale, as a percentage of its width: every strike and SPX
 *  inside it, padded so the outermost labels have room. */
export function scaleOf(strip: Strip): (price: number) => number {
  const xs = [...strip.shorts.map((k) => k.strike), ...strip.longs.map((k) => k.strike)];
  if (strip.spx !== null) xs.push(strip.spx);
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const pad = Math.max((hi - lo) * 0.08, 5);
  const [from, to] = [lo - pad, hi + pad];
  return (price) => 6 + (88 * (price - from)) / (to - from);
}

/** A stretch across the drawn strip, in pixels. */
export interface Span {
  left: number;
  right: number;
}

/** The room a label that slides leaves beside what it clears, and between two distances: small enough
 *  for a condor on a 320px screen, whose two distances leave under 13px between them and its two long
 *  strikes' labels. */
const CLEAR_PX = 3;
const APART_PX = 6;

/** Whether a label with its middle at `at` is inside `box` and at least `room` from every block. Half a
 *  pixel past either is not. */
const clears = (at: number, width: number, room: number, blocks: readonly Span[], box: Span): boolean =>
  at - width / 2 >= box.left - 0.5 && at + width / 2 <= box.right + 0.5
  && blocks.every((b) => at + width / 2 <= b.left - room || at - width / 2 >= b.right + room);

/** Whether a label fits where it stands, touching nothing. */
export const stands = ({ middle, width }: { middle: number; width: number }, blocks: readonly Span[], box: Span): boolean =>
  clears(middle, width, -0.5, blocks, box);

/** How far each label of one row slides from its own middle so that all of them can be read
 *  (2026-12-24): 0 where it fits as it stands, null for one the row has no room for.
 *
 *  `labels` come in the order they are to be read, which they keep; `blocks` are what they must
 *  clear, and `box` what they must stay inside. The most labels are placed, then the fewest left
 *  nearer a block than they should be, then the fewest moved, then the least distance. The best row always has each label unmoved, against a block or an edge,
 *  or against a neighbour that is, so those places are all that is tried. */
export function slideRow(labels: readonly { middle: number; width: number }[], blocks: readonly Span[], box: Span): (number | null)[] {
  // the middles two labels need between them, with every label between them placed too
  const between = (i: number, j: number): number => {
    let need = 0;
    for (let k = Math.min(i, j); k < Math.max(i, j); k++) need += (labels[k]!.width + labels[k + 1]!.width) / 2 + APART_PX;
    return i < j ? -need : need;
  };
  const stops = labels.map(({ middle, width }) => [
    middle, box.left + width / 2, box.right - width / 2,
    ...blocks.flatMap((b) => [b.left - CLEAR_PX - width / 2, b.right + CLEAR_PX + width / 2]),
  ]);
  const roomy = (i: number, at: number) => clears(at, labels[i]!.width, CLEAR_PX - 0.01, blocks, box);
  // nearer than that only where it stands already, and only where no place in the row has the room:
  // "−249.50 pts" touched "7100" on a strip 238px wide (2026-12-24)
  const fits = (i: number, at: number) => roomy(i, at) || (at === labels[i]!.middle && stands(labels[i]!, blocks, box));
  // the best row so far for each place its last label may end
  let rows: { end: number; cost: number; at: (number | null)[] }[] = [{ end: -Infinity, cost: 0, at: [] }];
  labels.forEach(({ middle, width }, i) => {
    const places = [...new Set(stops.flatMap((all, j) => all.map((at) => at + between(i, j))))].filter((at) => fits(i, at));
    const best = new Map<number, (typeof rows)[number]>();
    const keep = (row: (typeof rows)[number]) => {
      if (row.cost < (best.get(row.end)?.cost ?? Infinity)) best.set(row.end, row);
    };
    for (const row of rows) {
      keep({ end: row.end, cost: row.cost + 1e9, at: [...row.at, null] });
      for (const at of places) {
        if (at - width / 2 < row.end + APART_PX - 0.01) continue;
        const by = at - middle;
        const cost = by !== 0 ? 1e5 + Math.abs(by) : roomy(i, at) ? 0 : 1e7;
        keep({ end: at + width / 2, cost: row.cost + cost, at: [...row.at, by] });
      }
    }
    rows = [...best.values()];
  });
  return rows.reduce((a, b) => (b.cost < a.cost ? b : a)).at;
}
