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
 *  measured under the iPhone profile at a 24px text size.
 */
import { useLayoutEffect, useRef, useState } from "react";

import type { Holding } from "./shared/api";
import { deltaWords, distanceWords, gapWords, scaleOf, spxStripWords, stripDraws, stripOfHolding, type Strip } from "./strip";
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

/** Whether two boxes share any area, to half a pixel. */
const touch = (a: DOMRect, b: DOMRect) =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

/** What the strip measures about itself (2026-12-23): which short strikes' distances would not
 *  fit (`unfit`, 2026-11-17), and whether the SPX label over its dot does (`spxFits`).
 *
 *  The short strikes whose distance, drawn on the scale, would not fit (2026-11-17): its label wider
 *  than the gap it measures, past the strip's edge, over a strike's label or another distance's —
 *  or its measure through a strike's label. Measured, not guessed — what fits turns on the strip's
 *  width and the reader's text size — and again whenever the strip's width changes. A distance that
 *  does not fit is said in the line under the scale instead, as it was before it moved onto the
 *  scale. Measured with every distance laid out (an unfit one is hidden, not removed), so a strip
 *  that widens gets its distances back. The SPX label, wholly above the axis where the distances'
 *  labels are wholly below it, never meets a distance.
 *
 *  SPX's label over its dot (2026-12-23): it fits while it stays inside the strip and touches no
 *  strike's label (a hidden one still lays out, so it can be measured again when the strip widens).
 *  Where it does not, it is hidden and the caption says SPX again. */
function useFit(fig: React.RefObject<HTMLElement | null>, key: string):
  { unfit: ReadonlySet<string>; spxFits: boolean } {
  const [fit, setFit] = useState<{ unfit: ReadonlySet<string>; spxFits: boolean }>(
    { unfit: new Set(), spxFits: true });
  useLayoutEffect(() => {
    const el = fig.current;
    if (!el) return;
    const check = () => {
      const box = el.getBoundingClientRect();
      const labels = [...el.querySelectorAll<HTMLElement>(".nxs-l")].map((l) => l.getBoundingClientRect());
      // a label with no layout (a test's DOM, width 0) fits, so both are drawn and the caption is
      // the reader's alone
      const struck = labels.filter((l) => l.width > 0);
      const spxLabel = el.querySelector<HTMLElement>(".nxs-spx-l")?.getBoundingClientRect() ?? null;
      const spxMeasured = spxLabel !== null && spxLabel.width > 0;
      const spxFits = !spxMeasured
        || (spxLabel.left >= box.left - 0.5 && spxLabel.right <= box.right + 0.5
            && !struck.some((l) => touch(l, spxLabel)));
      const gaps = [...el.querySelectorAll<HTMLElement>(".nxs-gap")];
      const rects = gaps.map((g) => g.querySelector<HTMLElement>(".nxs-gap-l")!.getBoundingClientRect());
      const out = new Set<string>();
      gaps.forEach((g, i) => {
        const r = rects[i]!;
        if (r.width === 0) return; // no layout to measure (a test's DOM): drawn
        const line = g.getBoundingClientRect();
        const lineBox = new DOMRect(line.left, line.top - 2, line.width, 4);
        // a label wider than its gap would hang past the measure it names
        if (r.width > line.width + 0.5 || r.left < box.left - 0.5 || r.right > box.right + 0.5
            || struck.some((l) => touch(l, r) || touch(l, lineBox))
            || rects.some((o, j) => j !== i && touch(o, r))) out.add(g.dataset.gap!);
      });
      setFit((prev) => (prev.spxFits === spxFits
        && prev.unfit.size === out.size && [...out].every((k) => prev.unfit.has(k)) ? prev : { unfit: out, spxFits }));
    };
    check();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    watch?.observe(el);
    return () => watch?.disconnect();
  }, [fig, key]);
  return fit;
}

