/** What may be done to a watched spread or contract, in one bar where a holding has its own (the owner,
 *  2026-12-24): record it as held, or delete it with every rule on it, after asking. Only what works is
 *  drawn: nothing owned means nothing to edit or close.
 *
 *  The rules are read afresh when the question opens and again when it is answered (review of #552). An
 *  open question holds the page's poll, so it can be as old as the owner leaves it, and a spread recorded
 *  as held on the phone meanwhile had its holding's rule deleted from the desk. What is deleted is what
 *  was listed: where the list has changed it is shown again, and nothing goes. And they are read before
 *  each delete after the first: a rule linked to a holding, or changed, while an earlier delete was on
 *  its way stops it there, and so does a read that is refused or takes longer than `READ_WAIT_MS`. One a
 *  holding takes after that read is the service's to refuse (#553, ADR 0033): no delete here says the
 *  rule is a holding's, and the refusal stops the rest. After a stop they are read once more, and there
 *  is nothing to say yes to until the rules left are drawn as they are then. */
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { NotebookPen, Trash2 } from "lucide-react";

import { recordOffered, ruleLabel, ruleOfEntry } from "./edit";
import { toast } from "@/components/ui/toast";
import { answered } from "./shared/answered";
import { homeOf, MonitorActionsContext, settleFocus, type MonitorActions } from "./MonitorEdit";
import { entryName } from "./needs";
import type { Entry } from "./shared/api";
import { plainError, rawError } from "./shared/errors";
import { ErrorWords } from "./shared/ErrorWords";
import { goingWords, sameRules, watchedNow, type WatchedNow } from "./watched";
import "./holding.css";

/** What is said in the question: the page's own words, then what was thrown, if anything was; and, on a
 *  line of its own, what a second look at the rules came to. */
interface Said { words: string; raw?: string; after?: string }

type Busy = "checking" | "deleting" | "reading" | null;

/** Why nothing on it can be deleted, or null where something can. */
function nothingGoes(now: WatchedNow): string | null {
  if (now.holders.length > 0) {
    const have = now.holders.length > 1 ? "have" : "has";
    return `${now.holders.join(" and ")} ${have} it now. Its rules are changed on the holding.`;
  }
  return now.going.length === 0 ? "its rules are gone already, deleted elsewhere." : null;
}

/** The bar, or null where nothing in it is offered: on something held, whose rules are the holding's. */
export function useWatchedActions(served: Entry): React.ReactNode {
  const actions = useContext(MonitorActionsContext);
  const offered = recordOffered(ruleOfEntry(served)) && (actions?.recordAsHeld || (actions?.removeAll && actions.readRules));
  return actions && offered ? <WatchedActions key={served.id} entry={served} actions={actions} /> : null;
}

