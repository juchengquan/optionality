/** The strike strip (#297, ADR 0023): a spread's short and long strikes on one scale, SPX's
 *  derived price as a dot, each short strike's Δ on it, and how far SPX is from each short strike
 *  in points and σ. Drawn in both arrangements — the desk's rows and inspector, the phone's cards
 *  and sheet — from `strip.ts`, whose figures are all the service's.
 *
 *  Two sizes. Whole, the scale carries its labels and a caption says every figure in words, so
 *  the drawing itself is decoration to a screen reader. Compact, for a table row, it is the bare
 *  scale: the row says the distance beside it.
 *
 *  Plain HTML positioned in percentages rather than an SVG: the scale takes whatever width its box
 *  has, so the phone's 390px and the desk's inspector draw the same strip with nothing measured,
 *  and the scale's padding (`scaleOf`) keeps a label centred on the outermost mark inside the box —
 *  measured under the iPhone profile at a 24px text size — but a short strike's on a 320px screen,
 *  which the stylesheet moves in from the edge by what it was past it (#560).
 */
import { useLayoutEffect, useRef, useState } from "react";

import type { Holding } from "./shared/api";
import { deltaWords, distanceWords, gapWords, scaleOf, slideRow, spxStripWords, stands, stripDraws, stripOfHolding, type Strip } from "./strip";
import { InfoNote } from "./shared/InfoLabel";
import { Leg } from "./shared/Legs";
import { spx } from "./shared/numbers";
import "./StrikeStrip.css";

/** @param reasonSaid the page says why SPX is not current, once — under the book's heading until
 *  2026-12-17, the SPX pill's asterisk since (`ReferencePills`' `spxNotes`): the strip marks its price with an asterisk instead of saying it again — the
 *  same sentence was on every card of the phone's book (2026-11-17). A detail's one strip says it,
 *  behind an icon beside the word SPX (2026-12-24). */
/** How near two short strikes may sit, in percent of the scale, before their labels would touch: a
 *  label is a strike over a Δ, about 7ch of 0.72rem, centred on its mark; at 358px and at a 24px
 *  text size two of them need about a quarter of the scale between their marks. */
const CROWDED_PCT = 25;

export function StrikeStrip({ strip, compact = false, reasonSaid = false }: { strip: Strip; compact?: boolean; reasonSaid?: boolean }) {
  // nothing to place: a spread whose legs the service did not describe
  if (!stripDraws(strip)) return null;
  return <Drawn strip={strip} compact={compact} reasonSaid={reasonSaid} />;
}

/** What the strip measures about itself: how far each label slides from its own middle, in pixels —
 *  a distance's by its short strike's code, SPX's price's (`spx`) — or null for one with no room. */
interface Fit { gaps: Readonly<Record<string, number | null>>; spx: number | null }

/** Where the distances and SPX's price are written. Measured, not guessed — what fits turns on the
 *  strip's width and the reader's text size — and again whenever the strip's width changes, always
 *  from where a label stands unmoved: the middle of its own bar, or SPX's dot. So nothing drifts,
 *  and one hidden for want of room, which still lays out, comes back when the strip widens.
 *
 *  The distances share one row under the axis, with the long strikes' labels (the owner,
 *  2026-12-24): one that fits under the middle of its bar stays there, and one that does not slides
 *  along the row, in the strikes' order, by the least that clears those labels, the other distance
 *  and the strip's edges — beside its bar altogether, where the bar is very short. Until then any
 *  that did not fit under its own bar was said in a line under the scale, so a strip's height turned
 *  on where SPX was. That line is left for a strip with truly no room (a condor at a 24px text size
 *  on a phone), and for a `crowded` pair, whose two distances slide nowhere: each fits as it stands
 *  or not at all.
 *
 *  SPX's price (2026-12-23) is over its dot, in the row above the axis with the short strikes'
 *  labels, and slides clear of them in the same way; a line under the scale was its other place too.
 *  The two rows, one wholly above the axis and one wholly below it, never meet. */
