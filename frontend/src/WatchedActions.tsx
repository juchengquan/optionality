/** What may be done to a watched spread or contract, in one bar where a holding has its own (the owner,
 *  2026-12-24): record it as held, or delete it with every rule on it, after asking. Only what works is
 *  drawn: nothing owned means nothing to edit or close. */
import { useContext, useEffect, useId, useRef, useState } from "react";
import { NotebookPen, Trash2 } from "lucide-react";

import { recordOffered, ruleLabel, ruleOfEntry, type Rule } from "./edit";
import { homeOf, MonitorActionsContext, settleFocus, type MonitorActions } from "./MonitorEdit";
import { entryName } from "./needs";
import type { Entry } from "./shared/api";
import { rawError } from "./shared/errors";
import { ErrorWords } from "./shared/ErrorWords";
import { goingWords, keptOnLegs, rulesOnWatched } from "./watched";
import "./holding.css";

/** The bar, or null where nothing in it is offered: on something held, whose rules are the holding's. */
export function useWatchedActions(served: Entry): React.ReactNode {
  const actions = useContext(MonitorActionsContext);
  const offered = recordOffered(ruleOfEntry(served)) && (actions?.recordAsHeld || actions?.removeAll);
  return actions && offered ? <WatchedActions key={served.id} entry={served} actions={actions} /> : null;
}

function WatchedActions({ entry, actions }: { entry: Entry; actions: MonitorActions }) {
  // the rules as the question listed them: exactly those are deleted, whatever is added meanwhile
  const [going, setGoing] = useState<Rule[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const name = entryName(entry);
  const { recordAsHeld, removeAll } = actions;
  const monitors = actions.book?.monitors ?? [];

  const close = () => { if (busy) return; setGoing(null); setError(null); button.current?.focus(); };
  const remove = async (rules: Rule[]) => {
    setBusy(true);
    setError(null);
    // where the focus goes once this row has left, found while it is still here
    const home = homeOf(root.current);
    const gone = new Set<string>();
    try {
      await removeAll!(rules.map((r) => r.id), (one) => gone.add(one));
      setBusy(false);
      setGoing(null);
      setTimeout(() => settleFocus(root.current, button.current, home), 0);
    } catch (e: unknown) {
      setBusy(false);
      setGoing(rules.filter((r) => !gone.has(r.id)));
      setError(`${gone.size > 0 ? `${gone.size} of ${rules.length} rules deleted, then: ` : ""}${rawError(e)}`);
    }
  };

  return (
    <div className="nx-hold" ref={root}
         onKeyDown={(e) => { if (e.key === "Escape" && going) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <div className="nx-hold-actions nx-hold-bar" role="group" aria-label={`change ${name}`}>
        {recordAsHeld ? (
          <button type="button" aria-label={`record ${ruleLabel(ruleOfEntry(entry))} as held`} disabled={busy}
                  onClick={(e) => recordAsHeld(ruleOfEntry(entry), entry, e.currentTarget)}>
            <NotebookPen aria-hidden="true" />record as held
          </button>
        ) : null}
        {removeAll ? (
          <button ref={button} type="button" className="nx-hold-danger" disabled={busy} aria-expanded={going !== null}
                  aria-controls={going ? `${id}-ask` : undefined}
                  onClick={() => (going ? close() : setGoing(rulesOnWatched(entry, monitors)))}>
            <Trash2 aria-hidden="true" />delete…
          </button>
        ) : null}
      </div>
      {going ? (
        <DeleteWatched id={`${id}-ask`} name={name} going={going} kept={keptOnLegs(entry, monitors)} busy={busy} error={error}
                       today={(actions.now?.() ?? new Date()).toISOString().slice(0, 10)}
                       onYes={() => void remove(going)} onNo={close} />
      ) : null}
    </div>
  );
}

function DeleteWatched({ id, name, going, kept, today, busy, error, onYes, onNo }: {
  id: string; name: string; going: Rule[]; kept: string[]; today: string; busy: boolean; error: string | null;
  onYes: () => void; onNo: () => void;
}) {
  const keep = useRef<HTMLButtonElement>(null);
  // the safe answer takes the focus, so Enter on arrival deletes nothing
  useEffect(() => { keep.current?.focus(); }, []);
  return (
    <div id={id} className="nx-hold-form nx-hold-ask" role="group" aria-label={`delete ${name}?`} data-poll="hold">
      <p>
        <strong>{`Stop watching ${name} and delete ${going.length === 1 ? "its rule" : `its ${going.length} rules`} for good?`}</strong>
      </p>
      <ul className="nx-hold-going" aria-label="rules that go">
        {going.map((r) => <li key={r.id}>{goingWords(r, today)}</li>)}
      </ul>
      <p>
        Its saved daily closes are kept.
        {kept.length > 0 ? ` So ${kept.length === 1 ? "is the rule" : "are the rules"} on one contract alone: ${kept.join(", ")}.` : ""}
      </p>
      {error ? <div className="nx-hold-error" role="alert"><ErrorWords raw={error} /></div> : null}
      <div className="nx-hold-row">
        <button type="button" className="nx-hold-danger" disabled={busy} onClick={onYes}>{busy ? "deleting…" : "delete it"}</button>
        <button ref={keep} type="button" disabled={busy} onClick={onNo}>keep it</button>
      </div>
    </div>
  );
}
