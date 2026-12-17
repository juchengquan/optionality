import { useState } from "react";

import type { Reference } from "./api";
import { DASH } from "./format";
import { changeText, drawnReadings, FIGURE, freshness, referenceName, referenceWords } from "./readings";

/** The market, read beside the strikes — and nothing more (ADR 0018): one pill per Reference's name,
 *  its readings by source, `SPX 6974.08 −0.15% yahoo · 6974.08 ibkr` (the owner, 2026-12-17, where a
 *  strip said each reading in full on a line of its own).
 *
 *  A reading whose figure is not live carries a short muted mark in brackets after its source, in
 *  the vendor's own words — `(last known)`, `(delayed)`, `(15m late)`, several in one bracket
 *  (`freshness`) — and a live one none: "last", a last trade, is not drawn (the owner, 2026-12-17).
 *  `·` is drawn only between readings, and only on the desk: on the phone each reading of a pill is
 *  a line of its own, under the first (next.css). Each reading's whole words — those marks, "last",
 *  when it was read outside the session, a dash's reason — are the pill's hover, its name to a
 *  reader, and the list a tap opens (`referenceWords`, as the saved picture says them). The first
 *  reading carries the day's move, muted like the rest; the others' are in their words.
 *
 *  It is furniture by design, and never urgency-coloured: a Reference cannot need you — nothing
 *  alarms on it and nothing is derived from it — so it never enters `needs()`.
 *
 *  @param timeOf given outside New York's session, where the page reads the References once rather
 *  than polling them (#371): the words for when the service read each reading. A reading with NO
 *  time is then not drawn at all, rather than drawn as if current (ADR 0018; `drawnReadings`).
 *  @param spxNotes why SPX is not current where the book says so (`bookSpxReasons`): an asterisk on
 *  the SPX pill's name, `SPX*` — the note is about SPX, whichever source read it — its words the
 *  pill's own — or, with
 *  no SPX pill to carry it, a line of its own, so it is never lost. */
export function ReferencePills({ references, timeOf, spxNotes = [] }: {
  references: Reference[];
  timeOf?: (served: string | null | undefined) => string | null;
  spxNotes?: readonly string[];
}) {
  const [open, setOpen] = useState<string | null>(null);
  const drawn = drawnReadings(references, timeOf);
  const notes = spxNotes.map((r) => `* SPX: ${r}`);
  const groups = new Map<string, typeof drawn>();
  for (const d of drawn) {
    const name = referenceName(d.reference);
    groups.set(name, [...(groups.get(name) ?? []), d]);
  }
  const noted = groups.has("SPX") ? "SPX" : null;
  // nothing kept and nothing to say: a backdrop nobody asked for is a line always the same, empty
  if (groups.size === 0 && notes.length === 0) return null;
  return (
    <div className="nx-pills">
      {[...groups].map(([name, readings]) => {
        const marks = name === noted ? notes : [];
        const words = [...readings.map(({ reference, at }) => referenceWords(reference, at)), ...marks];
        const shown = open === name;
        return (
          <span key={name} className="nx-pill-place">
            <button type="button" className="nx-pill" aria-expanded={shown} title={words.join("\n")}
                    onClick={() => setOpen(shown ? null : name)}>
              <span className="nx-pill-short" aria-hidden="true">
                <span className="nx-pill-name">{name}{marks.length > 0 ? <span data-spx-mark="">*</span> : null}</span>
                {/* the readings together: one flow with the name on the desk, a column beside it on
                    the phone (next.css) */}
                <span className="nx-pill-readings">
                {readings.map(({ reference }, i) => {
                  const change = i === 0 ? changeText(reference.change) : null;
                  const said = freshness(reference);
                  return (
                    <span key={reference.id} className="nx-pill-reading">
                      {i > 0 ? <span className="nx-pill-sep">·</span> : null}
                      <span className="nx-pill-fig">{reference.figure === null ? DASH : FIGURE.format(reference.figure)}</span>
                      {change ? <span className="nx-pill-change">{change}</span> : null}
                      <span className="nx-pill-source">{reference.source}</span>
                      {said.length > 0 ? <span className="nx-pill-mark">{`(${said.join(", ")})`}</span> : null}
                    </span>
                  );
                })}
                </span>
              </span>
              <span className="sr-only">{words.join("; ")}</span>
            </button>
            {shown ? <ul className="nx-pill-words">{words.map((w) => <li key={w}>{w}</li>)}</ul> : null}
          </span>
        );
      })}
      {noted === null ? notes.map((n) => <p key={n} className="nx-meta nx-spx-note" data-spx-note="">{n}</p>) : null}
    </div>
  );
}
