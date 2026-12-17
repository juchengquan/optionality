import { BellRing, ChevronRight, Clock, OctagonAlert, OctagonX, Sparkles, Target } from "lucide-react";

import type { EntryStyle } from "./shared/prefs";
import type { Arrangement } from "./arrangement";
import { toneOf, type Need, type NeedKind } from "./needs";
import { unfolding } from "./unfold";

/** How many the desk's line names before it counts the rest: a bad day must not become a
 *  paragraph, and a count without names makes you hunt (decided for the old page's top line, #301). */
const NAMED = 3;

/** Each kind's glyph. Attention is told apart from the "down" colour by its shape as well as its
 *  hue (ADR 0023), so every item carries one, wherever it is drawn. */
const GLYPH: Record<NeedKind, typeof BellRing> = {
  fault: OctagonAlert, stop: OctagonX, alarm: BellRing, entry: Sparkles, target: Target, manage: Clock,
};

export function Glyph({ kind }: { kind: NeedKind }) {
  const Icon = GLYPH[kind];
  // its colour comes from the item it sits in (`[data-kind]` sets --chip there), so the glyph
  // carries no kind of its own
  return <Icon className="nx-glyph" aria-hidden="true" />;
}

/** The needs-you line: a label and its count, then one line of items on the desk and an outlined
 *  row per item on the phone (ADR 0023; quieter since 2026-12-17, the owner: no filled box, a thin
 *  bar in its tone's colour). Each item is its glyph, its NAME bold and its STATE in its kind's
 *  colour, both as `needs.ts` gives them, never split out of its words.
 *
 *  It APPEARS rather than reports, as the old page's top line did, and for its reason: a line that is
 *  almost always the same becomes furniture and stops being read. So with nothing to say it is not
 *  drawn at all — and that is not an all-clear, which only Settings' full list can give.
 */
export function NeedsLine({ items, arrangement, entryStyle, onReveal = reveal }: {
  items: Need[];
  arrangement: Arrangement;
  entryStyle: EntryStyle;
  /** what a tapped row does with the row it is about; the page passes one that first leaves
   *  Settings, where the book is not drawn */
  onReveal?: (ref: string) => void;
}) {
  if (items.length === 0) return null;
  const tone = toneOf(items, entryStyle === "risk");
  // the index too: two items can say the same words about two rows, and a key must not
  const key = (n: Need, i: number) => `${i}:${n.kind}:${n.text}`;
  const label = (
    // the colon a reader hears and a copy takes; the eye has the line's own spacing
    <span className="nx-needs-label">needs you <span className="nx-needs-count">{items.length}</span><span className="sr-only">: </span></span>
  );

  if (arrangement === "phone") {
    return (
      <div className="nx-needs nx-needs-rows" role="status" aria-label="needs you" data-tone={tone}>
        {label}
        <ul>
          {items.map((n, i) => (
            <li key={key(n, i)} data-kind={n.kind}>
              {n.ref ? (
                <button type="button" onClick={() => onReveal(n.ref!)}>
                  <Item need={n} /><ChevronRight className="nx-need-go" aria-hidden="true" />
                </button>
              ) : <span><Item need={n} /></span>}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const named = items.slice(0, NAMED);
  const rest = items.length - named.length;
  return (
    <div className="nx-needs nx-needs-line" role="status" aria-label="needs you" data-tone={tone}>
      {label}
      {/* a separator in the TEXT between items, so a reader and a copy hear them apart */}
      {named.map((n, i) => (
        <span key={key(n, i)} className="nx-need" data-kind={n.kind}>
          {i > 0 ? <span className="nx-needs-sep">{" · "}</span> : null}<Item need={n} />
        </span>
      ))}
      {rest > 0 ? <span className="nx-needs-more"><span className="nx-needs-sep">{" · "}</span>{`+${rest} more`}</span> : null}
    </div>
  );
}

/** An item: its glyph, its name, its state — the space between them is in the text, so a reader and
 *  a copy hear the item's words as `needs.ts` says them. */
function Item({ need }: { need: Need }) {
  return (
    <>
      <Glyph kind={need.kind} />
      {need.name ? <><span className="nx-need-name">{need.name}</span>{" "}</> : null}
      <span className="nx-need-state">{need.state}</span>
    </>
  );
}

/** Bring the row a banner is about into view, and mark it for a moment. Every rule and every
 *  holding on the page carries its `data-ref`, nested ones included. A row in an expiry group the
 *  viewer folded is brought out of it: the group opened as a press on its heading opens it, then
 *  the row brought into view and marked as any other (the owner, 2026-11-21; `unfold.ts`). */
export function reveal(ref: string): void {
  // matched on the dataset rather than through a selector, so an id needs no escaping
  const row = [...document.querySelectorAll<HTMLElement>("[data-ref]")].find((el) => el.dataset.ref === ref);
  if (!row) return;
  unfolding(row, () => mark(row));
}

function mark(row: HTMLElement): void {
  // optional: jsdom has no scrolling, and marking the row matters more than moving to it
  row.scrollIntoView?.({ block: "center", behavior: "smooth" });
  row.dataset.revealed = "";
  setTimeout(() => { delete row.dataset.revealed; }, 1500);
}