function useFit(fig: React.RefObject<HTMLElement | null>, key: string, crowded: boolean): Fit {
  const [fit, setFit] = useState<Fit>({ gaps: {}, spx: 0 });
  useLayoutEffect(() => {
    const el = fig.current;
    if (!el) return;
    const middle = (r: DOMRect) => r.left + r.width / 2;
    const check = () => {
      const box = el.getBoundingClientRect();
      const rects = (of: string) => [...el.querySelectorAll<HTMLElement>(of)].map((l) => l.getBoundingClientRect());
      // a label with no layout (a test's DOM, width 0) fits, so every one is drawn and the caption is
      // the reader's alone
      const over = rects(".nxs-k[data-side=short] .nxs-l").filter((l) => l.width > 0);
      const under = rects(".nxs-k[data-side=long] .nxs-l").filter((l) => l.width > 0);
      const gaps: Record<string, number | null> = {};
      const row = [...el.querySelectorAll<HTMLElement>(".nxs-gap")].map((g) => {
        const bar = g.getBoundingClientRect();
        return { code: g.dataset.gap!, bar: bar.width, middle: middle(bar), strike: Number(g.dataset.strike),
          width: g.querySelector(".nxs-gap-l")!.getBoundingClientRect().width };
      }).sort((a, b) => a.strike - b.strike);
      if (crowded) {
        const at = row.map((l) => new DOMRect(l.middle - l.width / 2, 0, l.width, 1));
        row.forEach((l, i) => {
          const apart = at.every((o, j) => j === i || o.left >= at[i]!.right - 0.5 || at[i]!.left >= o.right - 0.5);
          gaps[l.code] = l.width === 0 || (apart && l.width <= l.bar + 0.5 && stands(l, under, box)) ? 0 : null;
        });
      } else if (row.every((l) => l.width > 0)) {
        slideRow(row, under, box).forEach((by, i) => { gaps[row[i]!.code] = by; });
      }
      const label = rects(".nxs-spx-l")[0];
      let spx: number | null = 0;
      if (label && label.width > 0) {
        spx = slideRow([{ middle: middle(rects(".nxs-spx")[0]!), width: label.width }], over, box)[0]!;
        if (crowded && spx !== 0) spx = null;
      }
      const next: Fit = { gaps, spx };
      setFit((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    check();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    watch?.observe(el);
    return () => watch?.disconnect();
  }, [fig, key, crowded]);
  return fit;
}

/** A label centred on its place, moved along by what `useFit` found. */
const slid = (by: number | null | undefined) => (by ? { transform: `translateX(calc(-50% + ${by.toFixed(2)}px))` } : {});

function Drawn({ strip, compact, reasonSaid }: { strip: Strip; compact: boolean; reasonSaid: boolean }) {
  const fig = useRef<HTMLElement>(null);
  // each short strike's distance, drawn on the scale where SPX has a price (2026-11-17)
  const gapOf = (k: Strip["shorts"][number]) => (strip.spx === null ? null : gapWords(k));
  // SPX's label over its dot (2026-12-23), in a card and in its detail alike (the owner, 2026-12-24):
  // a detail's one strip, with no page above it, has an icon beside the label for its asterisk
  const showSpxLabel = !compact && strip.spx !== null;
  const at = scaleOf(strip);
  // short strikes too close for their labels to sit apart — an iron fly's two at one strike, or
  // 8000P and 8050C with SPX far off (review of #423, at 358px): no label over them, and the line
  // under the scale says each one's strike and Δ, drawn, where otherwise it says the Δ to a reader only
  const crowded = strip.shorts.map((k) => at(k.strike)).sort((p, q) => p - q)
    .some((p, i, all) => i > 0 && p - all[i - 1]! < CROWDED_PCT);
  const fit = useFit(fig, `${JSON.stringify(strip)}:${showSpxLabel}`, crowded);
  const spxFits = fit.spx !== null;
  const labelled = showSpxLabel && spxFits;
  // why the price drawn is not current, behind an icon (the owner, 2026-12-24): an explanation, where
  // a price that is MISSING says why in sight
  const note = !compact && !reasonSaid && strip.spx !== null && strip.reason
    ? <span className="nxs-note-at"><InfoNote about="SPX's price">{`This SPX price is not current: ${strip.reason}.`}</InfoNote></span>
    : null;
  const drawnGap = (k: Strip["shorts"][number]) => gapOf(k) !== null && fit.gaps[k.code] !== null;
  // each short strike's wing runs to the long strike of its own type nearest it
  const wings = strip.shorts.flatMap((k) => {
    const longs = strip.longs.filter((l) => l.option_type === k.option_type);
    if (longs.length === 0) return [];
    const long = longs.reduce((a, b) => (Math.abs(b.strike - k.strike) < Math.abs(a.strike - k.strike) ? b : a));
    const [a, b] = [at(k.strike), at(long.strike)].sort((p, q) => p - q);
    return [{ key: `${k.code}`, type: k.option_type, left: a!, width: b! - a! }];
  });
  const pct = (x: number) => `${x.toFixed(2)}%`;
  // a strike's place, and the same as a bare number for the stylesheet to keep its label inside by
  const placed = (x: number) => ({ left: pct(x), "--at": x.toFixed(2) }) as React.CSSProperties;
  const scale = (
    <div className="nxs-scale" aria-hidden="true">
      <span className="nxs-line" />
      {wings.map((w) => <span key={w.key} className="nxs-wing" data-type={w.type} style={{ left: pct(w.left), width: pct(w.width) }} />)}
      {strip.longs.map((l, i) => (
        <span key={`l${i}`} className="nxs-k" data-side="long" data-type={l.option_type}
              style={placed(at(l.strike))}>
          {compact ? null : <span className="nxs-l">{l.strike}</span>}
        </span>
      ))}
      {strip.shorts.map((k) => (
        <span key={k.code} className="nxs-k" data-side="short" data-type={k.option_type}
              style={placed(at(k.strike))}>
          {compact || crowded ? null : <span className="nxs-l"><b>{k.strike}</b><i>{deltaWords(k.delta)}</i></span>}
        </span>
      ))}
      {strip.spx !== null
        ? <span className="nxs-spx" data-stale={strip.reason ? "" : undefined} style={{ left: pct(at(strip.spx)) }} /> : null}
      {/* SPX's price over its dot, in the strike labels' shape (the owner, 2026-12-23): muted "SPX"
          over its figure, stale marked with an asterisk; slid along where it would touch a
          strike's label or leave the strip, and hidden with no room to, when its caption says SPX again */}
      {showSpxLabel && strip.spx !== null ? (
        <span className="nxs-spx-l" data-stale={strip.reason ? "" : undefined}
              data-noted={note ? "" : undefined} data-unfit={spxFits ? undefined : ""}
              style={{ left: pct(at(strip.spx)), ...slid(fit.spx) }}>
          <i>SPX</i><b>{spx(strip.spx)}{strip.reason ? "*" : ""}</b>
        </span>
      ) : null}
      {/* the distance from SPX to each short strike, under the axis: a bar across the gap
          between them, and the points over the σ (2026-11-17) in one row below, under the bar's middle
          or as near it as there is room */}
      {compact || strip.spx === null ? null : strip.shorts.map((k) => {
        const g = gapOf(k);
        if (g === null) return null;
        const [lo, hi] = [at(strip.spx!), at(k.strike)].sort((p, q) => p - q);
        return (
          <span key={k.code} className="nxs-gap" data-gap={k.code} data-strike={k.strike}
                data-unfit={drawnGap(k) ? undefined : ""}
                style={{ left: pct(lo!), width: pct(hi! - lo!) }}>
            <span className="nxs-gap-l" style={slid(fit.gaps[k.code])}>
              <span>{g.points}</span>{g.sigma === null ? null : <i>{g.sigma}</i>}
            </span>
          </span>
        );
      })}
    </div>
  );
  if (compact) return <span className="nxs" data-compact="">{scale}</span>;
  return (
    <figure ref={fig} className="nxs" aria-label="strike strip"
            data-gaps={strip.shorts.some(drawnGap) ? "" : undefined}>
      {scale}
      {/* over the label's own "SPX", in the room it leaves: the scale is hidden from a reader, and a
          button may not be. The word is laid out again, unseen, so the icon lands beside it */}
      {labelled && note
        ? <span className="nxs-note" style={{ left: pct(at(strip.spx!)), ...slid(fit.spx) }}><i aria-hidden="true">SPX</i>{note}</span> : null}
      <figcaption className="nxs-words">
        <span className={`nxs-spx-words${labelled ? " sr-only" : ""}`}
              data-stale={strip.spx !== null && strip.reason ? "" : undefined}>
          {reasonSaid && strip.reason
            ? <>{spxStripWords({ ...strip, reason: null }).replace(/ no price$/, "")}<span aria-hidden="true" data-spx-mark="">*</span></>
            : note && !labelled
              ? <>{`SPX ${spx(strip.spx)}`}<span className="sr-only">{` (${strip.reason})`}</span><span aria-hidden="true">*</span>{note}</>
              : spxStripWords(strip)}
        </span>
        {/* each short strike's Δ is drawn on the scale, over its strike: said here to a reader only,
            to whom the scale is decoration (2026-11-17) — and with no SPX to measure from, the line
            has nothing else to say, so all of it is the reader's. A lone short strike's label is its
            own, so the caption says only its Δ (2026-12-23); two or more name each leg, as the
            crowded pair whose labels the scale withholds do */}
        {strip.shorts.map((k) => (
          <span key={k.code} className={(strip.spx === null || drawnGap(k)) && !crowded ? "sr-only" : undefined} data-short-words="">
            {strip.shorts.length > 1
              ? <Leg leg={{ short: true, option_type: k.option_type, strike: k.strike }} form="name" /> : null}
            <span className={crowded ? undefined : "sr-only"}>{`${strip.shorts.length > 1 ? " " : ""}${deltaWords(k.delta)}${strip.spx === null ? "" : " ·"}`}</span>
            {strip.spx === null ? "" : drawnGap(k) ? <span className="sr-only">{` ${distanceWords(k)}`}</span> : ` ${distanceWords(k)}`}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** A holding's strip, or nothing for a holding with no short leg (`stripOfHolding`). */
export function HoldingStrip({ holding, reasonSaid = false }: { holding: Holding; reasonSaid?: boolean }) {
  const strip = stripOfHolding(holding);
  return strip ? <StrikeStrip strip={strip} reasonSaid={reasonSaid} /> : null;
}

