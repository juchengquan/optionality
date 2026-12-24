/** One rule of what is being added, a line of its own: its switch, what kind of rule it is, what it
 *  watches, then ≥ or ≤ and the figure. The spread form's two and the contract form's are both this (the
 *  owner, 2026-12-24). A rule added with "+ rule" has no switch: it is taken out instead, and what it
 *  watches is chosen in the line. */
import { type ReactNode } from "react";
import { X } from "lucide-react";

import { DirectionButton, type Direction } from "./DirectionButton";
import { InfoNote } from "./shared/InfoLabel";

export function MonitorLine({ on, onToggle, onRemove, label, held, kind, words, direction, hint, state, value, onValue, inputLabel, tied }: {
  on: boolean;
  /** absent, the line has no switch */
  onToggle?: () => void;
  /** absent, it cannot be taken out: `byKeyboard`, where the focus was on the button that goes with it */
  onRemove?: (byKeyboard: boolean) => void;
  label: string;
  /** whose rule it is, which is the colour it is named in: the one the book gives it when it fires,
   *  ringing on something held and an entry signal on something watched (needs.ts) */
  held: boolean;
  /** what the rule is, in a word */
  kind: string;
  /** what it watches, or the boxes that choose it */
  words: ReactNode;
  /** the ≥ / ≤ button beside the threshold, or null where the direction is fixed and in `words` */
  direction: { value: Direction; onChange: (d: Direction) => void; label: string } | null;
  /** what the rule means, behind its icon; null where it has nothing to say this way round but has the
   *  other, so its place is kept and ≥ / ≤ moves nothing */
  hint?: string | null;
  /** something that will not work now, in sight */
  state?: string | null;
  value: string; onValue: (v: string) => void; inputLabel: string;
  /** what ties the figure's box to what is said about this rule */
  tied?: { "aria-invalid"?: boolean; "aria-describedby"?: string };
}) {
  return (
    <div className="nx-add-monitor" data-on={on ? "" : undefined} data-kind={held ? "alarm" : "entry"}>
      {/* a switch, drawn: the track is the picture and the words stay for a reader, where "on" alone
          said nothing of what was on (review of #415) */}
      {onToggle ? (
        <button type="button" role="switch" aria-checked={on} aria-label={label} className="nx-add-switch" onClick={onToggle}>
          <span className="nx-add-track" aria-hidden="true" />
          <span className="sr-only">{on ? "on" : "off"}</span>
        </button>
      ) : null}
      <small className="nx-add-kind">{kind}</small>
      {hint ? <InfoNote about={label}>{hint}</InfoNote> : null}
      {hint === null ? <span className="nx-add-nonote" aria-hidden="true" /> : null}
      {typeof words === "string" ? <span>{words}</span> : words}
      {/* together, at the line's end: where a line has no room for them they go under it as one */}
      <span className="nx-add-figure">
        {direction ? <DirectionButton of={direction.label} value={direction.value} disabled={!on}
                                      onChange={direction.onChange} /> : null}
        <input aria-label={inputLabel} inputMode="decimal" value={value} disabled={!on} {...tied}
               onChange={(e) => onValue(e.target.value)} />
        {onRemove ? (
          <button type="button" className="nx-add-toggle nx-add-unleg" aria-label={`remove ${label}`}
                  onClick={(e) => onRemove(e.currentTarget === document.activeElement)}>
            <X aria-hidden="true" />
          </button>
        ) : null}
      </span>
      {state ? <small className="nx-meta">{state}</small> : null}
    </div>
  );
}