function Drawn({ strip, compact, reasonSaid }: { strip: Strip; compact: boolean; reasonSaid: boolean }) {
  const fig = useRef<HTMLElement>(null);
  // each short strike's distance, drawn on the scale where SPX has a price (2026-11-17)
  const gapOf = (k: Strip["shorts"][number]) => (strip.spx === null ? null : gapWords(k));
  // SPX's label over its dot (2026-12-23), in a card and in its detail alike (the owner, 2026-12-24):
  // a detail's one strip, with no page above it, has an icon beside the label for its asterisk
  const showSpxLabel = !compact && strip.spx !== null;
  const { unfit, spxFits } = useFit(fig, `${JSON.stringify(strip)}:${showSpxLabel}`);
  const labelled = showSpxLabel && spxFits;
  // why the price drawn is not current, behind an icon (the owner, 2026-12-24): an explanation, where
  // a price that is MISSING says why in sight
  const note = !compact && !reasonSaid && strip.spx !== null && strip.reason
    ? <span className="nxs-note-at"><InfoNote about="SPX's price">{`This SPX price is not current: ${strip.reason}.`}</InfoNote></span>
    : null;
  const drawnGap = (k: Strip["shorts"][number]) => gapOf(k) !== null && !unfit.has(k.code);
  const at = scaleOf(strip);
  // each short strike's wing runs to the long strike of its own type nearest it
  const wings = strip.shorts.flatMap((k) => {
    const longs = strip.longs.filter((l) => l.option_type === k.option_type);
    if (longs.length === 0) return [];
    const long = longs.reduce((a, b) => (Math.abs(b.strike - k.strike) < Math.abs(a.strike - k.strike) ? b : a));
    const [a, b] = [at(k.strike), at(long.strike)].sort((p, q) => p - q);
    return [{ key: `${k.code}`, type: k.option_type, left: a!, width: b! - a! }];
  });
  const pct = (x: number) => `${x.toFixed(2)}%`;
  // short strikes too close for their labels to sit apart — an iron fly's two at one strike, or
  // 8000P and 8050C with SPX far off (review of #423, at 358px): no label over them, and the line
  // under the scale says each one's strike and Δ, drawn, where otherwise it says the Δ to a reader only
  const crowded = strip.shorts.map((k) => at(k.strike)).sort((p, q) => p - q)
    .some((p, i, all) => i > 0 && p - all[i - 1]! < CROWDED_PCT);
  const scale = (
    <div className="nxs-scale" aria-hidden="true">
      <span className="nxs-line" />
      {wings.map((w) => <span key={w.key} className="nxs-wing" data-type={w.type} style={{ left: pct(w.left), width: pct(w.width) }} />)}
      {strip.longs.map((l, i) => (
        <span key={`l${i}`} className="nxs-k" data-side="long" data-type={l.option_type}
              style={{ left: pct(at(l.strike)) }}>
          {compact ? null : <span className="nxs-l">{l.strike}</span>}
        </span>
      ))}
      {strip.shorts.map((k) => (
        <span key={k.code} className="nxs-k" data-side="short" data-type={k.option_type}
              style={{ left: pct(at(k.strike)) }}>
          {compact || crowded ? null : <span className="nxs-l"><b>{k.strike}</b><i>{deltaWords(k.delta)}</i></span>}
        </span>
      ))}
      {strip.spx !== null
        ? <span className="nxs-spx" data-stale={strip.reason ? "" : undefined} style={{ left: pct(at(strip.spx)) }} /> : null}
      {/* SPX's price over its dot, in the strike labels' shape (the owner, 2026-12-23): muted "SPX"
          over its figure, stale marked with an asterisk; hidden where it would touch a strike's
          label or leave the strip, and its caption says SPX again */}
      {showSpxLabel && strip.spx !== null ? (
        <span className="nxs-spx-l" data-stale={strip.reason ? "" : undefined}
              data-noted={note ? "" : undefined} data-unfit={spxFits ? undefined : ""}
              style={{ left: pct(at(strip.spx)) }}>
          <i>SPX</i><b>{spx(strip.spx)}{strip.reason ? "*" : ""}</b>
        </span>
      ) : null}
      {/* the distance from SPX to each short strike, under the axis across the gap between them:
          the points over the σ (2026-11-17), where the line under the scale said it */}
      {compact || strip.spx === null ? null : strip.shorts.map((k) => {
        const g = gapOf(k);
        if (g === null) return null;
        const [lo, hi] = [at(strip.spx!), at(k.strike)].sort((p, q) => p - q);
        return (
          <span key={k.code} className="nxs-gap" data-gap={k.code} data-unfit={unfit.has(k.code) ? "" : undefined}
                style={{ left: pct(lo!), width: pct(hi! - lo!) }}>
            <span className="nxs-gap-l">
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
        ? <span className="nxs-note" style={{ left: pct(at(strip.spx!)) }}><i aria-hidden="true">SPX</i>{note}</span> : null}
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

