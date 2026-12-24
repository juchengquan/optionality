/** "I hold it" or "Watch it" (#293, #331), each saying what choosing it does (#408): the
 *  owner asked whether the two could be one choice, and they cannot — they differ in what the rules
 *  mean (a stop and risk, against entry signals), in what saving does (a holding's save keeps and
 *  links the watch rules on it rather than replacing them) and in where the result lives. Both are
 *  always in view, so the difference is read before choosing rather than learnt after saving.
 *
 *  Each button's NAME stays its two or three words: the consequence is its description, so a voice
 *  user says what is printed largest, and a screen reader hears the rest after it. Since 2026-12-23
 *  that rest is drawn behind an icon beside the pair, as Settings' notes are (the owner asked for
 *  the Add page's explanations behind ⓘ), and kept for the description, unseen. */
import { Fragment, useId } from "react";

import { InfoNote } from "./shared/InfoLabel";
import "./add.css";

const HOLD_MEANS = "records a holding; its rules become a stop and risk";
const WATCH_MEANS = "rules only, as entry signals";

export function HoldOrWatch({ held, onHeld }: { held: boolean; onHeld: (held: boolean) => void }) {
  const id = useId();
  const choices = [
    { value: true, words: "I hold it", means: HOLD_MEANS },
    { value: false, words: "Watch it", means: WATCH_MEANS },
  ];
  return (
    <div className="nx-add-as-row">
      <div className="nx-seg nx-add-as" role="group" aria-label="add as">
        {choices.map((c) => (
          <Fragment key={c.words}>
            <button type="button" aria-pressed={held === c.value} aria-describedby={`${id}-${c.value}`}
                    onClick={() => onHeld(c.value)}>{c.words}</button>
            {/* its description, said to a reader and drawn nowhere: the icon shows the same words */}
            <small id={`${id}-${c.value}`} className="sr-only">{c.means}</small>
          </Fragment>
        ))}
      </div>
      <InfoNote about="I hold it or Watch it">
        <p><strong>I hold it</strong>: {HOLD_MEANS}.</p>
        <p><strong>Watch it</strong>: {WATCH_MEANS}.</p>
      </InfoNote>
    </div>
  );
}
