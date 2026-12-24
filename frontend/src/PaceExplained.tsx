/** A holding's pace explained (#333, ADR 0011), in the desk's inspector and the phone's holding
 *  detail, in session and out of it alike: the DTE it was opened at, the √T working of its On-pace, the
 *  DTE decay alone reaches the Target at, and what `/positions/{id}/vol` says of the gap — vol's
 *  part and the rest, or why it cannot split it and how many vol points would cover it.
 *
 *  - **Every figure and every reason is the service's.** The working is the schedule's On-pace
 *    beside the served figures it came from, written out so it can be checked by eye; the split is
 *    the route's own `vol`, `rest`, `gap`, `vega` and `cover`, never a sum here, and where one is
 *    absent the route says why (`reason`, `gap_reason`, `cover_reason`) and this says that.
 *  - **The split is dated, and said for what it is.** Its gap is the one at the last sample, the
 *    one the vol part runs to (ADR 0011, 2026-11-12), which the route says is that day's close, a
 *    reading in hours still running, before the open or after the close. The live gap is the
 *    holding's own figure beside this, in words, and is not said again here.
 *  - **Read once, when opened, and never polled**, at any hour: the split changes at most once a
 *    market day. A new valuation of the same holding asks nothing more; an answer is kept under
 *    the id it answered, so another holding's split is never shown under this one while its own is
 *    asked for (`useSamples` in History.tsx, the same guard).
 *  - **Points per contract**, like the gap itself, so privacy hides nothing here: no money and no
 *    contract count is in it.
 *  - Nothing without a schedule: no Opened, no On-pace, no gap to explain — and the route would
 *    only say so again.
 */
import { points, vega as vegaText } from "./shared/numbers";
import { useEffect, useState } from "react";

import { fetchVol, type Holding, type Vol } from "./shared/api";
import { askedFor } from "./asked";
import { writtenDate } from "./shared/times";
import { paceOutcome, paceWords } from "./pace";
import "./pace.css";
import { rawError } from "./shared/errors";
import { ErrorWords } from "./shared/ErrorWords";
import { InfoNote } from "./shared/InfoLabel";

/** What "on pace" means, behind its icon beside the figure: the DTE it was opened at, the working, and
 *  the two things the shape cannot see, named rather than implied (ADR 0011). */
export function OnPaceNote({ holding }: { holding: Holding }) {
  const s = holding.schedule;
  if (!s) return null;
  const working = s.on_pace !== null && holding.entry !== null
    ? `on pace ${points(s.on_pace)} = ${points(holding.entry)} × √(${holding.dte} ÷ ${s.dte_at_open})`
    : null;
  return (
    <InfoNote about="on pace">
      <p>{`opened at ${s.dte_at_open} DTE`}</p>
      {working ? <p className="nx-pace-working">{working}</p> : null}
      {working ? (
        <p>
          A shape, not a price: time value decays as √time. Assumes IV holds, and says nothing about
          where SPX is.
        </p>
      ) : null}
    </InfoNote>
  );
}

export function PaceExplained({ holding }: { holding: Holding }) {
  return holding.schedule ? (
    <section className="nx-pace" aria-label="the pace explained">
      <Split id={holding.id} ask={askedFor(holding)} />
    </section>
  ) : null;
}

interface VolState {
  id: string;
  vol?: Vol;
  error?: string;
}

/** The split for `id`, asked for once per id. What is kept is the last ANSWER, under the id it
 *  answered, and shown only while that is still the id asked about. */
function useVol(id: string, ask: string = id): VolState | null {
  const [state, setState] = useState<VolState | null>(null);
  useEffect(() => {
    let live = true;
    // kept under what it was asked FOR: new legs, a new Entry, count or Opened ask again (`askedFor`)
    fetchVol(id).then(
      (vol) => { if (live) setState({ id: ask, vol }); },
      (err: unknown) => { if (live) setState({ id: ask, error: rawError(err) }); },
    );
    return () => { live = false; };
  }, [id, ask]);
  return state?.id === ask ? state : null;
}

/** "20261103": a market date as every date is written (`times.writtenDate`), by string, so no zone
 *  can move it — the way the service writes the days in its reasons. */
const dayWords = writtenDate;

/** The sample the split is at, as the route says it is: a close only once its hours are over. */
function atWords(at: string, timing: Vol["timing"]): string {
  const day = dayWords(at);
  switch (timing) {
    case "close": return `at the ${day} close`;
    case "in-hours": return `as of ${day}, in hours`;
    case "before-open": return `as of ${day}, before the open`;
    case "after-close": return `as of ${day}, after the close`;
    default: return `as of ${day}`;
  }
}

/** "cost you" or "saved you": a vol part is POSITIVE when it hurts, the opposite of a P&L, so it
 *  is said in words and never as a sign (ADR 0011). */
const costWords = (n: number) => `${n >= 0 ? "cost" : "saved"} you ${Math.abs(n).toFixed(2)}`;

function Split({ id, ask }: { id: string; ask: string }) {
  const state = useVol(id, ask);
  if (state === null) return <p className="nx-pace-note">reading what vol did…</p>;
  // a failed read costs the split and nothing else: the rest came with the holding
  if (state.vol === undefined) {
    return <div className="nx-pace-note">{"what vol did could not be read — "}<ErrorWords raw={state.error ?? ""} again="open it again to retry" /></div>;
  }
  const v = state.vol;
  // the holding's net vega, called what the inspector's figures call it (2026-11-16)
  const vega = v.vega === null ? null : ` · position ν ${vegaText(v.vega)}`;
  // the gap's own reason, unless the vol part's already said the same thing
  const noGap = v.gap === null && v.gap_reason !== null && v.gap_reason !== v.reason ? v.gap_reason : null;
  return (
    <div className="nx-pace-split" data-split="">
      {v.at !== null && v.gap !== null ? (
        <p>
          {`${atWords(v.at, v.timing)}: `}
          <strong data-outcome={paceOutcome(v.gap)}>{paceWords(v.gap)}</strong>
        </p>
      ) : null}
      {noGap ? <p className="nx-pace-why">{`no gap to split: ${noGap}`}</p> : null}
      {v.reason === null && v.vol !== null ? (
        <>
          <div className="nx-noted">
            <span>
              {`vol ${costWords(v.vol)}`}
              {v.rest === null ? null : ` · the rest ${costWords(v.rest)}`}
            </span>
            <InfoNote about="what vol did">
              <p>{`over ${v.days} day${v.days === 1 ? "" : "s"} from ${dayWords(v.from!)}`}{vega}</p>
            </InfoNote>
          </div>
        </>
      ) : (
        <>
          <p className="nx-pace-why">{`vol cannot be split out: ${v.reason ?? "the service gave no reason"}`}</p>
          {v.cover !== null ? (
            <p className="nx-pace-note">{`${points(v.cover)} vol points would cover this gap`}{vega}</p>
          ) : v.gap !== null && v.cover_reason !== null ? (
            <p className="nx-pace-note">{v.cover_reason}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
