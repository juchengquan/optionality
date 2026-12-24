/** What a held or watched spread, or a contract, opens with, drawn ONCE for everywhere it is drawn
 *  (the owner, 2026-12-24): its card in the phone's book, the phone's sheet and the desk's inspector.
 *  A head — its title, the held tag, its state's chip — and one main line: a figure drawn large with
 *  what qualifies it beside it, and a smaller one at the right. Held, that is the P&L, its share
 *  captured and the cost to close; not held, the value and its Δ.
 *
 *  The sizes are the surface's: the desk's are a step down, as the rest of its inspector is. */
import type { ReactNode } from "react";

import type { Entry, Holding } from "./shared/api";
import { namesItsLegs, type WrittenLeg } from "./shared/format";
import { Legs } from "./shared/Legs";
import { percent, points } from "./shared/numbers";
import { Money } from "./Book";
import { HELD, ruleCells } from "./desk/columns";
import "./cardface.css";

type Surface = "desk" | "phone";
const HERO: Record<Surface, { line: string; sub: string }> = {
  desk: { line: "nxd-hero", sub: "nxd-hero-sub" },
  phone: { line: "nxp-hero", sub: "nxp-hero-sub" },
};

/** The head. A name that only spells out its expiry and strikes draws the legs themselves as its title;
 *  one the owner chose stays the title, its legs on a line of their own under it (2026-12-23). */
export function CardHead({ name, legs, held = false, chip, heading }: {
  name: string;
  /** a spread's or a holding's legs; null for a single contract, which its name says whole */
  legs: readonly WrittenLeg[] | null;
  held?: boolean;
  chip?: ReactNode;
  /** a detail's title is a heading, which names the dialog: drawn by the surface, around these words */
  heading?: (className: string, words: ReactNode) => ReactNode;
}) {
  const legsTitle = legs !== null && namesItsLegs(name, legs);
  const className = legsTitle ? "nxp-name nxp-title-legs" : "nxp-name";
  const tag = held ? <span className="nx-held" data-held="">{HELD}</span> : null;
  const line = legs !== null && !legsTitle
    ? <span className="nxp-legs nxp-legs-line"><Legs legs={legs} /></span> : null;
  if (heading) {
    // the legs are how it is drawn; what it is called, its expiry with it, is what a reader hears
    const words = legsTitle
      ? <><span className="sr-only">{name}</span><span aria-hidden="true"><Legs legs={legs} /></span></> : name;
    return <div className="nxp-head">{heading(className, words)}{tag}{chip}{line}</div>;
  }
  return (
    <header className="nxp-head">
      {legsTitle
        ? <><span className={className}><Legs legs={legs} /></span>{tag ? <>{" "}{tag}</> : null}</>
        : <span className={className}>{name}{tag ? <>{" "}{tag}</> : null}</span>}
      {chip}
      {line}
    </header>
  );
}

/** A holding's main line: the P&L, its captured share beside it and the cost to close smaller at its
 *  right (the owner, 2026-12-23). */
export function HoldingHero({ holding, privacy, surface = "phone" }: {
  holding: Holding; privacy: boolean; surface?: Surface;
}) {
  const share = percent(holding.captured);
  return (
    <div className={HERO[surface].line}>
      <Money value={holding.pnl} privacy={privacy} />
      <span className={HERO[surface].sub} title={`captured ${share}`}>{`· ${share}`}</span>
      <HeroCost holding={holding} />
    </div>
  );
}

/** The cost to close, smaller at the hero's right: against the entry as `4.40 / 2.00`, the cost
 *  tinted gain or loss against it and the entry muted — no "close / entry" words on screen — or
 *  `4.40 to close` where no entry was recorded; a dash where the service could not price it
 *  (the owner, 2026-12-23). Said in words to a reader either way. */
function HeroCost({ holding }: { holding: Holding }) {
  const cost = points(holding.cost_to_close);
  if (holding.entry === null) {
    const words = `cost to close ${cost}`;
    return (
      <span className="nxp-hero-cost" title={words}>
        <span className="sr-only">{words}</span>
        <span aria-hidden="true">{cost}{" "}<span className="nxp-cost-words">to close</span></span>
      </span>
    );
  }
  const entry = points(holding.entry);
  const words = `cost to close ${cost}, entry ${entry}`;
  const diff = holding.cost_to_close === null ? null : holding.entry - holding.cost_to_close;
  const outcome = diff === null || diff === 0 ? undefined : diff > 0 ? "gain" : "loss";
  return (
    <span className="nxp-hero-cost" title={words}>
      <span className="sr-only">{words}</span>
      <span aria-hidden="true">
        <span data-outcome={outcome}>{cost}</span><span className="nxp-entry">{` / ${entry}`}</span>
      </span>
    </span>
  );
}

/** Whether a rule's value is a held spread's cost to close, as its desk row reads it (`heldSpread`). */
const heldSpreadValue = (e: Entry, overlap: string | null) => Boolean(e.legs) && e.held && !overlap;

/** A watched row's main line, where a held one has its P&L: its value and Δ as its desk row writes them
 *  (part K). Out of the session the value is the last in-session price and when (#400): the price is
 *  drawn large, and when beside it. */
export function RuleHero({ entry, overlap = null, surface = "phone" }: {
  entry: Entry; overlap?: string | null; surface?: Surface;
}) {
  const cells = ruleCells(entry, overlap);
  const at = cells.value.indexOf(" (");
  const [figure, when] = at < 0 ? [cells.value, ""] : [cells.value.slice(0, at), cells.value.slice(at)];
  return (
    <dl className={`${HERO[surface].line} nxp-watch-figs`}>
      <div data-value="">
        <dt>{heldSpreadValue(entry, overlap) ? "cost to close" : "value"}</dt>
        <dd><span className="nxp-figure">{figure}</span>{when ? <span className="nxp-figure-when">{when}</span> : null}</dd>
      </div>
      <div data-delta=""><dt>Δ</dt><dd>{cells.delta}</dd></div>
    </dl>
  );
}