function WatchedActions({ entry, actions }: { entry: Entry; actions: MonitorActions }) {
  const [asking, setAsking] = useState(false);
  // what the question lists, and so all that its yes may delete; null while there is nothing to say yes to
  const [now, setNow] = useState<WatchedNow | null>(null);
  // what its yes is doing: reading the rules once more, which may still be called off, or deleting; or
  // reading them after a delete that stopped, which may be left too
  const [busy, setBusy] = useState<Busy>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // which asking an answer is for: one closed before its rules arrived is not opened by them. And the
  // bar leaving ends it too: a row the page has learned is held is not deleted by an older answer
  const turn = useRef(0);
  useLayoutEffect(() => () => { turn.current += 1; }, []);
  const id = useId();
  const { recordAsHeld, removeAll, readRules } = actions;
  const today = (actions.now?.() ?? new Date()).toISOString().slice(0, 10);

  /** The rules as the service has them now, or null, having said why nothing can be deleted.
   *  @param lead what the reason follows: the question may be opening, or have been answered */
  const read = async (lead: string): Promise<WatchedNow | null> => {
    const mine = turn.current;
    let found: WatchedNow | null = null;
    let why: Said | null;
    try {
      found = watchedNow(entry, await readRules!());
      const words = nothingGoes(found);
      why = words === null ? null : { words: `${lead}: ${words}` };
    } catch (e: unknown) {
      why = { words: `${lead}: its rules could not be read. `, raw: rawError(e) };
    }
    if (mine !== turn.current) return null;
    if (why === null) return found;
    setNow(null);
    setSaid(why);
    return null;
  };
  const ask = async () => {
    turn.current += 1;
    setAsking(true);
    const found = await read("Nothing here can be deleted");
    if (found) setNow(found);
  };
  const close = () => {
    if (busy === "deleting") return;
    turn.current += 1;
    setBusy(null);
    setAsking(false);
    setNow(null);
    setSaid(null);
    button.current?.focus();
  };
  const remove = async (listed: WatchedNow) => {
    const mine = turn.current;
    setBusy("checking");
    setSaid(null);
    const found = await read("Nothing was deleted");
    if (mine !== turn.current) return;
    if (!found || !sameRules(listed, found)) {
      if (found) {
        setNow(found);
        setSaid({ words: "Nothing was deleted: its rules changed while this was open. Check the list, then delete again." });
      }
      setBusy(null);
      return;
    }
    // drawn before the first delete leaves: from here "keep it" keeps nothing, and must not be pressable
    flushSync(() => setBusy("deleting"));
    // which also draws what the page has just heard: a row held meanwhile has taken this bar with it
    if (mine !== turn.current) return;
    // where the focus goes once this row has left, found while it is still here
    const home = homeOf(root.current);
    const gone = new Set<string>();
    const left = (at: WatchedNow): WatchedNow => ({ ...at, going: at.going.filter((r) => !gone.has(r.id)) });
    // the rules as last read, which `found` was for the first delete
    let latest = found;
    let unread = false;
    const still = async () => {
      if (gone.size === 0) return;
      const was = left(latest);
      const rules = await answered(readRules!()).catch((e: unknown) => { unread = true; throw e; });
      // the rest deleted elsewhere: what was asked for, and each delete then says it has gone
      if (!rules.some((m) => was.going.some((r) => r.id === m.id))) return;
      latest = left(watchedNow(entry, rules));
      const why = nothingGoes(latest);
      if (why !== null) throw new Error(why);
      if (!sameRules(was, latest)) throw new Error("its rules changed meanwhile. Check the list, then delete again.");
    };
    try {
      await removeAll!(found.going.map((r) => r.id), (one) => gone.add(one), still);
      // committed NOW, as a rule's own delete is (`MonitorEdit.tsx`, #350): the focus goes to a button
      // that is disabled until this is drawn
      flushSync(() => { setBusy(null); setAsking(false); setNow(null); });
      setTimeout(() => settleFocus(root.current, button.current, home), 0);
    } catch (e: unknown) {
      const count = `${gone.size} of ${found.going.length} rules deleted`;
      const named = (went: boolean) => found.going.filter((r) => gone.has(r.id) === went).map((r) => goingWords(r, today)).join(", ");
      const words = gone.size === 0 ? ""
        : unread ? `${count}: ${named(true)}. Not deleted: ${named(false)}, since its rules could not be read again: `
        : `${count}, then: `;
      // the detail closed, or its row gone, while it was deleting: the page says it, or nobody would.
      // Drawn first: the page was read again before this was thrown, and a row it has learned is held
      // takes the bar, and what the bar would have said, with it
      // What is left is listed at once, and not to be said yes to until it has been read again
      const rest = left(latest);
      flushSync(() => { setBusy("reading"); setNow(rest.going.length > 0 ? rest : null); setSaid({ words, raw: rawError(e) }); });
      if (root.current === null) {
        toast.add({ title: `${found.name} was not all deleted: ${words}${plainError(e)}`, type: "error" });
        return;
      }
      const fresh = await answered(readRules!()).then((rules) => watchedNow(entry, rules), () => null);
      if (mine !== turn.current) return;
      const why = fresh && nothingGoes(fresh);
      const after = fresh === null ? `${unread ? "" : "Its rules could not be read again. "}To go on, press "keep it" and then "delete…".`
        : why ?? (sameRules(rest, fresh) ? undefined : "Its rules changed meanwhile: check the list.");
      setBusy(null);
      setNow(why === null ? fresh : null);
      // not twice, where it is what stopped it
      setSaid({ words, raw: rawError(e), after: after === rawError(e) ? undefined : after });
    }
  };

  return (
    <div className="nx-hold" ref={root}
         onKeyDown={(e) => { if (e.key === "Escape" && asking) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <div className="nx-hold-actions nx-hold-bar" role="group" aria-label={`change ${entryName(entry)}`}>
        {recordAsHeld ? (
          <button type="button" className="nx-hold-words" aria-label={`record ${ruleLabel(ruleOfEntry(entry))} as held`} disabled={busy !== null}
                  onClick={(e) => recordAsHeld(ruleOfEntry(entry), entry, e.currentTarget)}>
            <NotebookPen aria-hidden="true" />record as held
          </button>
        ) : null}
        {removeAll && readRules ? (
          <button ref={button} type="button" className="nx-hold-danger" disabled={busy === "deleting"} aria-expanded={asking}
                  aria-controls={asking ? `${id}-ask` : undefined}
                  onClick={() => { if (asking) close(); else void ask(); }}>
            <Trash2 aria-hidden="true" />delete…
          </button>
        ) : null}
      </div>
      {asking ? (
        <DeleteWatched id={`${id}-ask`} name={now?.name ?? entryName(entry)} now={now} busy={busy} said={said}
                       today={today}
                       onYes={() => { if (now) void remove(now); }} onNo={close} />
      ) : null}
    </div>
  );
}

function DeleteWatched({ id, name, now, today, busy, said, onYes, onNo }: {
  id: string; name: string; now: WatchedNow | null; today: string; busy: Busy; said: Said | null;
  onYes: () => void; onNo: () => void;
}) {
  const keep = useRef<HTMLButtonElement>(null);
  // the safe answer takes the focus, so Enter on arrival deletes nothing; again while the rules are read
  // once more, or the pressed button, disabled, would drop it and Escape would close the whole detail;
  // and with whatever is said, so an Enter pressed by habit does not say yes to a list that has just
  // changed. Not from somewhere else on the page: a form being typed in keeps it
  useEffect(() => { keep.current?.focus(); }, []);
  useEffect(() => {
    const at = document.activeElement;
    const ours = at === null || at === document.body || Boolean(keep.current?.closest(".nx-hold")?.contains(at));
    if ((busy === "checking" || (said && busy !== "deleting")) && ours) keep.current?.focus();
  }, [busy, said]);
  return (
    <div id={id} className="nx-hold-form nx-hold-ask" role="group" aria-label={`delete ${name}?`} data-poll="hold">
      {now ? (
        <>
          <p>
            <strong>{`Stop watching ${name} and delete ${now.going.length === 1 ? "its rule" : `its ${now.going.length} rules`} for good?`}</strong>
          </p>
          <ul className="nx-hold-going" aria-label="rules that go">
            {now.going.map((r) => <li key={r.id}>{goingWords(r, today)}</li>)}
          </ul>
          <p>
            Its saved daily closes are kept.
            {now.kept.length > 0
              ? ` So ${now.kept.length === 1 ? "is the rule" : "are the rules"} on one contract alone: ${now.kept.join(", ")}.` : ""}
          </p>
        </>
      ) : said === null ? <p role="status">Reading its rules…</p> : null}
      {said ? (
        <div className="nx-hold-error" role="alert">
          {said.words}{said.raw === undefined ? null : <ErrorWords raw={said.raw} />}
          {said.after === undefined ? null : <div>{said.after}</div>}
        </div>
      ) : null}
      <div className="nx-hold-row">
        {now ? (
          <button type="button" className="nx-hold-danger" disabled={busy !== null} onClick={onYes}>{busy ? `${busy}…` : "delete it"}</button>
        ) : null}
        <button ref={keep} type="button" disabled={busy === "deleting"} onClick={onNo}>keep it</button>
      </div>
    </div>
  );
}
